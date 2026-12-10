import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { blockedLinesMessage, orderItemIdentity, resolveCartLines, resolveOrderTotals, round2 } from '@/modules/shop/lib/checkout'
import { resolveShippingZoneForPostcode, getShippingRateById } from '@/modules/shop/lib/db/tax-shipping'
import { excludedPostcodeMessage, refusesDelivery } from '@/modules/shop/lib/excluded-postcode'
import { createPendingOrder, type CreateOrderInput } from '@/modules/shop/lib/db/orders'
import { createCheckoutDraft } from '@/modules/shop/lib/checkout-draft'
import { generateOrderNumber } from '@/modules/shop/lib/order-number'
import { getShopConfigCached, getAvailablePaymentMethods, orderValueRefusal, resolveCheckoutAgreements } from '@/modules/shop/lib/config'
import { resolveShopCommerceMode } from '@/modules/shop/lib/commerce-mode'
import { DELIVERY_INSTRUCTIONS_MAX_LENGTH } from '@/modules/shop/lib/delivery-instructions'
import { ADDRESS_COMPANY_MAX_LENGTH, ADDRESS_NAME_MAX_LENGTH, BoundedAddressSchema, customerNameField, phoneField } from '@/modules/shop/lib/address-limits'
import { BILLING_COMPANY_MAX_LENGTH } from '@/modules/shop/lib/customer-billing'
import { CUSTOMER_REFERENCE_MAX_LENGTH } from '@/modules/shop/lib/customer-reference'
import { CheckoutLinesSchema, checkoutLinesRefusal } from '@/modules/shop/lib/checkout-lines'
import { checkoutClosedResponse } from '@/modules/shop/lib/access'
import { shopOrderValueRefusal } from '@/modules/shop/lib/order-value-gate'
import { getPaymentProvider } from '@/modules/shop/lib/payments/registry'
import { intentFailureResponse } from '@/modules/shop/lib/payments/intent-failure'
import { redirectFallbackRefusal } from '@/modules/shop/lib/payments/redirect-fallback'
import type { ShpPaymentIntent } from '@/modules/shop/lib/payments/provider'
import { applyOrderPaymentState, previewOrderPaymentNotes } from '@/modules/shop/lib/order-payment-state'
import { signOrderReceiptToken } from '@/modules/shop/lib/order-receipt-token'
import { grantReceiptAccess } from '@/modules/shop/lib/receipt-access-cookie'
import { getMemberFromCookie } from '@/lib/members/session'
import { fillBlankMemberContactDetails } from '@/lib/members/contact'
import { syncMemberMarketingConsent } from '@/lib/members/marketing-consent'
import { marketingConsentFromAgreements } from '@/modules/shop/lib/marketing-consent'
import { getClientIp, checkSharedRateLimit } from '@/lib/auth/rate-limit'
import { isValidUkPhone, UK_PHONE_MESSAGE } from '@/modules/shop/lib/phone'
import type { ShpAddress } from '@/modules/shop/lib/types'
import { formatAddress } from '@/modules/shop/lib/address-format'

// No company field: the organisation is a contact detail on the order now, not
// part of an address. Older clients that still send one are simply ignored - zod
// strips unknown keys - which is what keeps a shopper mid-checkout on a cached
// page from being turned away by the deploy that moved the box.
//
// Every box has a ceiling, shared with the manual order and the address book
// (lib/address-limits.ts), so what the checkout writes onto an order is never
// something the order hub would then refuse to save.
const AddressSchema = BoundedAddressSchema

// The delivery address alone may name an organisation the parcel is addressed
// to. Optional: an order without one is exactly what every order was before. The
// billing address and the address book stay on the shared shape, which has no
// such box - see the notes on customerOrganisation below.
const DeliveryAddressSchema = AddressSchema.extend({
  company: z.string().max(ADDRESS_COMPANY_MAX_LENGTH, `Organisation name is too long - ${ADDRESS_COMPANY_MAX_LENGTH} characters at most.`).optional(),
})

// The billing address has no name boxes on the form - the name on the invoice is
// the one the contact step already took - so the names are optional here and
// default to blank. Kept on the shape rather than dropped so an order written
// before they came off the form still reads back the same way, and so a cached
// page mid-checkout that still sends a pair is not turned away by the deploy.
const billingNameTooLong = (what: string) => `${what} is too long - ${ADDRESS_NAME_MAX_LENGTH} characters at most.`
const BillingAddressSchema = AddressSchema.extend({
  firstName: z.string().max(ADDRESS_NAME_MAX_LENGTH, billingNameTooLong('First name')).default(''),
  lastName: z.string().max(ADDRESS_NAME_MAX_LENGTH, billingNameTooLong('Last name')).default(''),
})

function withoutBlankCompany<A extends { company?: string }>(address: A): A {
  const { company, ...rest } = address
  const trimmed = company?.trim()
  return (trimmed ? { ...rest, company: trimmed } : rest) as A
}

const Body = z.object({
  // Capped as the basket stores cap them - see lib/checkout-lines.ts.
  lines: CheckoutLinesSchema,
  // 254 is the longest address the email standards allow.
  customerEmail: z.string().email().max(254),
  customerName: customerNameField,
  // The organisation and the reference are measured below, once the shop's own
  // name for each box is known, so the refusal can call it what the form does.
  customerOrganisation: z.string().optional(),
  customerReference: z.string().optional(),
  customerPhone: phoneField.optional(),
  shippingAddress: DeliveryAddressSchema,
  // Never compulsory, so there is no rule to enforce below - only a ceiling, so
  // a route reachable without the box cannot be used to write an essay onto a
  // supplier's delivery label.
  deliveryInstructions: z.string().max(DELIVERY_INSTRUCTIONS_MAX_LENGTH, `Delivery instructions are too long - ${DELIVERY_INSTRUCTIONS_MAX_LENGTH} characters at most.`).optional(),
  billingAddress: BillingAddressSchema.nullable().optional(),
  shippingRateId: z.string().nullable().optional(),
  couponCode: z.string().nullable().optional(),
  paymentMethod: z.string().min(1),
  // Which checkout tickboxes the shopper ticked, keyed by agreement id. Ids
  // only - the wording that goes on the order is taken from the shop's own
  // settings below, never from the browser.
  agreements: z.record(z.boolean()).optional(),
  // The shopper asked to pay on the provider's own page because its on-page
  // fields would not load. Only honoured for a provider that declares it can -
  // see lib/payments/redirect-fallback.ts.
  handover: z.boolean().optional(),
})

// PROTECTED - creates the provider intent, and either the PENDING order (Q8) or
// the checkout draft that will become one, depending on the method. Stock is not
// decremented here (only on ship/paid, see product PUT and confirm route).
//
// Which of the two it is comes off the provider's own `orderCreation`. A method
// that takes the money here and now gets its order straight away, because there
// is a payment about to happen against it. A method that sends the shopper off
// to their bank or to a hosted card page gets a draft instead - see
// lib/checkout-draft.ts for why an order that nobody has paid for is worse than
// no order at all.
export async function POST(request: NextRequest) {
  // This endpoint creates a real DB order row AND a live provider intent (Stripe
  // PaymentIntent / PayPal order) on every call, so it is the most expensive
  // public mutating route - rate-limit it per IP like apply-coupon/back-in-stock.
  const ip = await getClientIp()
  if (!(await checkSharedRateLimit(`payment-intent:${ip}`, 10, 15 * 60 * 1000))) {
    return NextResponse.json({ error: 'Too many attempts, please try again in a little while.' }, { status: 429 })
  }

  const parsed = Body.safeParse(await request.json())
  if (!parsed.success) {
    return NextResponse.json({ error: checkoutLinesRefusal(parsed.error) ?? parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
  }
  const data = parsed.data

  const config = await getShopConfigCached()
  // Closed or browse-only turns shoppers away. Staff with shop access get
  // through, so an owner can place a test order before reopening - see
  // checkoutClosedResponse.
  const closed = await checkoutClosedResponse()
  if (closed) return closed
  // This is where an order first exists, so this is the gate that matters on a
  // quote-only shop: refuse here and no order, and no payment, can be started.
  // /checkout/confirm is deliberately left alone - it only finishes an order that
  // already exists, and blocking it would strand anything paid for a moment
  // before the owner threw the switch.
  const commerce = await resolveShopCommerceMode()
  if (commerce.mode === 'quote') return NextResponse.json({ error: commerce.blockedMessage }, { status: 503 })

  const available = await getAvailablePaymentMethods()
  if (!available.includes(data.paymentMethod)) return NextResponse.json({ error: 'Selected payment method is not available.' }, { status: 400 })

  // An organisation the owner has made compulsory has to be enforced where the
  // order is actually made, not only in the form: the contact step's `required`
  // attribute is a courtesy to the shopper, and this route is reachable without
  // it. Checked against the trimmed value, so a space is not an organisation.
  if (config.organisationFieldEnabled && config.organisationRequired && !data.customerOrganisation?.trim()) {
    const label = config.organisationLabel.trim() || 'Organisation name'
    return NextResponse.json({ error: `${label} is required.` }, { status: 400 })
  }
  // And no longer than the billing screen will let it be changed to afterwards.
  // Only while the shop is asking - a box that is switched off is dropped below,
  // whatever a stale page left in it.
  if (config.organisationFieldEnabled && (data.customerOrganisation?.trim().length ?? 0) > BILLING_COMPANY_MAX_LENGTH) {
    const label = config.organisationLabel.trim() || 'Organisation name'
    return NextResponse.json({ error: `${label} is too long - ${BILLING_COMPANY_MAX_LENGTH} characters at most.` }, { status: 400 })
  }

  // And the customer's own reference, where the owner has made it compulsory.
  // Same reasoning: the box on the contact step is a courtesy, this route is
  // where an order actually becomes one.
  if (config.customerReferenceFieldEnabled && config.customerReferenceRequired && !data.customerReference?.trim()) {
    const label = config.customerReferenceLabel.trim() || 'Purchase order number'
    return NextResponse.json({ error: `${label} is required.` }, { status: 400 })
  }
  // The same ceiling the order hub puts on it, so a reference the checkout
  // accepted is one the customer can still edit afterwards.
  if (config.customerReferenceFieldEnabled && (data.customerReference?.trim().length ?? 0) > CUSTOMER_REFERENCE_MAX_LENGTH) {
    const label = config.customerReferenceLabel.trim() || 'Purchase order number'
    return NextResponse.json({ error: `${label} is too long - ${CUSTOMER_REFERENCE_MAX_LENGTH} characters at most.` }, { status: 400 })
  }

  // And the phone number, for the same reason: the contact step marks the box
  // compulsory when the owner has asked for one, but the rule only actually
  // holds where the order is made. Trimmed, so a space is not a phone number.
  const typedPhone = data.customerPhone?.trim() ?? ''
  if (config.requirePhone && typedPhone.length === 0) {
    return NextResponse.json({ error: 'A phone number is required.' }, { status: 400 })
  }
  // A number that was given has to be one somebody can actually ring, whether or
  // not the shop insists on having one. Checked here as well as in the box so an
  // order placed by any other route stores the same thing the checkout would.
  if (typedPhone.length > 0 && !isValidUkPhone(typedPhone)) {
    return NextResponse.json({ error: UK_PHONE_MESSAGE }, { status: 400 })
  }

  // Same reasoning for the tickboxes, and rather more at stake: an order placed
  // without the terms box ticked is an order with no record that they were ever
  // agreed to, which is the entire point of asking. The statements are read
  // from settings here rather than taken from the request, so what gets written
  // onto the order is the shop's own wording and cannot be forged by a client
  // posting whatever text it fancies.
  const requiredAgreements = await resolveCheckoutAgreements(config)
  const ticked = data.agreements ?? {}
  const unticked = requiredAgreements.find((a) => a.required && ticked[a.id] !== true)
  if (unticked) {
    return NextResponse.json({ error: 'Please tick the boxes marked required before placing your order.' }, { status: 400 })
  }
  const marketingConsent = marketingConsentFromAgreements(ticked)

  const now = new Date().toISOString()
  const agreementRecord = requiredAgreements.length > 0
    ? requiredAgreements.map((a) => ({
        id: a.id,
        statement: a.statement,
        linkUrl: a.linkUrl,
        required: a.required,
        accepted: ticked[a.id] === true,
        // Only a tick has a time. Recording "declined at 14:32" on an optional
        // box nobody touched would invent a decision that was never made.
        acceptedAt: ticked[a.id] === true ? now : null,
      }))
    : null

  const resolvedLines = await resolveCartLines(data.lines)
  const blocked = resolvedLines.filter((l) => !l.available)
  if (blocked.length > 0 || resolvedLines.length === 0) {
    // Names both the reason and the product where the lines agree - see
    // blockedLinesMessage. This string is the whole of what the shopper is told,
    // so it has to stand on its own.
    return NextResponse.json({ error: blockedLinesMessage(blocked) }, { status: 409 })
  }

  // Delivery area. An excluded postcode is a postcode the shop has said it does
  // not deliver to, and the order stops here - otherwise it would go through
  // with no delivery option and no delivery charge, which is the one outcome
  // worse than refusing it. The same goes for a postcode the shop's zones do
  // not reach at all, where there are goods to carry there. A shop with no
  // zones set up at all is neither, and carries on as before; see
  // refusesDelivery.
  const delivery = await resolveShippingZoneForPostcode(data.shippingAddress.postcode)
  if (refusesDelivery(delivery, resolvedLines)) {
    return NextResponse.json({ error: excludedPostcodeMessage(config.excludedPostcodeMessage) }, { status: 400 })
  }
  const { zone } = delivery
  const totals = await resolveOrderTotals({
    lines: resolvedLines,
    zoneId: zone?.id ?? null,
    shippingRateId: data.shippingRateId ?? null,
    couponCode: data.couponCode ?? null,
    customerEmail: data.customerEmail,
  })

  // Enforce the same min/max order-value gate the checkout-session route applies.
  // The session route only advises the browser; this route actually creates a
  // payable order, so a direct POST that skips the session step must be caught
  // here or a below-minimum (or over-maximum) cart yields a chargeable order.
  // Measured before the discount - see lib/order-value-gate.ts.
  const shopValueRefusal = shopOrderValueRefusal(config, totals)
  if (shopValueRefusal) return NextResponse.json({ error: shopValueRefusal }, { status: 400 })

  // And the per-method size limits, against what this order actually comes to -
  // VAT and delivery included, discount taken off, which is the figure the
  // provider is about to be handed. The checkout only offers the methods that
  // fit; this is where the rule is actually kept, because the list the browser
  // was given is a list the browser can ignore, and a page left open while the
  // basket changed in another tab was given a list that was true at the time.
  const refusal = await orderValueRefusal(data.paymentMethod, totals.total)
  if (refusal) return NextResponse.json({ error: refusal }, { status: 400 })

  // No mixed-cart gate here, and that is deliberate rather than an oversight.
  // `preOrderMixedCartBehaviour` has exactly two values and neither one forbids
  // a cart that mixes pre-order and in-stock items:
  //   HOLD_ALL     - accept the order, hold the whole dispatch until every item
  //                  is in stock. A fulfilment policy, not a checkout rule.
  //   PROMPT_SPLIT - accept the order and offer to ship the in-stock items
  //                  separately. A shipping choice, not a checkout rule.
  // The storefront agrees: nothing on the client reads the setting, and the
  // checkout review step uses `hasPreOrderItems` only to print a notice - it
  // never blocks the Place order button. Rejecting a mixed cart here would
  // invent a restriction the shop owner never asked for and would stop real
  // customers paying, so the setting stays advisory until it gains a value
  // that actually means "refuse". The genuine pre-order limit - the per-product
  // `preOrderMaxQuantity` cap - is already enforced above, via resolveCartLines
  // marking the line unavailable and the 409 that follows.

  // Resolved before anything is written: a method with no provider behind it
  // cannot be paid for, so there is no sense in an order (or a draft) for it.
  const provider = getPaymentProvider(data.paymentMethod)
  if (!provider) return NextResponse.json({ error: 'Selected payment method is not available.' }, { status: 400 })
  // A request to finish on the provider's own page, for a provider that cannot
  // promise to hand back a page to finish on. Refused here, before the order
  // number is minted or anything is written, because an intent without an
  // approval URL would leave an order or a draft behind that nobody can pay for.
  const handoverRefusal = redirectFallbackRefusal(provider, data.handover)
  if (handoverRefusal) return NextResponse.json({ error: handoverRefusal }, { status: 400 })

  const shippingRate = data.shippingRateId ? await getShippingRateById(data.shippingRateId) : null
  const member = await getMemberFromCookie().catch(() => null)

  // A signed-in shopper who has just typed their name and their company into
  // the checkout should not be asked for them again next time. Core fills in
  // blanks only, so anything already on their account stands (see
  // lib/members/contact.ts). Before the order rather than after, so the two
  // payment paths below - the drafted one and the created one - both get it
  // without saying it twice.
  if (member) {
    await fillBlankMemberContactDetails(member.id, {
      fullName: data.customerName,
      organisation: config.organisationFieldEnabled ? data.customerOrganisation : null,
    })
  }

  const orderNumber = await generateOrderNumber()

  const orderInput: CreateOrderInput = {
    orderNumber,
    memberId: member?.id ?? null,
    customerEmail: data.customerEmail,
    customerName: data.customerName,
    // Only kept when the shop actually asks for one, so switching the box off
    // stops orders carrying whatever a stale page still had in it.
    customerOrganisation: config.organisationFieldEnabled ? (data.customerOrganisation?.trim() || null) : null,
    // Same rule as the organisation above: only kept while the shop is actually
    // asking for one, so switching the box off stops orders carrying whatever a
    // stale page still had in it.
    customerReference: config.customerReferenceFieldEnabled ? (data.customerReference?.trim() || null) : null,
    // The trimmed number that was checked above, so what the courier and the
    // text-message sender get is exactly what passed.
    customerPhone: typedPhone || null,
    // `company` only when something was typed: a blank or spaces-only box must
    // not leave an empty key on the order for the purchase order to trip over.
    shippingAddress: formatAddress(withoutBlankCompany(data.shippingAddress)) as ShpAddress,
    // Same rule as the fields above: only kept while the shop is actually
    // asking, so switching the box off stops orders carrying whatever a stale
    // page still had in it. This one leaves the building - where the shop
    // drop-ships it goes onto the purchase order the supplier's driver reads -
    // so a shop that has stopped asking must not still be forwarding it.
    deliveryInstructions: config.deliveryInstructionsEnabled ? (data.deliveryInstructions?.trim() || null) : null,
    // Same rule as the two fields above: only kept while the shop is actually
    // asking for one, so switching the setting off stops orders carrying
    // whatever a stale page still had in it. An order without one bills to the
    // delivery address, which is what every screen that prints a billing
    // address already falls back to.
    billingAddress: config.billingAddressEnabled ? (data.billingAddress ? formatAddress(data.billingAddress as ShpAddress) : null) : null,
    subtotal: totals.subtotal,
    discountAmount: totals.discountAmount,
    shippingAmount: totals.shippingAmount,
    taxAmount: totals.taxAmount,
    total: totals.total,
    taxMode: totals.taxMode,
    currency: config.currency,
    couponId: totals.couponId, // the coupon actually resolved server-side, if any
    // Only record the code when a coupon genuinely resolved. Storing the raw
    // client code for a rejected coupon (expired/maxed) let fulfilment later
    // burn that coupon's usage against an order it never discounted.
    couponCode: totals.couponId ? (data.couponCode ?? null) : null,
    paymentMethod: data.paymentMethod,
    shippingRateId: shippingRate?.id ?? null,
    shippingRateName: shippingRate?.name ?? null,
    agreements: agreementRecord,
    marketingConsent,
    items: totals.lineItems.map((l) => ({
      // The product, or the name the line was agreed under and no product at
      // all for a line that never had one - see orderItemIdentity.
      ...orderItemIdentity(l),
      saleSku: l.saleSku,
      productType: l.product.type,
      quantity: l.quantity,
      // Rounded here rather than left to the column. These are floats until they
      // hit NUMERIC(10,2), and letting Postgres round each one independently let
      // the item rows add up to a penny either side of the order's own subtotal -
      // which is the sort of thing that turns up on a customer's receipt.
      unitPrice: round2(l.unitPrice),
      taxRate: l.taxRate,
      taxAmount: round2(l.taxAmount),
      total: round2(l.lineTotal),
      isPreOrder: l.isPreOrder,
      preOrderDispatchDate: l.product.preOrderDispatchDate,
      lineMeta: l.lineMeta,
      // Per unit, and already inside `unitPrice` above - snapshotted so the order
      // can still say what came off it after the catalogue has moved on.
      orderSizeDeduction: l.orderSizeDeduction ?? null,
      // Settled at resolve time (product row, and the listing behind a variation
      // child) and snapshotted, so the order still knows the terms it was placed
      // under after the catalogue has moved on.
      returnable: l.returnable, nonReturnableNote: l.nonReturnableNote,
      returnsDiscretionary: l.returnsDiscretionary,
    })),
  }

  // A method that settles on somebody else's site: draft the order, do not
  // create it. The draft mints the id the order will be given, so the intent
  // below - and the module row and return URL it goes on to write - name the
  // same id the order will have when the money arrives.
  if (provider.orderCreation === 'on-payment') {
    const draft = await createCheckoutDraft(orderInput)

    // The look-ahead form of the notes below. There is no order to restate the
    // lines of yet, so this only asks the modules what they would say about this
    // method and prints it - see previewOrderPaymentNotes. The real call happens
    // when the order is created, on settlement.
    const notes = await previewOrderPaymentNotes(data.paymentMethod, resolvedLines)

    // A provider that cannot start the payment must say so in JSON. The draft is
    // left to expire on its own (createCheckoutDraft sweeps them), and nothing
    // was written that a retry could collide with.
    let draftIntent: ShpPaymentIntent
    try {
      draftIntent = await provider.createIntent({
        orderId: draft.id, orderNumber, amount: totals.total, currency: config.currency,
        customerEmail: data.customerEmail, customerName: data.customerName,
        preferRedirect: data.handover === true,
      })
    } catch (err) {
      return intentFailureResponse(provider.id, err)
    }

    return withReceiptAccess(request, orderNumber, NextResponse.json({
      orderId: draft.id, orderNumber, receiptToken: signOrderReceiptToken(orderNumber), ...draftIntent, notes,
    }))
  }

  const { id: orderId } = await createPendingOrder(orderInput)

  // "Last order wins": a signed-in shopper's standing account preference always
  // moves to match whatever they just answered here. The drafted/off-site path
  // does the same thing once its order actually materialises - see
  // lib/checkout-draft.ts.
  if (member && marketingConsent !== null) {
    await syncMemberMarketingConsent(member.id, marketingConsent, data.customerEmail)
  }

  // The order now exists AND knows how it is being paid for, which is the first
  // moment anything can say what that means for these lines. A method that takes
  // the money here and now changes nothing; one that leaves the order unpaid
  // (bank transfer) lets a module restate what it promised - and hand back a
  // sentence for the checkout explaining why. See lib/order-payment-state.ts.
  const notes = await applyOrderPaymentState(orderId)

  // The order already exists by here, so a failure leaves it PENDING. That is
  // what happened before this was caught, and it blocks nothing: a retry gets a
  // fresh order number of its own.
  let intent: ShpPaymentIntent
  try {
    intent = await provider.createIntent({
      orderId, orderNumber, amount: totals.total, currency: config.currency,
      customerEmail: data.customerEmail, customerName: data.customerName,
      preferRedirect: data.handover === true,
    })
  } catch (err) {
    return intentFailureResponse(provider.id, err)
  }

  // The confirmation link's proof, issued here so the browser never has to put
  // the customer's email in a URL to get back to their own receipt. See
  // lib/order-receipt-token.
  return withReceiptAccess(request, orderNumber, NextResponse.json({
    orderId, orderNumber, receiptToken: signOrderReceiptToken(orderNumber), ...intent, notes,
  }))
}

/**
 * Grants THIS browser its own receipt, on the way out of the till.
 *
 * The token in the confirmation link says which order; this says who bought it.
 * A receipt link travels - forwarded, pasted into a group chat, left in a shared
 * browser's history - so the link alone stops short of opening the receipt, and
 * every other device answers the delivery-postcode challenge instead. The one
 * device that must never be asked is this one, and this is the only moment the
 * shop can be certain which device that is.
 *
 * Issued against the order NUMBER, which is minted before either branch below
 * and is what the receipt routes are addressed by - a method that settles
 * off-site drafts the order rather than creating it, so the number is the only
 * half of its identity that is settled at this point.
 *
 * Deliberately the receipt cookie and not the postcode-proved one: see
 * lib/receipt-access-cookie.ts for what that distinction buys, and what
 * granting the other one at every checkout would cost the page cache.
 *
 * A signed-in owner needs none of it - their session opens their own order - but
 * they are granted it anyway, because the person who checks out signed in and
 * reads the receipt after signing out is somebody who bought a desk, not
 * somebody to interrogate.
 */
function withReceiptAccess(request: NextRequest, orderNumber: string, response: NextResponse): NextResponse {
  grantReceiptAccess(response, orderNumber, request)
  return response
}
