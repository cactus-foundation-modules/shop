'use client'

import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { getCart, subscribeCart } from '@/modules/shop/components/public/cart'
import {
  getCheckoutState, updateCheckoutState, isContactAndShippingComplete, areAgreementsAccepted, subscribeCheckoutState,
  rememberPlacedOrder,
  type CheckoutState,
} from '@/modules/shop/components/public/checkout-state'
import { formatUkPhone } from '@/modules/shop/lib/phone'
import { useCartPopulated } from '@/modules/shop/components/public/use-cart-populated'
import { HandoverDarkModeNotice, isDarkTheme } from '@/modules/shop/components/public/HandoverDarkModeNotice'
import type { ShpPaymentLogo } from '@/modules/shop/lib/payments/provider'
import type { ShopCheckoutPayer, ShopCheckoutPaymentFieldsProps } from '@/modules/shop/components/public/checkout-payment-fields'
import { payerFromState } from '@/modules/shop/components/public/checkout-payer'
import {
  CHECKOUT_PAYMENT_SLOT_EVENT, findCheckoutPaymentSlot,
} from '@/modules/shop/components/public/checkout-payment-slot'
import { fetchShopPublicConfig } from '@/modules/shop/lib/public-config-client'
import { getCheckoutTotal, subscribeCheckoutTotal } from '@/modules/shop/components/public/checkout-total-bus'
import {
  filterMethodsByOrderValue, orderValueLimitFor, orderValueLimitSentence, type ShpOrderValueLimits,
} from '@/modules/shop/lib/payments/order-value-limits'
import { formatMoney } from '@/modules/shop/lib/money'
// One drawing of a brand mark, shared with the order page's own method list.
import { PaymentMethodLogo } from '@/modules/shop/components/public/PaymentMethodLogo'

type ShopClientConfig = {
  enabledPaymentMethods: string[]
  paymentMethodLabels?: Record<string, string>
  // Optional so a response from an older cached bundle still works: a checkout
  // with no logos in it is what every shop had until now.
  paymentMethodLogos?: Record<string, ShpPaymentLogo>
  // Same again for the line under each method's name. Already resolved by the
  // config route - the owner's wording where they wrote one, the provider's
  // where they did not - so there is nothing to work out here.
  paymentMethodDescriptions?: Record<string, string>
  // The publishable, order-independent config a method's own on-page fields
  // draw from. Optional so a response from an older cached bundle still works.
  paymentMethodClientFields?: Record<string, Record<string, unknown>>
  // How big an order has to be for a method to be offered at all. Optional so a
  // response from an older cached bundle still works: no limits is what every
  // shop had until now, and the order-creating route checks them again anyway.
  paymentMethodOrderValueLimits?: ShpOrderValueLimits
  stripePublishableKey: string | null
  currencySymbol: string
  // Optional so a response from an older cached bundle still works - the
  // fallback is the rule as it was before the business-name box existed.
  organisation?: { required?: boolean }
  // And the customer's own reference box. Optional for the same reason: a
  // response from a cached bundle that predates it means the rule as it was.
  customerReference?: { required?: boolean }
  // Whether the shop offers a billing address separate from the delivery one.
  // Optional for the same reason as the two above: a response from a cached
  // bundle that predates it means the rule as it was, which is no billing
  // address at all.
  billingAddress?: { enabled?: boolean }
  // Whether the contact step's phone number is compulsory. Same reason as
  // above: the order-creating route refuses without one, so this block has to
  // know before it is worth calling.
  requirePhone?: boolean
  // The review step's tickboxes. Needed here because the route that creates the
  // order refuses one with a compulsory box unticked, so this block has to know
  // when it is worth calling at all.
  checkoutAgreements?: { id: string; required: boolean }[]
}

// The pending order + provider intent that "Place order" will act on. Held for
// the mount that created it: a page reload (or a trip off-site and back) throws
// it away deliberately, because the order it points at belongs to an attempt the
// shopper walked away from.
type PreparedPayment = {
  method: string
  orderId: string
  orderNumber: string
  receiptToken: string
  approvalUrl?: string
  providerOrderId?: string
  // What this method's own on-page fields need in the browser, straight from
  // the provider's intent. Held on the prepared payment rather than in state of
  // its own so it can never outlive the attempt it belongs to.
  clientFields?: Record<string, unknown>
  // The order this was prepared from - basket, contact, addresses, delivery
  // choice, coupon - exactly as it was sent. The order and its payment are a
  // snapshot of that, so "Place order" compares it with the checkout as it now
  // stands and prepares again if the two have parted company. See placeOrder.
  orderSnapshot: string
}

// Preferred display names for the built-in methods (kept here so the wording
// stays exact); any other method falls back to the provider label from config,
// then the raw code.
const BUILT_IN_METHOD_LABELS: Record<string, string> = { STRIPE: 'Card (Stripe)', PAYPAL: 'PayPal', BANK_TRANSFER: 'Bank transfer', CASH: 'Cash', NONE: 'No charge' }

declare global {
  interface Window {
    Stripe?: (key: string) => {
      elements: (opts: { clientSecret: string }) => { create: (type: string) => { mount: (el: HTMLElement) => void; destroy: () => void } }
      confirmPayment: (opts: { elements: unknown; confirmParams: { return_url: string }; redirect: 'if_required' }) => Promise<{ error?: { message: string }; paymentIntent?: { id: string; status: string } }>
    }
  }
}

function loadStripeJs(): Promise<void> {
  if (window.Stripe) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://js.stripe.com/v3/'
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Failed to load Stripe.js'))
    document.head.appendChild(script)
  })
}

// Client island for the checkout payment step (holds the mounted Stripe Elements
// instance). Registered Puck block wrapper (ShopCheckoutPayment) is a server
// component that renders this, so Puck's RSC <Render> never serialises its
// renderDropZone function bag into the client.
export function CheckoutPaymentClient({ preview = false, paymentFields, heading }: {
  preview?: boolean
  // Resolved server-side from the 'shop.checkout-payment-fields' extension
  // point (see lib/checkout-payment-fields.ts), keyed by payment method id -
  // empty when no module contributes on-page fields, and always empty in the
  // editor preview. This is how a card is typed HERE rather than on the
  // provider's own site; see the contract file for what the component gets.
  paymentFields?: Record<string, ComponentType<ShopCheckoutPaymentFieldsProps>>
  heading?: string
}) {
  const populated = useCartPopulated(preview)
  const [config, setConfig] = useState<ShopClientConfig | null>(null)
  const [method, setMethod] = useState<string | null>(getCheckoutState().paymentMethod)
  // See the effect below: the order's own size, and the sentence explaining a
  // method that has just been taken off the table because of it.
  const [orderTotal, setOrderTotal] = useState<number | null>(getCheckoutTotal)
  const [withdrawn, setWithdrawn] = useState<string | null>(null)
  const [instructions, setInstructions] = useState<string | null>(null)
  // Sentences an installed module offered about what this payment method means
  // for this order - a pay-later method's effect on delivery dates, say. Shop
  // only prints them; see lib/order-payment-state.ts.
  const [notes, setNotes] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  // What the rest of the checkout still owes before this method can be set up.
  // Shown as a note beside the chosen method, never as a refusal to choose it.
  const [awaiting, setAwaiting] = useState<'details' | 'agreements' | null>(null)
  // The provider's own site, once "Place order" has decided the shopper is
  // going there and the dark storefront has earned them a warning first. Only
  // the URL and the method are held; the provider's name is worked out at render
  // time, where the config with the owner's own labels in it is to hand.
  const [handover, setHandover] = useState<{ url: string; method: string } | null>(null)
  // Where the card fields are drawn: the review step's slot when there is one,
  // in place here when there is not. Looked up during the first render rather
  // than in an effect, because the slot is server-rendered and already in the
  // document by the time this island hydrates - resolving it a frame later
  // would draw the fields here and then move them, in front of the shopper.
  const [fieldsSlot, setFieldsSlot] = useState<HTMLElement | null>(findCheckoutPaymentSlot)
  // The per-order half of what a method's own fields draw from - whatever its
  // payment intent handed over (the amount to authorise, an id for this
  // attempt). In state because it arrives from a fetch rather than a render.
  //
  // Only half. The publishable, order-independent half comes off the public
  // config and is merged with this during render (see activeFieldsConfig), and
  // that split is the whole point: an intent needs a draft order, and the route
  // that drafts one refuses until the contact details are filled in AND every
  // compulsory tickbox is ticked. Fields fed only by the intent therefore
  // stayed invisible until the shopper had agreed to the terms - by which point
  // they had every reason to think the shop had forgotten to ask for a card.
  const [intentFields, setIntentFields] = useState<{ method: string; config: Record<string, unknown> } | null>(null)
  // Who is paying, kept in step with the steps above. Compared before it is
  // replaced so a keystroke in the contact box does not hand a module's card
  // fields a brand new object on every render.
  const [payer, setPayer] = useState<ShopCheckoutPayer>(() => payerFromState(getCheckoutState()))
  const elementsRef = useRef<HTMLDivElement>(null)
  // "Place order" handed to us by a module's own card fields. A ref rather than
  // state: it is called from an event handler, and a stale closure here would
  // submit the fields of a method the shopper has already moved off.
  const moduleSubmitRef = useRef<((config: Record<string, unknown>) => Promise<unknown>) | null>(null)
  const stripeInstanceRef = useRef<ReturnType<NonNullable<typeof window.Stripe>> | null>(null)
  const stripeElementsRef = useRef<unknown>(null)
  // The card box itself, so a second prepare for the same method (the order
  // changed underneath it - see placeOrder) can take the old one down before
  // drawing its replacement in the same place, rather than stacking two.
  const stripePaymentElementRef = useRef<{ destroy: () => void } | null>(null)
  // The order (or checkout draft) and provider intent made by a press of "Place
  // order", kept so a second press - a card declined, a card box drawn by the
  // first press and now filled in - pays that same order rather than making
  // another. Nothing else ever fills this: an order is made by pressing "Place
  // order" and by nothing short of it. Picking a method, typing an address or
  // ticking a box used to prepare one in the background, which left a real order
  // in the shop's list for every shopper who looked at bank transfer and went
  // with card, or closed the tab.
  const preparedRef = useRef<PreparedPayment | null>(null)
  // Whether a "Place order" is already running. The Review block disables its
  // button while placing, but it re-enables on failure - which is right, a
  // declined card should be retryable - and that leaves a window where a second
  // press can land on top of the first. This closes it at the only place that
  // matters: the path that tokenises a card and asks the server to charge it.
  const placingRef = useRef(false)
  // A payment the provider has already been asked to take whose confirm never
  // came back with an answer - a dropped connection, a timeout, a busy server.
  // The money may well have gone, so the next press sends that same confirm
  // again rather than preparing a fresh order and taking the money twice, even
  // if the checkout has changed in between: an order paid for as it stood beats
  // two charges. Cleared by any definite answer.
  const submittedRef = useRef<{ orderId: string; payload: unknown } | null>(null)

  useEffect(() => {
    void fetchShopPublicConfig<ShopClientConfig>().then(setConfig)
  }, [])

  // What this order comes to, VAT and delivery included, as the order summary
  // last had it back from the server. A method may be limited to orders above or
  // below a certain size, and this is the figure that decides. Null while nobody
  // has worked one out - an early checkout with no address on it, or a layout
  // with no summary block - and nothing is hidden while it is.
  useEffect(() => {
    function sync() { setOrderTotal(getCheckoutTotal()) }
    sync()
    return subscribeCheckoutTotal(sync)
  }, [])

  useEffect(() => {
    function sync() {
      setPayer((prev) => {
        const next = payerFromState(getCheckoutState())
        return JSON.stringify(prev) === JSON.stringify(next) ? prev : next
      })
    }
    sync()
    return subscribeCheckoutState(sync)
  }, [])

  // Creates the pending order (or the checkout draft) and the provider intent,
  // then gets the on-page part of the method ready - the Stripe card fields, say.
  // Called from "Place order" and from nowhere else (see placeOrder below): an
  // order is something the shopper places, never something the checkout writes
  // for them while they are still deciding. It never navigates either; placeOrder
  // does that, once it has an approval URL to go to.
  // The order as the checkout stands right now: what the order-creating route is
  // sent, and the snapshot "Place order" later compares against to tell whether
  // the order it prepared is still the one on screen (see placeOrder).
  //
  // `handover` asks for the same order to be paid on the provider's own page
  // instead (see payOnProviderPage). It goes in the body only: the snapshot is
  // what "Place order" compares against, and how the shopper wanted to pay is
  // not part of what they are buying.
  const orderRequest = useCallback((next: string, options?: { handover?: boolean }): { body: string; snapshot: string } => {
    const state = getCheckoutState()
    const order = {
      // Canonical form, not as typed: the number may have been written into
      // storage by an older visit that never went through the contact box's
      // own tidy-up. The route normalises it again regardless.
      lines: getCart(), customerEmail: state.customerEmail, customerName: state.customerName,
      customerOrganisation: state.customerOrganisation.trim() || undefined,
      customerReference: state.customerReference.trim() || undefined,
      customerPhone: (formatUkPhone(state.customerPhone) ?? state.customerPhone) || undefined,
      shippingAddress: { ...state.shippingAddress, company: state.shippingAddress.company?.trim() || undefined }, shippingRateId: state.shippingRateId, couponCode: state.couponCode, paymentMethod: next,
      // What the shopper told the driver, where the shop asks. Sent
      // regardless of what this browser believes the setting to be - the
      // route drops it if the shop is not asking, and a checkout drawn from
      // a stale bundle should not be the thing that decides.
      deliveryInstructions: state.deliveryInstructions.trim() || undefined,
      // Only where the shop asks for one and the shopper has said theirs is
      // different. Null otherwise, which is what an order that bills to the
      // delivery address has always carried - and what every screen that
      // prints one already falls back to.
      billingAddress: config?.billingAddress?.enabled === true && state.billingAddressDifferent
        ? state.billingAddress
        : null,
    }
    return {
      body: JSON.stringify({
        ...order,
        // Which tickboxes the shopper ticked on the review step. Sent as ids,
        // never as statements: the wording the order records has to be the
        // shop's own copy of it, not whatever the browser claims it read.
        agreements: state.agreements,
        ...(options?.handover ? { handover: true } : {}),
      }),
      // The tickboxes are left out of the comparison on purpose. The compulsory
      // ones cannot change without shutting the button, and an optional box
      // ticked at the last moment is not worth wiping a typed card number over.
      snapshot: JSON.stringify(order),
    }
  }, [config])

  const prepareIntent = useCallback(async (next: string): Promise<PreparedPayment> => {
    const request = orderRequest(next)
    setLoading(true)
    try {
      const res = await fetch('/api/m/shop/public/checkout/payment-intent', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: request.body,
      })
      // Tolerant of a reply that is not JSON: an error page from a CDN or the
      // host would otherwise surface as the browser's own parse error ("The
      // string did not match the expected pattern." in Safari).
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Could not start checkout')

      const prepared: PreparedPayment = {
        method: next,
        orderId: data.orderId,
        orderNumber: data.orderNumber,
        receiptToken: data.receiptToken,
        approvalUrl: data.approvalUrl,
        providerOrderId: data.providerOrderId,
        clientFields: data.clientFields && typeof data.clientFields === 'object' ? data.clientFields : undefined,
        orderSnapshot: request.snapshot,
      }

      // The shopper may have switched method while this was in flight. The
      // order is theirs either way and the caller still gets it back, but it
      // must not paint bank details under a card form or become the thing
      // "Place order" acts on.
      if (getCheckoutState().paymentMethod !== next) return prepared

      // Remembered HERE, before the mounting and the notes below, rather than
      // at the end of this function. An order exists on the server from the
      // moment that fetch came back, and anything that throws between there and
      // the end - Stripe's script refusing to load, a field component blowing up
      // as it mounts - used to lose the only reference to it. The shopper sees
      // the failure, presses again, and the next press starts a second order for
      // the same basket. Recording it first means a retry finds this one.
      preparedRef.current = prepared

      // Recorded in both storages: the confirmation page uses it to recognise
      // the shopper who placed this order, and a payment taken on the
      // provider's own site can hand the browser back with a fresh session.
      rememberPlacedOrder(data.orderId, data.orderNumber)

      setNotes(Array.isArray(data.notes) ? data.notes.filter((n: unknown): n is string => typeof n === 'string' && n.length > 0) : [])

      if (next === 'STRIPE' && data.clientSecret && config?.stripePublishableKey) {
        await loadStripeJs()
        const stripe = window.Stripe!(config.stripePublishableKey)
        stripeInstanceRef.current = stripe
        const elements = stripe.elements({ clientSecret: data.clientSecret })
        stripeElementsRef.current = elements
        // Any card box from an earlier prepare belongs to a payment that is no
        // longer the one being made. Taken down first, or the new one is drawn
        // underneath it in the same place. Harmless where it has already gone
        // with the method that drew it.
        try { stripePaymentElementRef.current?.destroy() } catch { /* already gone */ }
        stripePaymentElementRef.current = null
        if (elementsRef.current) {
          const paymentElement = elements.create('payment')
          paymentElement.mount(elementsRef.current)
          stripePaymentElementRef.current = paymentElement
        }
      } else if (prepared.clientFields && paymentFields?.[next]) {
        // A module's own fields. Nothing is mounted here - handing the config
        // over is enough, and the component below does its own loading when it
        // renders. Which keeps a payment SDK off the page of a shopper who
        // picked bank transfer.
        //
        // Kept apart from the publishable half rather than folded into it: the
        // fields are very likely already on screen by now, and the two are
        // merged during render, so nothing here can tear down a half-typed card.
        setIntentFields({ method: next, config: { ...prepared.clientFields } })
      } else if (data.instructions) {
        setInstructions(data.instructions)
      }

      return prepared
    } finally {
      setLoading(false)
    }
  }, [config, paymentFields, orderRequest])

  // What the order-creating route insists on before it will hand back an intent:
  // the details above filled in, and every compulsory tickbox on the review step
  // ticked. Choosing a method is never gated on any of it - only the network
  // call behind the choice is, and only until the shopper has finished.
  const outstandingRequirement = useCallback((state: CheckoutState): 'details' | 'agreements' | null => {
    if (!isContactAndShippingComplete(state, {
      organisationRequired: config?.organisation?.required === true,
      customerReferenceRequired: config?.customerReference?.required === true,
      phoneRequired: config?.requirePhone === true,
      billingAddressEnabled: config?.billingAddress?.enabled === true,
    })) return 'details'
    if (!areAgreementsAccepted(state.agreements, config?.checkoutAgreements ?? [])) return 'agreements'
    return null
  }, [config])

  // A provider's on-page fields that will not load - an ad blocker, a slow
  // connection, the provider's script never arriving - can offer the shopper
  // the provider's own page instead, and this is what their button calls (see
  // payOnProviderPage in checkout-payment-fields.ts). It is a press of its own,
  // as deliberate as "Place order": nothing calls it but the shopper.
  //
  // It asks for a fresh order (or draft) paid by redirect, and deliberately
  // leaves everything "Place order" keeps to itself alone - the prepared
  // payment, the unanswered confirm, the per-order fields. Those belong to the
  // on-page attempt, and if the shopper comes back from the provider's page
  // without paying, "Place order" must find them exactly as it left them.
  const handoverRef = useRef(false)
  const payOnProviderPage = useCallback(async (): Promise<void> => {
    // A "Place order" already running owns the checkout until it is done, and a
    // second press of this button while the first is still asking would make a
    // second order for the same basket.
    if (placingRef.current || handoverRef.current) return
    const chosen = getCheckoutState().paymentMethod
    if (!chosen) return
    // The route would refuse either of these anyway; asking here words it
    // properly and spares a request against a tightly limited route.
    const outstanding = outstandingRequirement(getCheckoutState())
    if (outstanding === 'details') { setError('Please fill in your contact and delivery details above first.'); return }
    if (outstanding === 'agreements') { setError('Please tick the boxes marked required first.'); return }

    handoverRef.current = true
    try {
      const res = await fetch('/api/m/shop/public/checkout/payment-intent', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: orderRequest(chosen, { handover: true }).body,
      })
      // Tolerant of a reply that is not JSON, for the same reason prepareIntent
      // is: a host's error page must not surface as the browser's parse error.
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error ?? 'Could not start checkout'); return }
      // The shopper moved to another method while this was asking. Sending them
      // off to a provider they have just turned away from would be a surprise;
      // the draft it made is left to expire on its own.
      if (getCheckoutState().paymentMethod !== chosen) return
      const url: unknown = data.approvalUrl
      if (typeof url !== 'string' || url.length === 0) {
        setError('This payment could not be moved to another page. Please choose another way to pay.')
        return
      }
      setError(null)
      // So the confirmation page recognises the shopper when the provider hands
      // them back - the same reason prepareIntent records it.
      rememberPlacedOrder(data.orderId, data.orderNumber)
      // Handed over exactly as "Place order" hands over: the dark storefront
      // gets its word of warning first.
      if (isDarkTheme()) { setHandover({ url, method: chosen }); return }
      window.location.href = url
    } catch {
      setError('Could not reach the payment page. Please check your connection and try again.')
    } finally {
      handoverRef.current = false
    }
  }, [orderRequest, outstandingRequirement])

  function chooseMethod(next: string) {
    setWithdrawn(null)
    applyMethod(next)
  }

  // Moving off a method - to another one, or to none at all when the order has
  // grown past what this one may be used for. Everything the old method put on
  // screen goes with it.
  function applyMethod(next: string | null) {
    setMethod(next)
    setError(null)
    // Instructions belong to the method that was showing a moment ago - leaving
    // bank details on screen under a card form is its own small lie. The same
    // goes for anything a module said about the old method.
    setInstructions(null)
    setNotes([])
    // Card fields belonging to the method that was showing a moment ago have to
    // go with it: leaving them up would let "Place order" submit a card to a
    // provider the shopper is no longer paying with.
    setIntentFields(null)
    moduleSubmitRef.current = null
    preparedRef.current = null
    updateCheckoutState({ paymentMethod: next })
    // No prepareIntent call here on purpose: picking a method creates nothing.
    // The order is made by "Place order", and only by it.
  }

  // What the rest of the checkout still owes, kept up to date for the note beside
  // the chosen method. Nothing is prepared here - not on a pick, not on the last
  // box being filled in. Every prepare is a real order (or checkout draft) and a
  // live provider intent, and this effect used to make one about a second after any
  // method was picked: a shopper who clicked bank transfer to read the bank
  // details, then went with card, left a bank-transfer order in the shop's list
  // that nobody had placed and that no email had announced. Orders are made by
  // "Place order" alone; see placeOrder.
  useEffect(() => {
    function sync() {
      const state = getCheckoutState()
      setAwaiting(config && state.paymentMethod ? outstandingRequirement(state) : null)
    }
    sync()
    return subscribeCheckoutState(sync)
  }, [config, outstandingRequirement])

  // The methods this order may actually be paid with. A shop can say that a
  // method is only for orders above (or below) a certain size - a flat fee is
  // the cheaper way to take a big order and a percentage the cheaper way to take
  // a small one - and a method that would be refused is not worth offering. See
  // lib/payments/order-value-limits.ts.
  const offeredMethods = filterMethodsByOrderValue(
    config?.enabledPaymentMethods ?? [],
    config?.paymentMethodOrderValueLimits,
    orderTotal,
  )
  // Joined rather than the array itself: the filter above builds a new one every
  // render, and the effect below must run when the ANSWER changes, not when the
  // reference does.
  const offeredKey = offeredMethods.join('|')

  // A basket that has grown (or shrunk) past what the chosen method may be used
  // for. The choice is dropped rather than left to fail at the till, and the
  // shopper is told why in the same terms the method was offered in - a radio
  // button that silently unpicks itself is a bug from where they are sitting.
  useEffect(() => {
    if (!config) return
    const chosen = getCheckoutState().paymentMethod
    if (!chosen || offeredMethods.includes(chosen)) return
    const sentence = orderValueLimitSentence(
      orderValueLimitFor(config.paymentMethodOrderValueLimits, chosen),
      (amount) => formatMoney(amount, config.currencySymbol),
    )
    const name = BUILT_IN_METHOD_LABELS[chosen] ?? config.paymentMethodLabels?.[chosen] ?? chosen
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the extra render is the point: the basket changed underneath a choice that is no longer allowed, and it only fires when that answer actually changes.
    setWithdrawn(
      sentence
        ? `${name} is only available for ${sentence}, so it is no longer selected. Please choose another way to pay.`
        : `${name} is not available for an order of this size, so it is no longer selected. Please choose another way to pay.`,
    )
    applyMethod(null)
    // offeredKey rather than the array: see above.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- applyMethod is re-made every render; naming it here would re-run this on every keystroke.
  }, [config, offeredKey])

  // What the chosen method's own fields draw from, worked out during render
  // rather than held in state: the publishable half is a plain function of the
  // method and the config already in hand, and computing it here is what lets
  // the fields appear the instant the method is picked with nothing to wait for.
  //
  // The intent's half is merged over the top, so the amount to authorise turns
  // up in the fields the moment there is an order to have one. A fresh object
  // each render is harmless - the fields key their own mounting on the values
  // inside it, not on its identity.
  const staticFields = method ? config?.paymentMethodClientFields?.[method] : undefined
  const perOrderFields = method && intentFields?.method === method ? intentFields.config : undefined
  const activeFieldsConfig =
    staticFields || perOrderFields ? { ...(staticFields ?? {}), ...(perOrderFields ?? {}) } : null

  // What the chosen method means for this order, asked for the moment it is
  // chosen. The order-creating route hands back the same sentences, but it
  // cannot be called until the checkout is filled in and every compulsory box is
  // ticked - so a shopper weighing card against bank transfer used to be told
  // what bank transfer does to their delivery dates only after they had agreed
  // to the terms, which is some way past the point they were deciding. This
  // creates nothing; see the payment-note route.
  useEffect(() => {
    if (!method || !populated) return
    let cancelled = false
    // The question last asked (or still being asked) for this method. A cart
    // event that leaves the basket as it was - the cart islands fire one for all
    // sorts of reasons - asks the same question again and gets the same answer,
    // against a route with a tight per-visitor limit. Cleared when an ask fails,
    // so a refused or dropped one is tried again on the next event.
    let asked: string | null = null

    function fetchNote() {
      const chosen = method
      if (!chosen) return
      const body = JSON.stringify({ lines: getCart(), paymentMethod: chosen })
      if (body === asked) return
      asked = body
      const forget = () => { if (asked === body) asked = null }
      fetch('/api/m/shop/public/checkout/payment-note', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body,
      })
        .then((r) => {
          if (r.ok) return r.json()
          forget()
          return null
        })
        .then((data) => {
          // A method switched during the round trip owns the panel now. And once
          // there is a real order for this method, its own notes are the ones
          // that count - they were computed from the lines as actually ordered.
          if (cancelled || !data || getCheckoutState().paymentMethod !== chosen) return
          // Bank details and the like: the shop's own published wording, shown
          // as soon as the method is picked. They used to come back with the
          // order the checkout made in the background on a pick, which is
          // exactly what it no longer does.
          setInstructions(typeof data.instructions === 'string' && data.instructions ? data.instructions : null)
          if (preparedRef.current?.method === chosen) return
          setNotes(Array.isArray(data.notes) ? data.notes.filter((n: unknown): n is string => typeof n === 'string' && n.length > 0) : [])
        })
        // Silent: this is something extra the shopper is being told, and failing
        // to tell them must not put an error on a checkout that is working.
        .catch(() => { forget() })
    }

    fetchNote()
    // The sentence quotes a figure off the basket (the longest lead time in it),
    // so a basket edited on the checkout page has to ask again.
    const unsubscribe = subscribeCart(fetchNote)
    return () => { cancelled = true; unsubscribe() }
  }, [method, populated])

  // The Review block's "Place order" button dispatches this event - the actual
  // Stripe/manual confirmation logic lives here since this is the block that
  // holds the mounted Elements instance (Puck blocks don't share React state).
  useEffect(() => {
    async function placeOrder(event: Event) {
      // A wallet button above "Place order" has already opened its sheet, had
      // the shopper approve it, and tokenised - all of it inside the click, as
      // Apple Pay insists. What arrives here is that token, and it stands in
      // for whatever the method's on-page fields would have produced.
      const walletPayload = (event as CustomEvent<{ paymentPayload?: unknown } | undefined>).detail?.paymentPayload

      if (!method) {
        window.dispatchEvent(new CustomEvent('cactus-shop-order-error', { detail: 'Please choose a payment method first.' }))
        return
      }
      // Silently, and deliberately so: the first press is still working and the
      // button already says so. An error here would be a lie about a payment
      // that has not failed, and - worse - the Review block treats an error as
      // "that press is over" and re-enables its button, which is precisely the
      // door this is shutting.
      if (placingRef.current) return
      // The shopper has just asked to pay on the provider's own page instead
      // (see payOnProviderPage) and that request is still on its way back. It
      // is about to take them there, so this press must not start a second,
      // on-page payment for the same basket alongside it. Said out loud rather
      // than dropped, because the review step holds its button in "Placing
      // order…" until it hears something back.
      if (handoverRef.current) {
        window.dispatchEvent(new CustomEvent('cactus-shop-order-error', { detail: 'One moment - you are being taken to the payment page.' }))
        return
      }
      placingRef.current = true

      try {
        // A method restored from a previous visit (reload, or off to the bank and
        // back) has no live intent in this mount, and the order left behind in
        // sessionStorage belongs to that abandoned attempt. Confirming that one
        // would wave the shopper through to the confirmation page without a penny
        // changing hands, so start a fresh payment instead.
        let prepared = preparedRef.current
        const submitted = submittedRef.current
        const resubmitting = submitted !== null && prepared !== null && prepared.method === method && submitted.orderId === prepared.orderId
        const freshlyPrepared = !prepared || prepared.method !== method
        // Prepared, but for a checkout that has moved on since: a different
        // delivery choice, a coupon on or off, a basket edited, a line of the
        // address put right. The order and the payment behind it are a snapshot
        // of the checkout as it was, so paying them would charge a total the
        // button no longer shows and send the parcel to the address as it was.
        // Prepared again instead, and the new order is the one paid for.
        const changedSincePrepared = prepared !== null && !freshlyPrepared
          && prepared.orderSnapshot !== orderRequest(method).snapshot
        if (!resubmitting && (freshlyPrepared || changedSincePrepared)) prepared = await prepareIntent(method)
        if (!prepared) throw new Error('Could not start checkout')

        // Providers that authorise on their own site (PayPal, open banking).
        // This is the one and only place that hands the shopper over, and it
        // happens on "Place order" - never on picking the radio button.
        if (prepared.approvalUrl) {
          // A method whose fields were only created by the prepare above has
          // not had them on screen for so much as a frame, and this branch would
          // walk the shopper straight past the very thing they were meant to
          // fill in. It is the same guard the card branches below already carry,
          // and since nothing is prepared before "Place order" is pressed, it
          // applies to every first press: without it, that press would always be
          // a silent handover past the bank picker.
          //
          // The second press goes through either way. A handover method's own
          // fields are a shortcut - choosing a bank here rather than on the
          // provider's page - never a requirement, so nothing here may become
          // one.
          if (freshlyPrepared && prepared.clientFields && paymentFields?.[method]) {
            throw new Error('Please finish the payment details above, then place your order.')
          }
          if (method === 'PAYPAL') sessionStorage.setItem('cactus_shop_paypal_order_id', prepared.providerOrderId ?? '')
          // A shopper on the dark storefront gets a word of warning first: the
          // provider draws its own site in its own colours, and being handed a
          // white screen at the moment you approve a payment is a shock nobody
          // needs. The notice hands them over by itself if they leave it alone,
          // so this is a pause rather than a stop.
          if (isDarkTheme()) { setHandover({ url: prepared.approvalUrl, method }); return }
          window.location.href = prepared.approvalUrl
          return
        }

        let payload: unknown = {}
        if (resubmitting && submitted) {
          // The same confirm as last time, word for word - see submittedRef.
          payload = submitted.payload
        } else if (walletPayload !== undefined) {
          // Straight through. The card fields are not asked for anything - they
          // may not even be on the page - and nothing here reads the token: the
          // confirm route hands it to the provider, which re-checks the amount
          // and the currency against the order the prepare above just created.
          payload = walletPayload
        } else if (method === 'STRIPE') {
          // A card form that was only just mounted is necessarily empty, so ask
          // rather than submit a blank card and relay Stripe's error for it. Its
          // fields are built from the intent, and the intent is only made by this
          // press, so the first press draws the card box and the second pays.
          if (freshlyPrepared) throw new Error('Please enter your card details, then place your order.')
          // The same, for a card box drawn afresh because the order changed.
          if (changedSincePrepared) throw new Error('Your order has changed since you entered your card, so please enter your card details again, then place your order.')
          const stripe = stripeInstanceRef.current
          if (!stripe || !stripeElementsRef.current) throw new Error('Payment form not ready')
          const result = await stripe.confirmPayment({ elements: stripeElementsRef.current, confirmParams: { return_url: window.location.href }, redirect: 'if_required' })
          if (result.error) throw new Error(result.error.message)
          payload = { paymentIntentId: result.paymentIntent?.id }
        } else if (prepared.clientFields && paymentFields?.[method]) {
          // A module's own payment fields, filled in on this page.
          //
          // Deliberately NOT gated on freshlyPrepared, unlike the Stripe branch
          // above. Stripe's fields are built BY the prepare call, so on the
          // press that created them they are necessarily empty. A module's are
          // drawn when the method is picked (see the effect that reads
          // paymentMethodClientFields) and have been sitting there ever since -
          // so a shopper who typed their card before ticking the terms box has
          // genuinely filled them in, and sending them round again for a second
          // press would be the same discourtesy in a new place. Fields that ARE
          // empty say so themselves, in their own wording.
          //
          // No submit registered is not a failure. A module whose fields only
          // record a choice (which bank, say) has nothing to hand over at this
          // point and says so by never registering one - see the contract file.
          //
          // What does come back is whatever the component decided to hand over:
          // a one-time card token, typically. It goes straight through to the
          // confirm route, which gives it to the provider's own confirmPayment.
          // Nothing here reads it, and nothing here treats it as proof of
          // anything - the server still asks the provider whether money moved.
          //
          // The config is handed over at CALL time, freshly merged from the
          // intent that resolved a few lines above. The registered function is
          // whatever the component last registered, which - since nothing has
          // waited for React to re-render since the intent arrived - is very
          // often the one from before there was an amount to authorise. Left to
          // its own closure it asks the provider to verify a payment of
          // nothing, and the shopper is told their arguments are invalid.
          const submit = moduleSubmitRef.current
          if (submit) {
            payload = await submit({
              ...(config?.paymentMethodClientFields?.[method] ?? {}),
              ...prepared.clientFields,
            })
          }
        }

        submittedRef.current = { orderId: prepared.orderId, payload }
        const res = await fetch('/api/m/shop/public/checkout/confirm', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: prepared.orderId, payload }),
        })
        // A definite no - refused, not found, not valid - means this attempt is
        // over and the next press may start afresh. A timeout or a server that
        // fell over says nothing about the money, so the confirm stands.
        if (!res.ok && res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) submittedRef.current = null
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error ?? 'Payment could not be confirmed')

        const customerEmail = getCheckoutState().customerEmail

        // Deliberately does NOT empty the basket here. Emptying it fires the
        // cart subscription, every block on this page decides checkout has
        // nothing to sell, and the shopper watches their order turn into "Your
        // basket is empty" for the length of a page load - having just paid.
        // The confirmation page clears it on arrival instead (see
        // clearPlacedOrderState), which is already how a shopper coming back
        // from PayPal or their bank gets emptied, and it has the better
        // instinct besides: a payment that comes back failed keeps its basket.
        // The signed token, never the customer's email: a URL ends up in access
        // logs, browser history and the Referer sent to every third party this
        // page loads. See lib/order-receipt-token.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- see the note above - the cart subscription on this page must be torn down, not re-rendered
        window.location.href = `/shop/checkout/confirmation?orderNumber=${encodeURIComponent(prepared.orderNumber)}&t=${encodeURIComponent(prepared.receiptToken)}`
      } catch (err) {
        window.dispatchEvent(new CustomEvent('cactus-shop-order-error', { detail: err instanceof Error ? err.message : 'Payment failed' }))
      } finally {
        // Released on the way out, including the success path: that path
        // navigates to the confirmation page, so the flag going false a moment
        // before the browser leaves changes nothing. A failure genuinely is
        // over, and the shopper must be able to try again with another card.
        placingRef.current = false
      }
    }

    window.addEventListener('cactus-shop-place-order', placeOrder)
    return () => window.removeEventListener('cactus-shop-place-order', placeOrder)
  }, [config, method, paymentFields, prepareIntent, orderRequest])

  // The review step says when its slot appears or disappears. An empty basket
  // takes the whole step off the page, and a layout may have no review step at
  // all - both land the fields back here, which is where they were before any
  // of this and is a perfectly good place for them.
  useEffect(() => {
    function sync() { setFieldsSlot(findCheckoutPaymentSlot()) }
    sync()
    window.addEventListener(CHECKOUT_PAYMENT_SLOT_EVENT, sync)
    return () => window.removeEventListener(CHECKOUT_PAYMENT_SLOT_EVENT, sync)
  }, [])

  // The card fields, whoever's they are. Built here and drawn wherever the
  // portal below puts them - see checkout-payment-slot.ts. Everything that
  // makes them work stays in this block: the intent that feeds them, the
  // submit handle "Place order" calls, and the withdrawal of that handle the
  // moment the shopper switches method.
  //
  // null when there is nothing to draw, so neither home is left with an empty
  // box opening a gap in a grid that has spacing of its own.
  const moduleFieldsComponent = method && activeFieldsConfig ? paymentFields?.[method] : undefined
  const cardFields: ReactNode = (method !== 'STRIPE' && !moduleFieldsComponent) ? null : (
    // Keeps its own spacing, because it is drawn in two different grids.
    <div style={{ display: 'grid', gap: '0.75rem' }}>
      {method === 'STRIPE' && (
        <div style={{ display: 'grid', gap: '0.5rem' }}>
          {/* Mounted whether or not the card fields have been created yet: the
              Stripe Elements instance needs this node to already exist when it
              arrives, so it must not wait on a render of its own. */}
          <div ref={elementsRef} />
          {/* Reassurance sits with the card fields - the point of anxiety - not
              in a footer nobody reads. */}
          {!awaiting && (
            <p style={{ color: 'var(--color-text-muted)', fontSize: '0.8125rem', margin: 0 }}>
              🔒 Card details go straight to the payment provider, encrypted - they never touch this site.
            </p>
          )}
        </div>
      )}
      {/* A module's own card fields, drawn where Stripe's would be. Rendered
          only for the chosen method and only once its intent has arrived with
          something for them to work with, so a shop with two card providers
          installed still loads exactly one SDK - the one being paid with. */}
      {(() => {
        const Fields = moduleFieldsComponent
        if (!Fields || !activeFieldsConfig) return null
        // Deliberately no reassurance line of shop's own underneath. The Stripe
        // block above can promise the card goes straight to the provider
        // because shop knows those fields are a card; these it does not. The
        // same sentence under a list of banks would be talking about a card
        // nobody is being asked for. A provider that collects card details says
        // so from inside its own component, where the claim is true.
        return (
          <Fields
            config={activeFieldsConfig}
            payer={payer}
            onError={setError}
            registerSubmit={(submit) => { moduleSubmitRef.current = submit }}
            payOnProviderPage={payOnProviderPage}
          />
        )
      })()}
    </div>
  )

  // Empty basket: nothing to pay for. Rendering payment methods here invites a
  // click that can only end in an error from the payment-intent route.
  if (!populated) return null

  return (
    // The top margin is the gap to the step above: these are separate blocks in
    // one Puck zone, so nothing else puts air between the checkout steps.
    <section style={{ display: 'grid', gap: '0.75rem', maxWidth: 480, marginTop: '2rem' }}>
      <h2 style={{ fontSize: '1.125rem', margin: 0 }}>{heading || 'Payment method'}</h2>
      {/* An alert, like the review step's: a method that could not be set up,
          or a card box that refused, is news the shopper has to hear even with
          focus somewhere else on the page. */}
      {error && <p role="alert" style={{ color: 'var(--color-danger)' }}>{error}</p>}
      {/* The chosen method has just stopped being one this order may use. Said
          plainly, above the list, because the shopper is about to find their
          selection gone and should not have to work out why. */}
      {withdrawn && (
        <p role="status" style={{ color: 'var(--color-text)', fontSize: '0.875rem', margin: 0 }}>{withdrawn}</p>
      )}
      {/* Nothing at all fits this order. Rare, and only reachable on a shop that
          has put a size limit on every method it takes, but a payment step with
          an empty list and no explanation is the worst way to find out. */}
      {config && offeredMethods.length === 0 && (
        <p style={{ color: 'var(--color-danger)', margin: 0 }}>
          There is no way to pay for an order of this size online. Please get in touch and we will sort it out.
        </p>
      )}
      <div style={{ display: 'grid', gap: '0.5rem' }}>
        {offeredMethods.map((m, i) => {
          const logo = config?.paymentMethodLogos?.[m]
          const description = config?.paymentMethodDescriptions?.[m]
          return (
            // Aligned to the top rather than the middle: with a second line
            // under the name, centring floats the radio button and the logo
            // into the gap between the two lines.
            <label key={m} style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', border: '1px solid var(--color-border)', borderRadius: 6, padding: '0.5rem 0.75rem' }}>
              {/* The review step's "still to do" line links here, the same way it
                  links to the boxes on the steps above. Only the first radio is
                  marked: the ask is "pick one", not "pick this one". */}
              <input type="radio" name="paymentMethod" data-shop-field={i === 0 ? 'paymentMethod' : undefined} checked={method === m} onChange={() => chooseMethod(m)} disabled={loading} style={{ marginTop: '0.2rem' }} />
              {logo && <PaymentMethodLogo logo={logo} />}
              <span style={{ display: 'grid', gap: '0.125rem', minWidth: 0 }}>
                <span>{BUILT_IN_METHOD_LABELS[m] ?? config?.paymentMethodLabels?.[m] ?? m}</span>
                {description && (
                  <span style={{ color: 'var(--color-text-secondary)', fontSize: '0.8125rem', lineHeight: 1.35 }}>{description}</span>
                )}
              </span>
            </label>
          )
        })}
      </div>
      {/* What this method means for the order, from whichever module knows -
          above the pay-here fields, because it is a consequence of the choice
          just made rather than part of paying. */}
      {notes.length > 0 && (
        <div
          role="note"
          style={{
            display: 'grid', gap: '0.375rem', margin: 0, padding: '0.625rem 0.75rem',
            border: '1px solid var(--color-info-border)', borderRadius: 6,
            background: 'var(--color-info-subtle)', color: 'var(--color-text)', fontSize: '0.875rem',
          }}
        >
          {notes.map((note, i) => <p key={i} style={{ margin: 0 }}>{note}</p>)}
        </div>
      )}
      {/* Says what is still owed and what it unlocks. It is a note, not a
          rebuke: the choice above has been kept, and nothing has gone wrong.
          Only the details are worth mentioning - the tickboxes sit right beside
          the button that is about to ask for them, and being told twice on one
          screen to tick a box you can already see reads as nagging. */}
      {method && awaiting === 'details' && (
        <p style={{ color: 'var(--color-text-secondary)', fontSize: '0.875rem', margin: 0 }}>
          Fill in your contact and delivery details above, then place your order.
        </p>
      )}
      {/* Drawn in the review step, beside the button that pays - or here, when
          a layout has no review step to lend a slot. Either way these are this
          block's own React tree, so nothing remounts and nothing the shopper
          has typed is lost when the slot comes or goes. */}
      {cardFields && (fieldsSlot ? createPortal(cardFields, fieldsSlot) : cardFields)}
      {instructions && <p style={{ whiteSpace: 'pre-wrap', color: 'var(--color-text-muted)' }}>{instructions}</p>}
      {/* Named the same way the radio button above it is named, so the shopper
          is told they are off to the thing they actually picked. */}
      {handover && (
        <HandoverDarkModeNotice
          providerName={BUILT_IN_METHOD_LABELS[handover.method] ?? config?.paymentMethodLabels?.[handover.method] ?? handover.method}
          onContinue={() => { window.location.href = handover.url }}
        />
      )}
    </section>
  )
}
