import { prisma, type PrismaTransactionClient } from '@/lib/db/prisma'
import { Prisma } from '@prisma/client'
import { decrementPreOrderCount, getProductsByIds } from '@/modules/shop/lib/db/products'
import { normaliseStoredPhone, withStoredPhone } from '@/modules/shop/lib/phone'
import { nextDue, resolveOrderLineDueDates, type DueParcel } from '@/modules/shop/lib/order-line-due-date'
import { deliveryBookingForShipment } from '@/modules/shop/lib/delivery-slot'
import { getSiteTimezone } from '@/lib/config/timezone.server'
import type { LineMeta, ShpAddress, ShpOrder, ShpOrderAgreement, ShpOrderItem, ShpOrderKind, ShpOrderStatus, ShpPaymentMethod, ShpPaymentStatus } from '@/modules/shop/lib/types'

function mapOrder(r: Record<string, unknown>): ShpOrder {
  return {
    id: r.id as string,
    orderNumber: r.order_number as string,
    // Migration 052. Defaulted here as well as in the DDL so a row read through
    // a query shape cached before the column existed answers "a sale", which is
    // what every order placed before replacements existed was.
    kind: (r.kind as ShpOrderKind | null) ?? 'SALE',
    parentOrderId: (r.parent_order_id as string | null) ?? null,
    status: r.status as ShpOrderStatus,
    memberId: (r.member_id as string | null) ?? null,
    customerEmail: r.customer_email as string,
    customerName: r.customer_name as string,
    customerOrganisation: (r.customer_organisation as string | null) ?? null,
    customerReference: (r.customer_reference as string | null) ?? null,
    customerPhone: (r.customer_phone as string | null) ?? null,
    shippingAddress: r.shipping_address as ShpAddress,
    // Migration 046. Defaulted here as well as in the DDL so a row read through
    // an older cached query shape answers "nothing said" rather than undefined.
    deliveryInstructions: (r.delivery_instructions as string | null) ?? null,
    billingAddress: (r.billing_address as ShpAddress | null) ?? null,
    subtotal: (r.subtotal as { toString(): string }).toString(),
    discountAmount: (r.discount_amount as { toString(): string }).toString(),
    shippingAmount: (r.shipping_amount as { toString(): string }).toString(),
    taxAmount: (r.tax_amount as { toString(): string }).toString(),
    total: (r.total as { toString(): string }).toString(),
    taxMode: r.tax_mode as ShpOrder['taxMode'],
    currency: r.currency as string,
    couponId: (r.coupon_id as string | null) ?? null,
    couponCode: (r.coupon_code as string | null) ?? null,
    paymentMethod: r.payment_method as ShpPaymentMethod,
    // Migration 032. Set only where a later payment attempt changed the method
    // above, so NULL is the ordinary answer rather than a missing value.
    originalPaymentMethod: (r.original_payment_method as ShpPaymentMethod | null) ?? null,
    paymentStatus: r.payment_status as ShpPaymentStatus,
    paymentReference: (r.payment_reference as string | null) ?? null,
    paidAt: (r.paid_at as Date | null) ?? null,
    shippingRateId: (r.shipping_rate_id as string | null) ?? null,
    shippingRateName: (r.shipping_rate_name as string | null) ?? null,
    // jsonb comes back already parsed; NULL on an order placed before the shop
    // asked anything.
    agreements: (r.agreements as ShpOrderAgreement[] | null) ?? null,
    // Migration 062. Null means nothing asked this checkout (module absent, or
    // shown but never touched) - not the same as an explicit no.
    marketingConsent: (r.marketing_consent as boolean | null) ?? null,
    // Columns added by migration 020. Defaulted here as well as in the DDL so a
    // row read through an older cached query shape still answers "email only"
    // rather than undefined.
    notifyEmail: (r.notify_email as boolean | null) ?? true,
    notifySms: (r.notify_sms as boolean | null) ?? false,
    notifyPhone: (r.notify_phone as string | null) ?? null,
    // Migration 065, defaulted for the same reason: an older query shape still
    // answers "ask", which is what every order did before the column existed.
    askForReview: (r.ask_for_review as boolean | null | undefined) ?? true,
    createdAt: r.created_at as Date,
    updatedAt: r.updated_at as Date,
  }
}

function mapOrderItem(r: Record<string, unknown>): ShpOrderItem {
  return {
    id: r.id as string,
    orderId: r.order_id as string,
    productId: (r.product_id as string | null) ?? null,
    productName: r.product_name as string,
    productSku: (r.product_sku as string | null) ?? null,
    saleSku: (r.sale_sku as string | null) ?? null,
    productType: r.product_type as ShpOrderItem['productType'],
    quantity: r.quantity as number,
    unitPrice: (r.unit_price as { toString(): string }).toString(),
    taxRate: (r.tax_rate as { toString(): string }).toString(),
    taxAmount: (r.tax_amount as { toString(): string }).toString(),
    total: (r.total as { toString(): string }).toString(),
    refundedQty: r.refunded_qty as number,
    isPreOrder: r.is_pre_order as boolean,
    preOrderDispatchDate: (r.pre_order_dispatch_date as Date | null) ?? null,
    // jsonb comes back already parsed (or null for an unpersonalised line).
    lineMeta: (r.line_meta as LineMeta | null) ?? null,
    orderSizeDeduction: r.order_size_deduction != null ? (r.order_size_deduction as { toString(): string }).toString() : null,
    // Defaulted here as well as in the DDL, for the reason the notify_* columns
    // are: a row read through a query shape cached before the column existed
    // still answers "returnable" rather than undefined.
    returnable: (r.returnable as boolean | null | undefined) ?? true,
    nonReturnableNote: (r.non_returnable_note as string | null) ?? null,
    // Same defaulting, the other way up: a line read through an older query
    // shape answers "an ordinary return", never "at our discretion".
    returnsDiscretionary: (r.returns_discretionary as boolean | null | undefined) ?? false,
    // Migration 052. Null on every line but a replacement part's.
    replacesOrderItemId: (r.replaces_order_item_id as string | null) ?? null,
  }
}

export async function getOrderById(id: string): Promise<ShpOrder | null> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`SELECT * FROM "shp_orders" WHERE "id" = ${id} LIMIT 1`
  return rows[0] ? mapOrder(rows[0]) : null
}

/** The postcode an order is going to, or null where it has none. Couriers who
 *  keep the full details of a delivery behind the destination postcode
 *  (Palletways) are asked with this, exactly as their own page asks the
 *  customer for it. Read on its own so a tracking poll does not load the
 *  whole order to get one field. */
export async function getOrderDeliveryPostcode(orderId: string): Promise<string | null> {
  const rows = await prisma.$queryRaw<Array<{ postcode: string | null }>>`
    SELECT "shipping_address"->>'postcode' AS postcode FROM "shp_orders" WHERE "id" = ${orderId} LIMIT 1
  `
  const postcode = rows[0]?.postcode?.trim() ?? ''
  return postcode || null
}

export async function getOrderByNumber(orderNumber: string): Promise<ShpOrder | null> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`SELECT * FROM "shp_orders" WHERE "order_number" = ${orderNumber} LIMIT 1`
  return rows[0] ? mapOrder(rows[0]) : null
}

/**
 * Every order matching any of the ways a customer might have typed their order
 * number - see lib/order-lookup.ts for where the candidates come from.
 *
 * Returns them all rather than picking one, because picking one is the caller's
 * decision and there is a right answer only when there is exactly one row: on a
 * shop whose numbering has changed over the years, '172' could genuinely mean
 * both 'DW000172' and '172', and quietly showing the postcode form for whichever
 * came back first would be a lock fitted to the wrong door.
 *
 * Capped at two rows because that is all the caller needs to know - one is an
 * answer, two is "type it in full".
 */
export async function findOrdersByNumberCandidates(candidates: string[]): Promise<ShpOrder[]> {
  if (candidates.length === 0) return []
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT * FROM "shp_orders" WHERE "order_number" IN (${Prisma.join(candidates)}) LIMIT 2
  `
  return rows.map(mapOrder)
}

// Guest lookup: order number + email must both match (no enumeration - spec 8.1).
export async function getOrderByNumberAndEmail(orderNumber: string, email: string): Promise<ShpOrder | null> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT * FROM "shp_orders" WHERE "order_number" = ${orderNumber} AND lower("customer_email") = lower(${email}) LIMIT 1
  `
  return rows[0] ? mapOrder(rows[0]) : null
}

// Resolve an order from the provider reference stored by markOrderPaid (for
// Stripe that reference is the PaymentIntent id). Stripe's charge.refunded
// event only carries the intent id on the charge, not the shpOrderId metadata
// (that lives on the PaymentIntent and Stripe never copies it to the charge),
// so a dashboard refund has to be matched back to the order this way.
export async function getOrderByPaymentReference(reference: string): Promise<ShpOrder | null> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`SELECT * FROM "shp_orders" WHERE "payment_reference" = ${reference} LIMIT 1`
  return rows[0] ? mapOrder(rows[0]) : null
}

export async function getOrderItems(orderId: string): Promise<ShpOrderItem[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`SELECT * FROM "shp_order_items" WHERE "order_id" = ${orderId} ORDER BY "id" ASC`
  return rows.map(mapOrderItem)
}

/** The lines of many orders in one query, keyed by order id - every id asked
 *  for is present, with an empty list when it has no lines. Each list is in the
 *  same order getOrderItems gives. For a caller walking a long list of orders,
 *  where a query per order is the cost that grows. */
export async function getOrderItemsForOrders(orderIds: string[]): Promise<Map<string, ShpOrderItem[]>> {
  const byOrder = new Map<string, ShpOrderItem[]>(orderIds.map((id) => [id, []]))
  if (orderIds.length === 0) return byOrder
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT * FROM "shp_order_items" WHERE "order_id" = ANY(${orderIds}::text[]) ORDER BY "id" ASC
  `
  for (const row of rows) byOrder.get(row.order_id as string)?.push(mapOrderItem(row))
  return byOrder
}

export async function getOrderItemById(id: string): Promise<ShpOrderItem | null> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`SELECT * FROM "shp_order_items" WHERE "id" = ${id} LIMIT 1`
  return rows[0] ? mapOrderItem(rows[0]) : null
}

export type CreateOrderInput = {
  // Normally left off and minted by the column default. It is supplied when the
  // id was decided BEFORE the order existed - a checkout draft mints it so the
  // payment provider can be handed a reference that survives into the order it
  // eventually becomes. See lib/checkout-draft.ts.
  id?: string | null
  orderNumber: string
  /** Omitted on everything a shopper buys, which is what the default says. */
  kind?: ShpOrderKind
  /** The order being put right. Only ever set beside kind: 'REPLACEMENT'. */
  parentOrderId?: string | null
  /**
   * Where the order starts life. Omitted means PENDING/PENDING - an order
   * waiting on money, which is every order a checkout makes.
   *
   * A replacement part owes nothing and is a picking job from the moment it is
   * raised, so it is born PROCESSING and settled. Left as explicit inputs
   * rather than derived from `kind` here, because this function's whole job is
   * to write down what it is told.
   */
  // 'UNCOMPLETE' is not a stored status: every order that is not finished
  // with (not completed, cancelled or fully refunded).
  status?: ShpOrderStatus | 'UNCOMPLETE'
  paymentStatus?: ShpPaymentStatus
  paidAt?: Date | null
  memberId?: string | null
  customerEmail: string
  customerName: string
  customerOrganisation?: string | null
  customerReference?: string | null
  customerPhone?: string | null
  shippingAddress: ShpAddress
  deliveryInstructions?: string | null
  billingAddress?: ShpAddress | null
  subtotal: number
  discountAmount: number
  shippingAmount: number
  taxAmount: number
  total: number
  taxMode: 'INCLUSIVE' | 'EXCLUSIVE'
  currency: string
  couponId?: string | null
  couponCode?: string | null
  paymentMethod: ShpPaymentMethod
  /**
   * How the customer asked to be kept posted. Omitted is email only, which is
   * what an order is born with and what the checkout overwrites a moment later
   * through setOrderNotifyChannels.
   *
   * Supplied when an order INHERITS somebody's choice rather than asking for it:
   * a replacement part carries the original order's, because a guest who ticked
   * "text me" is owed a text about the part as much as about the chair, and a
   * guest order has no account for the preference to live on.
   */
  notifyEmail?: boolean
  notifySms?: boolean
  notifyPhone?: string | null
  shippingRateId?: string | null
  shippingRateName?: string | null
  agreements?: ShpOrderAgreement[] | null
  /** True/false answer to shop's well-known marketing-consent checkout key, or
   *  null when nothing asked it this checkout - see checkout-state.ts. */
  marketingConsent?: boolean | null
  items: Array<{
    productId: string | null
    productName: string
    productSku: string | null
    /** The supplier's clearance code, ONLY when this line was actually charged
     *  at the sale price - see ShpOrderItem.saleSku. */
    saleSku?: string | null
    productType: ShpOrderItem['productType']
    quantity: number
    unitPrice: number
    taxRate: number
    taxAmount: number
    total: number
    isPreOrder: boolean
    preOrderDispatchDate: Date | null
    lineMeta?: LineMeta | null
    /** Per unit, already taken off `unitPrice` - see ShpOrderItem. Omitted or
     *  null on every line that carried none. */
    orderSizeDeduction?: number | null
    /** Resolved at checkout (variation child over its listing). Omitted means
     *  returnable, which is what every line on an untouched catalogue is. */
    returnable?: boolean
    /** The wording that goes with a refusal, resolved at checkout from the
     *  LISTING where the line is a variation. Omitted or null reads as the stock
     *  sentence. */
    nonReturnableNote?: string | null
    /** Resolved at checkout beside `returnable`. Omitted reads as an ordinary
     *  return, which is what every line on an untouched catalogue is. */
    returnsDiscretionary?: boolean
    /** The line of an earlier order this part puts right. Replacements only. */
    replacesOrderItemId?: string | null
  }>
}

// The order row + item snapshot, written inside a transaction the CALLER owns.
//
// Split out from createPendingOrder because a draft-backed checkout has to do
// more in the same transaction than create the order: it deletes the draft the
// order was made from, and the two must stand or fall together (see
// lib/checkout-draft.ts). Everything about how an order row is born lives here,
// so there is still exactly one place it happens.
//
// The phone numbers - the order's own and any on its addresses - are put into
// canonical form here rather than at each caller:
// this is the one place an order row is ever born, so a number typed on the
// checkout, on the admin's manual order screen or by a module calling in is
// stored the same way and can be searched for as one thing. See lib/phone.ts.
export async function insertOrderRows(tx: PrismaTransactionClient, data: CreateOrderInput): Promise<{ id: string; orderNumber: string }> {
  const rows = await tx.$queryRaw<[{ id: string }]>`
    INSERT INTO "shp_orders" (
      "id",
      "order_number", "member_id", "customer_email", "customer_name", "customer_organisation", "customer_reference", "customer_phone",
      "shipping_address", "delivery_instructions", "billing_address", "subtotal", "discount_amount", "shipping_amount",
      "tax_amount", "total", "tax_mode", "currency", "coupon_id", "coupon_code",
      "payment_method", "shipping_rate_id", "shipping_rate_name", "agreements",
      "kind", "parent_order_id", "status", "payment_status", "paid_at",
      "notify_email", "notify_sms", "notify_phone", "marketing_consent"
    ) VALUES (
      -- An id the caller decided earlier, or the one the column would have
      -- given it anyway. Written as a value rather than left to the default
      -- so both cases go through one statement.
      COALESCE(${data.id ?? null}::text, gen_random_uuid()::text),
      ${data.orderNumber}, ${data.memberId ?? null}, ${data.customerEmail}, ${data.customerName},
      ${data.customerOrganisation?.trim() || null}, ${data.customerReference?.trim() || null},
      ${normaliseStoredPhone(data.customerPhone)},
      ${JSON.stringify(withStoredPhone(data.shippingAddress))}::jsonb, ${data.deliveryInstructions?.trim() || null},
      ${data.billingAddress ? JSON.stringify(withStoredPhone(data.billingAddress)) : null}::jsonb,
      ${data.subtotal}, ${data.discountAmount}, ${data.shippingAmount}, ${data.taxAmount}, ${data.total},
      ${data.taxMode}, ${data.currency}, ${data.couponId ?? null}, ${data.couponCode ?? null},
      ${data.paymentMethod}, ${data.shippingRateId ?? null}, ${data.shippingRateName ?? null},
      ${data.agreements ? JSON.stringify(data.agreements) : null}::jsonb,
      -- Written as values rather than left to the column defaults so a
      -- replacement and a checkout both go through this one statement.
      ${data.kind ?? 'SALE'}, ${data.parentOrderId ?? null},
      ${data.status ?? 'PENDING'}, ${data.paymentStatus ?? 'PENDING'}, ${data.paidAt ?? null},
      ${data.notifyEmail ?? true}, ${data.notifySms ?? false}, ${normaliseStoredPhone(data.notifyPhone)},
      ${data.marketingConsent ?? null}
    )
    RETURNING "id"
  `
  const orderId = rows[0].id
  for (const item of data.items) {
    await tx.$executeRaw`
      INSERT INTO "shp_order_items" (
        "order_id", "product_id", "product_name", "product_sku", "sale_sku", "product_type",
        "quantity", "unit_price", "tax_rate", "tax_amount", "total", "is_pre_order", "pre_order_dispatch_date",
        "line_meta", "order_size_deduction", "returnable", "non_returnable_note", "returns_discretionary",
        "replaces_order_item_id"
      ) VALUES (
        ${orderId}, ${item.productId}, ${item.productName}, ${item.productSku}, ${item.saleSku ?? null}, ${item.productType},
        ${item.quantity}, ${item.unitPrice}, ${item.taxRate}, ${item.taxAmount}, ${item.total},
        ${item.isPreOrder}, ${item.preOrderDispatchDate},
        ${item.lineMeta ? JSON.stringify(item.lineMeta) : null}::jsonb, ${item.orderSizeDeduction ?? null}, ${item.returnable ?? true}, ${item.nonReturnableNote ?? null}, ${item.returnsDiscretionary ?? false},
        ${item.replacesOrderItemId ?? null}
      )
    `
  }
  return { id: orderId, orderNumber: data.orderNumber }
}

// Creates the PENDING order row + item snapshot in one transaction.
//
// Used by the methods that take payment with the shopper still on this site
// (a card form, or a method somebody settles by hand later): the order exists
// before the payment intent, so a webhook or a confirm call always has
// something to update. Methods that hand the shopper over to a bank or a hosted
// payment page do NOT come through here until the money is real - they draft
// the order instead, and create it on settlement. See lib/checkout-draft.ts.
export async function createPendingOrder(data: CreateOrderInput): Promise<{ id: string; orderNumber: string }> {
  return prisma.$transaction((tx) => insertOrderRows(tx, data))
}

// Idempotent, in the same spirit as markOrderPaid below: the `status != status`
// guard means re-sending a status the order already has changes nothing and
// returns false. That boolean is not decoration - anything a caller runs once
// per transition has to be gated on it.
//
// This used to be a bare UPDATE returning nothing, and the admin status route
// decremented pre-order stock whenever the new status was SHIPPED. Walking an
// order SHIPPED -> COMPLETED -> SHIPPED therefore decremented the same
// pre-order units twice, and decrementStockOnShip clamps with GREATEST(...,0),
// so the shop quietly undercounted its own stock rather than erroring.
export async function updateOrderStatus(id: string, status: ShpOrderStatus): Promise<boolean> {
  const result = await prisma.$executeRaw`
    UPDATE "shp_orders" SET "status" = ${status}, "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${id} AND "status" != ${status}
  `
  return result > 0
}

// Which pre-order lines on this order are still waiting on stock.
//
// The dispatch date snapshotted on the line is the primary signal: a date still
// in the future means the stock is not due yet. A date that has passed means it
// has landed, so the line is ready.
//
// A line with no date is the awkward one - a "coming soon, date to be confirmed"
// pre-order. There the product's own is_pre_order flag stands in for the date:
// while the owner still has the product marked as a pre-order, nothing has
// arrived. Unticking it once stock lands is what clears the line, and it is the
// owner's escape hatch out of an otherwise permanent hold. If the product row
// has gone altogether the owner has no lever left to pull, so the line is
// treated as ready rather than jamming the order shut for good.
//
// This lives here rather than in a route because two callers need the SAME
// answer: the status route ENFORCES the HOLD_ALL policy with it, and the
// dispatch route EXPLAINS the hold to the owner with it. Two copies of a rule
// that decides whether an order may go out would drift, and the two would then
// disagree about whether the shop is holding the order.
//
// The undated lines' products are read in one query rather than one per line:
// a big mixed order being marked dispatched under HOLD_ALL otherwise asked for
// the same handful of products over and over before it could say no.
export async function outstandingPreOrderItems(items: ShpOrderItem[]): Promise<ShpOrderItem[]> {
  const now = Date.now()
  const undatedProductIds = [...new Set(items.flatMap((item) =>
    item.isPreOrder && !item.preOrderDispatchDate && item.productId ? [item.productId] : []))]
  // Asks nothing of the database when every pre-order line carries its date.
  const products = await getProductsByIds(undatedProductIds)

  const outstanding: ShpOrderItem[] = []
  for (const item of items) {
    if (!item.isPreOrder) continue
    if (item.preOrderDispatchDate) {
      if (item.preOrderDispatchDate.getTime() > now) outstanding.push(item)
      continue
    }
    if (!item.productId) continue
    if (products.get(item.productId)?.isPreOrder) outstanding.push(item)
  }
  return outstanding
}

// Hands back the pre-order allocation an order is holding, for a cancellation.
// Two guards keep it honest:
//  - `paid_at IS NOT NULL`, because the allocation is only ever consumed by
//    fulfillPaidOrder, which runs off markOrderPaid. An order cancelled before
//    it paid never took a slot, so releasing one would invent allocation.
//  - `quantity - refunded_qty`, so only the units still held are released. If a
//    refund already gave some units back, cancelling the remainder cannot
//    double-release them.
// Call it only on a genuine transition into CANCELLED (see updateOrderStatus).
export async function releasePreOrderAllocationForOrder(orderId: string): Promise<void> {
  const rows = await prisma.$queryRaw<{ product_id: string; qty: number }[]>`
    SELECT oi."product_id" AS product_id, SUM(oi."quantity" - oi."refunded_qty")::int AS qty
    FROM "shp_order_items" oi
    JOIN "shp_orders" o ON o."id" = oi."order_id"
    WHERE oi."order_id" = ${orderId}
      AND oi."is_pre_order" = true
      AND oi."product_id" IS NOT NULL
      AND o."paid_at" IS NOT NULL
    GROUP BY oi."product_id"
    HAVING SUM(oi."quantity" - oi."refunded_qty") > 0
  `
  for (const row of rows) {
    await decrementPreOrderCount(row.product_id, row.qty)
  }
}

// Idempotent - replayed webhook events must be no-ops (spec 7.1/7.2). Only
// transitions PENDING → PAID; a second call with the same event is a no-op
// because the WHERE clause no longer matches.
//
// "Already paid" means every state that follows a payment, not PAID alone: a
// refund now moves payment_status on to PARTIALLY_REFUNDED or REFUNDED (see
// lib/payment-taken.ts), and a guard on PAID alone would let a replayed success
// webhook for a refunded order mark it paid again and run fulfilment a second
// time - stock, coupon, downloads and the confirmation email all over again.
export async function markOrderPaid(id: string, paymentReference: string): Promise<boolean> {
  return recordPayment(id, paymentReference)
}

// The one place an order becomes paid, for markOrderPaid and
// confirmManualPayment alike. True only for the order's FIRST payment, which is
// what callers read as "run fulfilment now".
//
// An order paid once already - charged back, which leaves it FAILED and on hold
// (markOrderPaymentFailed), and then paid again, a bank payment that bounced and
// went through at the second attempt - used to pass the guard as if it had never
// been paid, and fulfilment ran a second time: stock taken twice, the coupon
// counted twice, the confirmation email sent again. paid_at is only ever set on
// a first payment, so it tells the two apart: the money goes back on the order,
// its status is left where the chargeback put it, and the owner gets a note.
async function recordPayment(id: string, paymentReference: string | null): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ first_payment: boolean }[]>`
    UPDATE "shp_orders" AS o SET
      "payment_status" = 'PAID',
      "paid_at" = COALESCE(o."paid_at", CURRENT_TIMESTAMP),
      "payment_reference" = COALESCE(${paymentReference}::text, o."payment_reference"),
      "status" = CASE WHEN o."paid_at" IS NULL THEN 'PROCESSING' ELSE o."status" END,
      "updated_at" = CURRENT_TIMESTAMP
    FROM (SELECT "id", "paid_at" AS "was_paid_at" FROM "shp_orders" WHERE "id" = ${id}) AS prior
    WHERE o."id" = prior."id" AND o."payment_status" NOT IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED')
    RETURNING prior."was_paid_at" IS NULL AS "first_payment"
  `
  const row = rows[0]
  if (!row) return false
  if (!row.first_payment) {
    await prisma.$executeRaw`
      INSERT INTO "shp_order_notes" ("order_id", "content", "is_internal", "created_by")
      VALUES (
        ${id},
        ${'Payment arrived again after it had been reversed. It is recorded as paid, but the order stays as it was and nothing has been taken from stock or sent to the customer a second time - check it over and move it on by hand.'},
        true,
        ${null}
      )
    `
  }
  return row.first_payment
}

// Two distinct events land here:
//  - reason 'FAILED' (the default, and what the Stripe/PayPal failure webhooks
//    and the confirm route pass): a payment attempt that never cleared. PAID is
//    excluded, so a stray late failure can never quietly undo an order that has
//    already been paid. AWAITING_CONFIRMATION has to be included alongside
//    PENDING, and used not to be: an authorised-but-unsettled payment (open
//    banking) is parked there by the return route, so guarding on PENDING alone
//    meant the failure webhook that followed matched no rows at all and the
//    order sat in the owner's awaiting-confirmation queue for good, reading as
//    money still on its way.
//  - reason 'CHARGEBACK' (the GoCardless settle handler passes this when a
//    settled payment is later charged back or fails at the bank): the money has
//    been clawed back AFTER the order was marked PAID, and the goods may already
//    have shipped. That must be loud, not a silent no-op - flip the order to a
//    visible reversed state and leave the owner a note. A part-refunded order
//    counts as paid here: the rest of its money is just as clawed back.
export async function markOrderPaymentFailed(id: string, reason: 'FAILED' | 'CHARGEBACK' = 'FAILED'): Promise<void> {
  if (reason === 'CHARGEBACK') {
    const reversed = await prisma.$executeRaw`
      UPDATE "shp_orders" SET "payment_status" = 'FAILED', "status" = 'ON_HOLD', "updated_at" = CURRENT_TIMESTAMP
      WHERE "id" = ${id} AND "payment_status" IN ('PAID', 'PARTIALLY_REFUNDED')
    `
    // Only when a PAID order actually flipped (guards against a replayed webhook
    // re-noting an order that has already been reversed).
    if (reversed > 0) {
      await prisma.$executeRaw`
        INSERT INTO "shp_order_notes" ("order_id", "content", "is_internal", "created_by")
        VALUES (
          ${id},
          ${'Payment was reversed after this order was marked paid (chargeback or a late bank failure). The order has been placed on hold - check whether anything shipped against funds that have now been clawed back.'},
          true,
          ${null}
        )
      `
    }
    return
  }

  await prisma.$executeRaw`
    UPDATE "shp_orders" SET "payment_status" = 'FAILED', "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${id} AND "payment_status" IN ('PENDING', 'AWAITING_CONFIRMATION')
  `
}

// Never over a payment that has already landed. Its callers check for PAID
// before calling, and a refunded order is just as paid - a late "still
// settling" event for one used to park it back at awaiting payment.
export async function markOrderAwaitingConfirmation(id: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_orders" SET "payment_status" = 'AWAITING_CONFIRMATION', "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${id} AND "payment_status" NOT IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED')
  `
}

// Idempotent like markOrderPaid, and guarded the same way: a second confirm, or
// one on an order since refunded, is a no-op and returns false, so callers only
// run the exactly-once fulfilment side-effects when this returns true.
export async function confirmManualPayment(id: string): Promise<boolean> {
  return recordPayment(id, null)
}

// Point an unpaid order at the method that is actually going to pay for it.
//
// Every settlement, webhook and refund path resolves its provider from
// `payment_method`, so an order the customer has chosen to settle by card must
// say card by the time the money moves - a card payment later refunded down the
// bank-transfer path is a refund nobody actually sends.
//
// The method it was placed with is kept in `original_payment_method`, and kept
// only the first time: COALESCE makes this the ORIGINAL rather than the
// previous, so a customer who tries a card, gives up, tries instant bank pay and
// gives up again still has their bank details on their order page at the end of
// it. A no-op when the method is already the one asked for, which is what a
// second attempt on the same method is.
export async function adoptOrderPaymentMethod(id: string, method: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_orders"
       SET "original_payment_method" = COALESCE("original_payment_method", "payment_method"),
           "payment_method" = ${method},
           "updated_at" = CURRENT_TIMESTAMP
     WHERE "id" = ${id} AND "payment_method" <> ${method}
  `
}

// Put an unpaid order back on the method it was placed with, and forget that it
// ever moved.
//
// The owner ticking "payment received" on a bank transfer is saying the money
// came by bank transfer - which settles the question left open by a customer who
// started a card payment from their own order page and never finished it. The
// order has to say so before it is marked paid, or its refund would be sent
// looking for a card payment that does not exist.
//
// Only while the money is still owed. Once an order is PAID the method on it is
// the one that paid, and nothing here may quietly rewrite that - nor once it has
// been refunded, when it is the method the refund went back through.
export async function restoreOriginalPaymentMethod(id: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_orders"
       SET "payment_method" = "original_payment_method",
           "original_payment_method" = NULL,
           "updated_at" = CURRENT_TIMESTAMP
     WHERE "id" = ${id} AND "original_payment_method" IS NOT NULL
       AND "payment_status" NOT IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED')
  `
}

// A refund the payment provider told us about by webhook - one made in the
// Stripe or PayPal dashboard, or the provider's echo of one made here.
//
// Both columns move, as they do when a refund is recorded here (settleRefund in
// lib/db/refunds.ts): the lifecycle used to move alone, so an order refunded
// from the dashboard read "Refunded" beside a payment that still said "Paid".
// Only an order that was paid is touched, and nothing is moved backwards: the
// provider's own echo of a refund recorded here reports on the money, and on
// an order whose goods were all refunded but whose delivery charge was kept it
// says "partial" - which must not undo the REFUNDED the refund itself set.
//
// The provider does not say which lines the money was for, so this records no
// refund lines, credit note or stock movement - those need the Refund button.
export async function recordProviderRefund(id: string, state: 'REFUNDED' | 'PARTIALLY_REFUNDED'): Promise<void> {
  if (state === 'REFUNDED') {
    await prisma.$executeRaw`
      UPDATE "shp_orders" SET "status" = 'REFUNDED', "payment_status" = 'REFUNDED', "updated_at" = CURRENT_TIMESTAMP
      WHERE "id" = ${id} AND "payment_status" IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED')
        AND ("status" <> 'REFUNDED' OR "payment_status" <> 'REFUNDED')
    `
    return
  }
  await prisma.$executeRaw`
    UPDATE "shp_orders" SET
      "status" = CASE WHEN "status" IN ('REFUNDED', 'COMPLETED') THEN "status" ELSE 'PARTIALLY_REFUNDED' END,
      "payment_status" = 'PARTIALLY_REFUNDED',
      "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${id} AND "payment_status" IN ('PAID', 'PARTIALLY_REFUNDED')
  `
}

// Something about a paid order a person has to look at before it goes out:
// stock that was not there, a pre-order past its limit, a payment that does not
// match the order, a coupon used past its limit. Written as an internal note,
// where the owner reads the order's history - and, where the order cannot
// simply be sent, the order is put ON_HOLD as well, which shows on the orders
// list and pauses it on the customer's own page. The chargeback path in
// markOrderPaymentFailed does the same for the same reason.
//
// The hold only lands on an order that has not moved on: one somebody has
// already dispatched, completed or cancelled keeps its status and gets the note.
export async function flagOrderForAttention(orderId: string, note: string, opts: { hold: boolean }): Promise<void> {
  if (opts.hold) {
    await prisma.$executeRaw`
      UPDATE "shp_orders" SET "status" = 'ON_HOLD', "updated_at" = CURRENT_TIMESTAMP
      WHERE "id" = ${orderId} AND "status" IN ('PENDING', 'PROCESSING', 'PREPARING')
    `
  }
  await prisma.$executeRaw`
    INSERT INTO "shp_order_notes" ("order_id", "content", "is_internal", "created_by")
    VALUES (${orderId}, ${note}, true, ${null})
  `
}

export async function setOrderPaymentReference(id: string, reference: string): Promise<void> {
  await prisma.$executeRaw`UPDATE "shp_orders" SET "payment_reference" = ${reference}, "updated_at" = CURRENT_TIMESTAMP WHERE "id" = ${id}`
}

// The customer's own reference, set or cleared from the order screen. Blank
// stores NULL rather than an empty string, so "not given" reads the same whether
// the box was never filled in or emptied afterwards.
//
// Editing this does NOT rewrite any invoice already issued: the document took
// its own copy on the day it was raised (buildCustomer in lib/invoices.ts), and
// a document in somebody's hands is a record, not a view. Correcting a reference
// after invoicing means raising a credit note and invoicing again, which is the
// same answer as correcting anything else on an invoice.
/**
 * Who the order is invoiced to: the organisation, and the address the paperwork
 * goes to.
 *
 * Both in one statement because they are one answer to one question. A customer
 * correcting their invoice details on the phone changes the company and the
 * address in the same breath, and two writes would leave a window where the
 * order said one firm at the other firm's address - which is precisely the
 * moment a status change would pick it up and invoice it.
 *
 * A null address means "bill to the delivery address", which is what an order
 * placed on a shop that never asks for a billing one already carries. A blank
 * organisation clears it, so a private buyer who typed a company in by mistake
 * can take it out again.
 *
 * Nothing here touches the delivery address. Where a parcel goes is a matter
 * for the shop, not for the buyer's finance department, and a route that moved
 * both would let somebody redirect goods that have already been picked.
 */
export async function setOrderBillingIdentity(
  id: string,
  input: { organisation: string; billingAddress: ShpAddress | null },
): Promise<boolean> {
  const result = await prisma.$executeRaw`
    UPDATE "shp_orders"
    SET "customer_organisation" = ${input.organisation.trim() || null},
        "billing_address" = ${input.billingAddress ? JSON.stringify(withStoredPhone(input.billingAddress)) : null}::jsonb,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${id}
  `
  return result > 0
}

export async function setOrderCustomerReference(id: string, reference: string): Promise<boolean> {
  const result = await prisma.$executeRaw`
    UPDATE "shp_orders" SET "customer_reference" = ${reference.trim() || null}, "updated_at" = CURRENT_TIMESTAMP WHERE "id" = ${id}
  `
  return result > 0
}

/** Staff correcting where the goods go. Replaces the delivery address whole. */
export async function setOrderShippingAddress(id: string, address: ShpAddress): Promise<boolean> {
  const result = await prisma.$executeRaw`
    UPDATE "shp_orders"
    SET "shipping_address" = ${JSON.stringify(withStoredPhone(address))}::jsonb, "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${id}
  `
  return result > 0
}

/** Staff adding, correcting or clearing what the customer asked the driver to
 *  know. Blank clears it, same as the checkout box leaving it empty. */
export async function setOrderDeliveryInstructions(id: string, instructions: string | null): Promise<boolean> {
  const value = instructions?.trim() || null
  const result = await prisma.$executeRaw`
    UPDATE "shp_orders" SET "delivery_instructions" = ${value}, "updated_at" = CURRENT_TIMESTAMP WHERE "id" = ${id}
  `
  return result > 0
}

/** Staff switching the review request in the completion email on or off. */
export async function setOrderAskForReview(id: string, askForReview: boolean): Promise<boolean> {
  const result = await prisma.$executeRaw`
    UPDATE "shp_orders" SET "ask_for_review" = ${askForReview}, "updated_at" = CURRENT_TIMESTAMP WHERE "id" = ${id}
  `
  return result > 0
}

// Prunes stale PENDING orders that never paid (Q8 cron scope).
export async function pruneAbandonedPendingOrders(olderThanHours: number): Promise<number> {
  return prisma.$executeRaw`
    DELETE FROM "shp_orders" WHERE "status" = 'PENDING' AND "payment_status" = 'PENDING'
      AND "created_at" < NOW() - (${olderThanHours} || ' hours')::interval
  `
}

// How much of an order has left the building, and how much is still owed, said
// in SQL so a list of orders can be filtered and counted on it without loading
// every line into JavaScript first.
//
// Both correlate on o."id", so they only ever appear inside a query that has
// "shp_orders" aliased as `o`. Units already dispatched are summed from
// shp_shipment_items through a subquery keyed by order item BEFORE anything is
// joined to the order lines - joining the parcel lines straight onto the order
// lines fans a line out once per parcel and counts it twice, which is the exact
// trap that once caused real overselling (see lib/db/shipments.ts).
const DISPATCHED_UNITS_SQL = Prisma.sql`
  COALESCE((
    SELECT SUM(si."quantity")::int
    FROM "shp_shipment_items" si
    JOIN "shp_order_items" oi_d ON oi_d."id" = si."order_item_id"
    WHERE oi_d."order_id" = o."id"
  ), 0)
`
const OUTSTANDING_UNITS_SQL = Prisma.sql`
  COALESCE((
    SELECT SUM(GREATEST(oi_o."quantity" - oi_o."refunded_qty" - COALESCE(sent."qty", 0), 0))::int
    FROM "shp_order_items" oi_o
    LEFT JOIN (
      SELECT si2."order_item_id" AS order_item_id, SUM(si2."quantity")::int AS qty
      FROM "shp_shipment_items" si2 GROUP BY si2."order_item_id"
    ) sent ON sent."order_item_id" = oi_o."id"
    WHERE oi_o."order_id" = o."id"
  ), 0)
`

// Dispatch progress as something an owner can filter a list by. Deliberately
// the same three readings the order screen shows as a badge, so "Partly
// dispatched" in the list and "Partly dispatched" on the order can never mean
// two different things. Not a stored status - see ShpOrderDispatchSummary.
//
// A COMPLETED order counts as all dispatched whatever its parcels say. Marking
// an order complete is the owner saying the goods have gone, and plenty go
// without a parcel ever being recorded: collected, delivered by hand, sent by
// the supplier, or simply finished off without opening the dispatch screen.
// Counting parcels alone left those orders on the "to dispatch" tile for ever,
// beside a status that said Complete. Same rule as completedCountsAsSent in
// lib/order-display.ts, which the badges use, and as the customer's progress
// rail (lib/order-progress.ts). An order with nothing to send at all (fully
// refunded, say) still matches none of the three.
export type OrderFulfilment = 'UNDISPATCHED' | 'PARTIAL' | 'DISPATCHED'

const FULFILMENT_CONDITION: Record<OrderFulfilment, Prisma.Sql> = {
  UNDISPATCHED: Prisma.sql`o."status" <> 'COMPLETED' AND ${DISPATCHED_UNITS_SQL} = 0 AND ${OUTSTANDING_UNITS_SQL} > 0`,
  PARTIAL: Prisma.sql`o."status" <> 'COMPLETED' AND ${DISPATCHED_UNITS_SQL} > 0 AND ${OUTSTANDING_UNITS_SQL} > 0`,
  DISPATCHED: Prisma.sql`((${DISPATCHED_UNITS_SQL} > 0 AND ${OUTSTANDING_UNITS_SQL} = 0) OR (o."status" = 'COMPLETED' AND ${OUTSTANDING_UNITS_SQL} > 0))`,
}

export type OrderSort = 'newest' | 'oldest' | 'total-desc' | 'total-asc' | 'customer-asc' | 'status'

// The company an order was placed on behalf of, read exactly the way the screen
// reads it (orderCompanyName in lib/order-display.ts): billing first because
// that is the party being invoiced, then delivery, and a blank field counts as
// not given rather than as a company called "". Kept as one fragment so the
// search, the sort and the list can never disagree about who the customer is.
//
// The order's own column comes first: that is where a new order keeps it, since
// the organisation is who the customer is rather than where the parcel goes. The
// two address fallbacks are for orders placed while it lived in the delivery
// address, and for modules that still write one there (a converted quote, say).
// The SQL twin of orderCompanyName in lib/order-display.ts, including its last
// clause: the delivery address only answers for an order that carries no
// billing address of its own. The two must agree, or the orders list and the
// invoice disagree about whose order it is.
const ORDER_COMPANY_SQL = Prisma.sql`COALESCE(NULLIF(btrim(o."customer_organisation"), ''), NULLIF(btrim(o."billing_address"->>'company'), ''), CASE WHEN o."billing_address" IS NULL THEN NULLIF(btrim(o."shipping_address"->>'company'), '') END)`

// Every order ends on the id, so two rows that tie on everything else still come
// back in the same order every time. Without it, paging through a list - which
// the CSV export does, 200 at a time - could see a tied row on two pages and
// another on none, and the missing order simply was not in the file.
const SORT_CLAUSE: Record<OrderSort, Prisma.Sql> = {
  newest: Prisma.sql`ORDER BY o."created_at" DESC, o."id" DESC`,
  oldest: Prisma.sql`ORDER BY o."created_at" ASC, o."id" ASC`,
  'total-desc': Prisma.sql`ORDER BY o."total" DESC, o."created_at" DESC, o."id" DESC`,
  'total-asc': Prisma.sql`ORDER BY o."total" ASC, o."created_at" DESC, o."id" DESC`,
  'customer-asc': Prisma.sql`ORDER BY lower(COALESCE(${ORDER_COMPANY_SQL}, o."customer_name")) ASC, o."created_at" DESC, o."id" DESC`,
  status: Prisma.sql`ORDER BY o."status" ASC, o."created_at" DESC, o."id" DESC`,
}

export type ListOrdersFilter = {
  page?: number
  perPage?: number
  // 'UNCOMPLETE' is not a stored status: it is every order not yet finished with,
  // so not completed, cancelled or refunded.
  status?: ShpOrderStatus | 'UNCOMPLETE'
  // 'UNPAID' is the useful reading of "money still owed" - an order sitting on
  // PENDING and one parked on AWAITING_CONFIRMATION are the same job from the
  // owner's side, and having to check both separately is how one gets forgotten.
  paymentStatus?: ShpPaymentStatus | 'UNPAID'
  search?: string
  preOrder?: boolean
  fulfilment?: OrderFulfilment
  // Hides cancelled orders. The counters on the orders screen are all "what is
  // still to do", so every one of them is counted this way; the tiles link
  // through with it set, which is what keeps a tile's number and its list the
  // same length.
  openOnly?: boolean
  dateFrom?: Date
  dateTo?: Date
  sort?: OrderSort
}

const OPEN_ONLY_SQL = Prisma.sql`o."status" <> 'CANCELLED'`
const UNCOMPLETE_SQL = Prisma.sql`o."status" NOT IN ('COMPLETED', 'CANCELLED', 'REFUNDED')`
const UNPAID_SQL = Prisma.sql`o."payment_status" IN ('PENDING', 'AWAITING_CONFIRMATION')`

// "Dispatched" on the list means goods have gone out, not only that someone set
// the order to SHIPPED. An order with some of its units sent and the rest still
// to go keeps whatever status it had (PROCESSING, PREPARING, ON_HOLD...) because
// recording a parcel never moves the status on, so filtering on the stored
// status alone hid every part-dispatched order from the tab. It joins the list
// here, unless it is finished with: a completed, cancelled or refunded order
// belongs on its own tab whatever its parcels say.
const SHIPPED_STATUS_SQL = Prisma.sql`(o."status" = 'SHIPPED' OR (o."status" NOT IN ('COMPLETED', 'CANCELLED', 'REFUNDED') AND ${FULFILMENT_CONDITION.PARTIAL}))`

// The payment filters that a refund bears on, read as the money stands.
//
// payment_status now follows refunds (lib/payment-taken.ts), but an order
// refunded before it did still says PAID beside a refunded lifecycle, and there
// is no rewriting history in place. So each of these also recognises that older
// shape, rather than listing a fully refunded order under "Paid" and leaving
// "Refunded" empty.
//
// "Paid" is the money the shop is still holding: paid in full, or paid with
// part of it refunded since. A part-refunded order with goods still to send is
// exactly the order the "to send" tile exists for - it links through with this
// filter, and counts with it (see getOrdersOverview) - so it cannot drop out of
// "Paid" the moment one line is refunded.
const PAID_FILTER_SQL = Prisma.sql`(o."payment_status" IN ('PAID', 'PARTIALLY_REFUNDED') AND o."status" <> 'REFUNDED')`
const PAYMENT_FILTER_SQL: Partial<Record<ShpPaymentStatus, Prisma.Sql>> = {
  PAID: PAID_FILTER_SQL,
  PARTIALLY_REFUNDED: Prisma.sql`(o."payment_status" = 'PARTIALLY_REFUNDED' OR (o."payment_status" = 'PAID' AND o."status" = 'PARTIALLY_REFUNDED'))`,
  REFUNDED: Prisma.sql`(o."payment_status" = 'REFUNDED' OR (o."payment_status" = 'PAID' AND o."status" = 'REFUNDED'))`,
}

// The biggest page the orders screen offers. One page is one query plus one
// metrics read for the whole page, so 250 rows costs two reads, not 250.
export const ORDER_LIST_MAX_PER_PAGE = 250

export async function listOrders(filter: ListOrdersFilter): Promise<{ orders: ShpOrder[]; total: number }> {
  const page = Math.max(1, Math.floor(Number(filter.page)) || 1)
  const perPage = Math.min(ORDER_LIST_MAX_PER_PAGE, Math.max(1, Math.floor(Number(filter.perPage)) || 50))
  const offset = (page - 1) * perPage

  const conditions: Prisma.Sql[] = []
  if (filter.status === 'UNCOMPLETE') conditions.push(UNCOMPLETE_SQL)
  else if (filter.status === 'SHIPPED') conditions.push(SHIPPED_STATUS_SQL)
  else if (filter.status)conditions.push(Prisma.sql`o."status" = ${filter.status}`)
  if (filter.paymentStatus === 'UNPAID') conditions.push(UNPAID_SQL)
  else if (filter.paymentStatus) {
    conditions.push(PAYMENT_FILTER_SQL[filter.paymentStatus] ?? Prisma.sql`o."payment_status" = ${filter.paymentStatus}`)
  }
  if (filter.openOnly) conditions.push(OPEN_ONLY_SQL)
  // Company is searched as well as the person's name: on a trade shop the name
  // on the order is whoever in the office typed it, and "Acme" is what the
  // owner actually remembers the order by.
  // The customer's own reference is searched alongside the shop's order number
  // for the same reason the company is: when a trade customer rings up they
  // quote THEIR purchase order number, not ours, and being told "we file that
  // under a different number" is not an answer.
  if (filter.search) conditions.push(Prisma.sql`(o."order_number" ILIKE ${`%${filter.search}%`} OR o."customer_email" ILIKE ${`%${filter.search}%`} OR o."customer_name" ILIKE ${`%${filter.search}%`} OR o."customer_reference" ILIKE ${`%${filter.search}%`} OR ${ORDER_COMPANY_SQL} ILIKE ${`%${filter.search}%`})`)
  if (filter.dateFrom) conditions.push(Prisma.sql`o."created_at" >= ${filter.dateFrom}`)
  if (filter.dateTo) conditions.push(Prisma.sql`o."created_at" <= ${filter.dateTo}`)
  if (filter.preOrder) {
    conditions.push(Prisma.sql`o."id" IN (SELECT "order_id" FROM "shp_order_items" WHERE "is_pre_order" = true)`)
  }
  if (filter.fulfilment) conditions.push(Prisma.sql`(${FULFILMENT_CONDITION[filter.fulfilment]})`)

  const where = conditions.length ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}` : Prisma.empty
  // The pre-order view is sorted by what the shop is waiting on rather than by
  // when the order arrived, because that is the question it exists to answer -
  // unless the owner has picked a sort of their own.
  const orderBy = filter.sort
    ? SORT_CLAUSE[filter.sort]
    : filter.preOrder
      ? Prisma.sql`ORDER BY (SELECT MIN("pre_order_dispatch_date") FROM "shp_order_items" WHERE "order_id" = o."id") ASC NULLS LAST, o."created_at" DESC, o."id" DESC`
      : SORT_CLAUSE.newest

  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT o.* FROM "shp_orders" o ${where} ${orderBy} LIMIT ${perPage} OFFSET ${offset}
  `
  const countRows = await prisma.$queryRaw<{ count: bigint }[]>`SELECT COUNT(*)::bigint AS count FROM "shp_orders" o ${where}`
  return { orders: rows.map(mapOrder), total: Number(countRows[0]?.count ?? 0) }
}

// What a row on the orders list needs beyond the order itself: how big it is,
// how much of it has gone out, whether any of it is a pre-order, and when the
// next thing on it is due at the door. Fetched for a whole page of orders at
// once rather than per row - the lines, the parcels and the lines' promises side
// by side - so a page of 50 orders costs the same as a page of one.
export type OrderRowMetrics = {
  lineCount: number
  unitCount: number
  refundedUnits: number
  dispatchedUnits: number
  outstandingUnits: number
  hasPreOrder: boolean
  /** The soonest day, 'YYYY-MM-DD', anything on the order is due at the door:
   *  the day a line still to go out was promised (shop.order-line-due-date),
   *  or the courier's booked day for a parcel on its way. A delivered parcel is
   *  skipped, so this is always the next thing to happen rather than the last -
   *  the same choice railDelivery makes for the customer's own page. Null on an
   *  order that is finished with (completed, cancelled, refunded) and on one
   *  where nothing still to come has a day. See nextDueDate. */
  nextDeliveryDate: string | null
  /** nextDeliveryDate is a courier's booked day for a parcel, not a line's
   *  promise - "Delivery on" rather than "Delivery due" on the list. */
  nextDeliveryBooked: boolean
  /** That parcel's courier, where it has one. */
  nextDeliveryCarrier: string | null
  /** At least one parcel, and every one of them delivered. Counted from
   *  delivered_at, the record the auto-complete and the order screen both go
   *  by, rather than from the courier's stage words. */
  allDelivered: boolean
}

// Orders nothing is still due on, whatever their parcels say. A completed order
// with a parcel the courier never confirmed is done with all the same, and a
// date hanging off it would read as a van still owed.
//
// PARTIALLY_REFUNDED is left out on purpose. A part refund is routinely taken
// on an order whose other lines are still to go out - two chairs of five called
// off before dispatch - and those lines' due dates are exactly what the list is
// for. One with nothing left to send is dateless already: every line's
// outstanding count is nought and nextDueDate skips it.
const SETTLED_ORDER_STATUSES = ['COMPLETED', 'CANCELLED', 'REFUNDED']

export async function getOrderRowMetrics(
  orderIds: string[],
  // `dueDates: false` is for a caller that never shows nextDeliveryDate - the
  // CSV export, thousands of orders at a time. It skips the open-lines read and
  // every shop.order-line-due-date provider, which is most of the cost of a big
  // batch, and nextDeliveryDate comes back null. Everything else is unchanged.
  opts?: { dueDates?: boolean },
): Promise<Record<string, OrderRowMetrics>> {
  if (orderIds.length === 0) return {}
  const withDueDates = opts?.dueDates !== false
  const [rows, parcels, openLines, timezone] = await Promise.all([
    prisma.$queryRaw<Array<{
      order_id: string
      line_count: number
      unit_count: number
      refunded_units: number
      dispatched_units: number
      outstanding_units: number
      has_pre_order: boolean
    }>>`
      SELECT oi."order_id" AS order_id,
             COUNT(*)::int AS line_count,
             COALESCE(SUM(oi."quantity"), 0)::int AS unit_count,
             COALESCE(SUM(oi."refunded_qty"), 0)::int AS refunded_units,
             COALESCE(SUM(COALESCE(sent."qty", 0)), 0)::int AS dispatched_units,
             COALESCE(SUM(GREATEST(oi."quantity" - oi."refunded_qty" - COALESCE(sent."qty", 0), 0)), 0)::int AS outstanding_units,
             BOOL_OR(oi."is_pre_order") AS has_pre_order
      FROM "shp_order_items" oi
      LEFT JOIN (
        SELECT si."order_item_id" AS order_item_id, SUM(si."quantity")::int AS qty
        FROM "shp_shipment_items" si GROUP BY si."order_item_id"
      ) sent ON sent."order_item_id" = oi."id"
      WHERE oi."order_id" IN (${Prisma.join(orderIds)})
      GROUP BY oi."order_id"
    `,
    // One row per parcel, carrying which lines went in it: a parcel with no day
    // booked yet is still due whenever those lines were promised.
    prisma.$queryRaw<Array<{
      order_id: string
      delivery_date: string | null
      delivery_slot_start: string | null
      delivery_slot_end: string | null
      delivery_window_from: Date | null
      delivery_window_to: Date | null
      delivery_delay: string | null
      delivery_delayed_from: string | null
      carrier: string | null
      delivered: boolean
      item_ids: string[]
    }>>`
      SELECT s."order_id" AS order_id,
             s."delivery_date" AS delivery_date,
             s."delivery_slot_start" AS delivery_slot_start,
             s."delivery_slot_end" AS delivery_slot_end,
             s."delivery_window_from" AS delivery_window_from,
             s."delivery_window_to" AS delivery_window_to,
             s."delivery_delay" AS delivery_delay,
             s."delivery_delayed_from" AS delivery_delayed_from,
             s."carrier" AS carrier,
             (s."delivered_at" IS NOT NULL) AS delivered,
             COALESCE(ARRAY_AGG(si."order_item_id") FILTER (WHERE si."order_item_id" IS NOT NULL), ARRAY[]::text[]) AS item_ids
      FROM "shp_shipments" s
      LEFT JOIN "shp_shipment_items" si ON si."shipment_id" = s."id"
      WHERE s."order_id" IN (${Prisma.join(orderIds)})
      GROUP BY s."id"
    `,
    // The lines of orders still in progress, with what each still has to send
    // and its snapshot, for the providers to read their promises back out of.
    // Settled orders are left out here, which is what keeps them dateless.
    withDueDates ? prisma.$queryRaw<Array<{
      item_id: string
      order_id: string
      outstanding: number
      line_meta: LineMeta | null
      paid: boolean
    }>>`
      SELECT oi."id" AS item_id,
             oi."order_id" AS order_id,
             GREATEST(oi."quantity" - oi."refunded_qty" - COALESCE(sent."qty", 0), 0)::int AS outstanding,
             oi."line_meta" AS line_meta,
             (o."paid_at" IS NOT NULL) AS paid
      FROM "shp_order_items" oi
      JOIN "shp_orders" o ON o."id" = oi."order_id"
      LEFT JOIN (
        SELECT si."order_item_id" AS order_item_id, SUM(si."quantity")::int AS qty
        FROM "shp_shipment_items" si GROUP BY si."order_item_id"
      ) sent ON sent."order_item_id" = oi."id"
      WHERE oi."order_id" IN (${Prisma.join(orderIds)})
        AND o."status" NOT IN (${Prisma.join(SETTLED_ORDER_STATUSES)})
    ` : Promise.resolve([]),
    getSiteTimezone(),
  ])

  const dueByItem = await resolveOrderLineDueDates(openLines.map((l) => ({
    itemId: l.item_id,
    orderId: l.order_id,
    lineMeta: l.line_meta ?? null,
    paid: l.paid,
  })))

  const parcelsByOrder = new Map<string, DueParcel[]>()
  for (const p of parcels) {
    const list = parcelsByOrder.get(p.order_id) ?? []
    // The day as the order screen shows it: the one typed in, or the one the
    // courier's own tracking booked (AIT, Fieldly) when nobody typed one.
    const booked = deliveryBookingForShipment({
      deliveryDate: p.delivery_date,
      deliverySlotStart: p.delivery_slot_start,
      deliverySlotEnd: p.delivery_slot_end,
      deliveryWindowFrom: p.delivery_window_from,
      deliveryWindowTo: p.delivery_window_to,
      deliveryDelay: p.delivery_delay === 'today' || p.delivery_delay === 'rebooking' ? p.delivery_delay : null,
      deliveryDelayedFrom: p.delivery_delayed_from,
    }, timezone)
    list.push({ deliveryDate: booked.date || null, delivered: p.delivered, itemIds: p.item_ids, carrier: p.carrier })
    parcelsByOrder.set(p.order_id, list)
  }
  const openLinesByOrder = new Map<string, Array<{ itemId: string; outstanding: number }>>()
  for (const l of openLines) {
    const list = openLinesByOrder.get(l.order_id) ?? []
    list.push({ itemId: l.item_id, outstanding: l.outstanding })
    openLinesByOrder.set(l.order_id, list)
  }

  const out: Record<string, OrderRowMetrics> = {}
  for (const r of rows) {
    const orderParcels = parcelsByOrder.get(r.order_id) ?? []
    const lines = openLinesByOrder.get(r.order_id)
    // No open lines means a settled order (see the third query), which is due
    // nothing whatever its parcels say.
    const next = lines ? nextDue(lines, orderParcels, dueByItem) : null
    out[r.order_id] = {
      lineCount: r.line_count,
      unitCount: r.unit_count,
      refundedUnits: r.refunded_units,
      dispatchedUnits: r.dispatched_units,
      outstandingUnits: r.outstanding_units,
      hasPreOrder: r.has_pre_order,
      nextDeliveryDate: next?.date ?? null,
      nextDeliveryBooked: next?.booked ?? false,
      nextDeliveryCarrier: next?.carrier ?? null,
      allDelivered: orderParcels.length > 0 && orderParcels.every((p) => p.delivered),
    }
  }
  return out
}

// The numbers worth putting at the top of the orders screen. Counted over the
// whole shop rather than the current filter on purpose: they are there to say
// what still needs doing, and a filter that hides the work would defeat the
// point of showing them.
//
// Each counter is defined as exactly the filter its tile links through to, so
// clicking "3 to send" always lands on three orders. Any counter that cannot be
// expressed as a filter belongs on a tile that does not link anywhere.
export type OrdersOverview = {
  awaitingPayment: number
  toPrepare: number
  toDispatch: number
  preOrdersOutstanding: number
  paidOrders30d: number
  revenue30d: string
}

export async function getOrdersOverview(): Promise<OrdersOverview> {
  const rows = await prisma.$queryRaw<Array<{
    awaiting_payment: number
    to_prepare: number
    to_dispatch: number
    pre_orders_outstanding: number
    paid_orders_30d: number
    revenue_30d: { toString(): string }
  }>>`
    SELECT
      COUNT(*) FILTER (WHERE ${UNPAID_SQL} AND ${OPEN_ONLY_SQL})::int AS awaiting_payment,
      -- Status PROCESSING and nothing else, which is the "Processing" tab of the
      -- list the tile opens.
      COUNT(*) FILTER (WHERE o."status" = 'PROCESSING')::int AS to_prepare,
      -- The "Paid" filter itself, so the tile and the list it opens agree.
      COUNT(*) FILTER (
        WHERE ${PAID_FILTER_SQL}
          AND ${OPEN_ONLY_SQL}
          AND ${FULFILMENT_CONDITION.UNDISPATCHED}
      )::int AS to_dispatch,
      COUNT(*) FILTER (
        WHERE ${OPEN_ONLY_SQL}
          AND EXISTS (
            SELECT 1 FROM "shp_order_items" oi_p
            WHERE oi_p."order_id" = o."id" AND oi_p."is_pre_order" = true
          )
      )::int AS pre_orders_outstanding,
      -- Money follows payment_status, counts follow kind (migration 052): a
      -- part sent out free is settled the moment it is raised, and without this
      -- every warranty job would read as another sale on the dashboard. Every
      -- paid state counts, refunded ones included, exactly as it did while a
      -- refund left payment_status at PAID (lib/payment-taken.ts).
      COUNT(*) FILTER (
        WHERE o."payment_status" IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED') AND o."paid_at" >= NOW() - INTERVAL '30 days'
          AND o."kind" = 'SALE'
      )::int AS paid_orders_30d,
      COALESCE(SUM(o."total") FILTER (
        WHERE o."payment_status" IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED') AND o."paid_at" >= NOW() - INTERVAL '30 days'
      ), 0) AS revenue_30d
    FROM "shp_orders" o
  `
  const r = rows[0]
  return {
    awaitingPayment: r?.awaiting_payment ?? 0,
    toPrepare: r?.to_prepare ?? 0,
    toDispatch: r?.to_dispatch ?? 0,
    preOrdersOutstanding: r?.pre_orders_outstanding ?? 0,
    paidOrders30d: r?.paid_orders_30d ?? 0,
    revenue30d: r?.revenue_30d ? r.revenue_30d.toString() : '0',
  }
}

// How this customer has behaved before, for the panel on a single order. Prior
// orders are the ones that are not this one, so an order always reads as "their
// third" rather than counting itself.
export type CustomerSummary = { orderCount: number; paidOrderCount: number; totalSpent: string; firstOrderAt: Date | null }

export async function getCustomerSummary(email: string): Promise<CustomerSummary> {
  const rows = await prisma.$queryRaw<Array<{ order_count: number; paid_order_count: number; total_spent: { toString(): string }; first_order_at: Date | null }>>`
    -- Every paid state, refunded ones included, as while a refund left
    -- payment_status at PAID (lib/payment-taken.ts).
    SELECT COUNT(*) FILTER (WHERE "kind" = 'SALE')::int AS order_count,
           COUNT(*) FILTER (WHERE "payment_status" IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED') AND "kind" = 'SALE')::int AS paid_order_count,
           -- Not filtered on kind, and deliberately: a replacement the customer
           -- was charged for is money they have spent with this shop. A free
           -- one adds nothing to a sum, so it needs no exception here.
           COALESCE(SUM("total") FILTER (WHERE "payment_status" IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED')), 0) AS total_spent,
           MIN("created_at") FILTER (WHERE "kind" = 'SALE') AS first_order_at
    FROM "shp_orders" WHERE lower("customer_email") = lower(${email})
  `
  const r = rows[0]
  return {
    orderCount: r?.order_count ?? 0,
    paidOrderCount: r?.paid_order_count ?? 0,
    totalSpent: r?.total_spent ? r.total_spent.toString() : '0',
    firstOrderAt: r?.first_order_at ?? null,
  }
}

export async function listOrdersByEmail(email: string): Promise<ShpOrder[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT * FROM "shp_orders" WHERE lower("customer_email") = lower(${email}) ORDER BY "created_at" DESC
  `
  return rows.map(mapOrder)
}

export async function listOrdersByMemberId(memberId: string): Promise<ShpOrder[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT * FROM "shp_orders" WHERE "member_id" = ${memberId} ORDER BY "created_at" DESC
  `
  return rows.map(mapOrder)
}

// Hands a member the guest orders they placed at the same email address.
//
// Without this the post-purchase "create an account" prompt is a promise the
// shop cannot keep: the order's member_id is fixed at checkout from whatever
// cookie was present, so a shopper who registers ten seconds after paying gets
// an account whose order history is empty - the one thing they made it for.
//
// The email match is only safe once the member has PROVED they own the address,
// which is why callers pass `emailVerified` rather than this reading the flag
// itself: an unverified sign-up at someone else's address would otherwise be
// handed that person's order history, addresses and all. On a shop with email
// verification switched off nothing is ever claimed, which is the right way
// round - a missing order history is a nuisance, the alternative is a leak.
//
// Idempotent: the member_id IS NULL guard means an order already claimed by
// anyone (including this member) is never touched, so this can run on every
// visit to the order list without a second thought.
export async function claimGuestOrdersForMember(memberId: string, email: string): Promise<number> {
  const result = await prisma.$executeRaw`
    UPDATE "shp_orders"
    SET "member_id" = ${memberId}, "updated_at" = CURRENT_TIMESTAMP
    WHERE "member_id" IS NULL AND lower("customer_email") = lower(${email})
  `

  return result
}

// Every paid state counts, refunded ones included - a refunded order was still
// placed and paid for, and it counted as one while a refund left
// payment_status at PAID (lib/payment-taken.ts).
export async function countPriorOrdersByEmail(email: string, excludeOrderId?: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*)::bigint AS count FROM "shp_orders"
    WHERE lower("customer_email") = lower(${email}) AND "payment_status" IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED')
      AND "id" != ${excludeOrderId ?? ''}
  `
  return Number(rows[0]?.count ?? 0)
}

// Counts prior PAID orders by this email that actually used the given coupon -
// the correct basis for a coupon's per-customer limit (countPriorOrdersByEmail
// counts every order regardless of coupon, which both over- and under-counts).
// Keyed on the resolved coupon_id, never the raw coupon_code: a code is only
// stored on an order when it genuinely resolved to a coupon, and the id is
// immune to a coupon later being renamed. A use that was refunded afterwards is
// still a use, as it was while a refund left payment_status at PAID - the same
// rule the paid-order check in lib/order-fulfillment.ts counts by.
export async function countPriorCouponOrdersByEmail(email: string, couponId: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*)::bigint AS count FROM "shp_orders"
    WHERE lower("customer_email") = lower(${email}) AND "payment_status" IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED')
      AND "coupon_id" = ${couponId}
  `
  return Number(rows[0]?.count ?? 0)
}

export async function incrementRefundedQty(orderItemId: string, qty: number): Promise<void> {
  await prisma.$executeRaw`UPDATE "shp_order_items" SET "refunded_qty" = "refunded_qty" + ${qty} WHERE "id" = ${orderItemId}`
}

export async function getOrderIdsForItems(orderItemIds: string[]): Promise<string[]> {
  if (orderItemIds.length === 0) return []
  const rows = await prisma.$queryRaw<{ order_id: string }[]>`
    SELECT DISTINCT "order_id" FROM "shp_order_items" WHERE "id" IN (${Prisma.join(orderItemIds)})
  `
  return rows.map((r) => r.order_id)
}

// ---------------------------------------------------------------------------
// Notes and email log
// ---------------------------------------------------------------------------

// What a failed send needs to be replayed exactly as it was written the first
// time, rather than rebuilt from the order's state as it stands now - see
// migration 067. `trigger` is a ShpEmailTemplateTrigger widened to string so
// this type has no dependency the other way back into lib/email.ts.
export type SerialisedEmailAttachment = { filename: string; contentType: string; contentBase64: string }
export type FailedOrderEmail = {
  trigger: string
  to: string
  subject: string
  html: string
  text: string
  attachments?: SerialisedEmailAttachment[]
  /** The parcel the email is about, where it is about one (migration 076): a
   *  parcel whose email has not gone does not show its customer as told. */
  shipmentId?: string
  /** The delivery window the email carries, as toldWindowKey writes it -
   *  recorded on the parcel once it actually goes (migration 072). */
  toldWindow?: string
  /** What the email service said the last time it was tried. */
  lastError?: string
}

export async function addOrderNote(orderId: string, content: string, isInternal: boolean, createdBy: string | null, failedEmail?: FailedOrderEmail): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO "shp_order_notes" ("order_id", "content", "is_internal", "created_by", "failed_email")
    VALUES (${orderId}, ${content}, ${isInternal}, ${createdBy}, ${failedEmail ? JSON.stringify(failedEmail) : null}::jsonb)
  `
}

// Mapped to camelCase like every other read in this file. It used to hand back
// raw rows, so `isInternal` and `createdAt` were simply undefined on the admin
// screen while `content` happened to work - the kind of quiet mismatch that only
// shows up as a blank timestamp.
export type OrderNoteRow = {
  id: string
  orderId: string
  content: string
  isInternal: boolean
  createdBy: string | null
  createdAt: Date
  failedEmail: FailedOrderEmail | null
  /** A failed email's retry state (migration 076). All null, and tries 0, on
   *  every other note. */
  emailRetryUntil: Date | null
  emailNextTryAt: Date | null
  emailSettledAt: Date | null
  emailTries: number
}

export function mapOrderNote(r: Record<string, unknown>): OrderNoteRow {
  return {
    id: r.id as string,
    orderId: r.order_id as string,
    content: r.content as string,
    isInternal: r.is_internal as boolean,
    createdBy: (r.created_by as string | null) ?? null,
    createdAt: r.created_at as Date,
    // jsonb comes back already parsed; NULL on every note except a failed send.
    failedEmail: (r.failed_email as FailedOrderEmail | null) ?? null,
    emailRetryUntil: (r.email_retry_until as Date | null) ?? null,
    emailNextTryAt: (r.email_next_try_at as Date | null) ?? null,
    emailSettledAt: (r.email_settled_at as Date | null) ?? null,
    emailTries: Number(r.email_tries ?? 0),
  }
}

export async function listOrderNotes(orderId: string): Promise<OrderNoteRow[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`SELECT * FROM "shp_order_notes" WHERE "order_id" = ${orderId} ORDER BY "created_at" ASC`
  return rows.map(mapOrderNote)
}

// The one note behind a Resend click, scoped to the order it claims to be on -
// so a note id copied from one order's response can't be used to replay mail
// through a different one.
export async function getOrderNoteById(noteId: string, orderId: string): Promise<OrderNoteRow | null> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT * FROM "shp_order_notes" WHERE "id" = ${noteId} AND "order_id" = ${orderId} LIMIT 1
  `
  const row = rows[0]
  return row ? mapOrderNote(row) : null
}

export async function logOrderEmail(orderId: string, subject: string, to: string, trigger: string): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO "shp_order_emails" ("order_id", "subject", "to", "trigger") VALUES (${orderId}, ${subject}, ${to}, ${trigger})
  `
}

export type OrderEmailRow = { id: string; subject: string; to: string; trigger: string; sentAt: Date }

export async function listOrderEmails(orderId: string): Promise<OrderEmailRow[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`SELECT * FROM "shp_order_emails" WHERE "order_id" = ${orderId} ORDER BY "sent_at" ASC`
  return rows.map((r) => ({
    id: r.id as string,
    subject: r.subject as string,
    to: r.to as string,
    trigger: r.trigger as string,
    sentAt: r.sent_at as Date,
  }))
}

// ---------------------------------------------------------------------------
// Replacement parts (migration 052)
// ---------------------------------------------------------------------------

/** Every replacement raised against one order, oldest first - which is the
 *  order they were numbered in, so -R1 comes before -R2. */
export async function listReplacementOrdersForParent(parentOrderId: string): Promise<ShpOrder[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT * FROM "shp_orders" WHERE "parent_order_id" = ${parentOrderId} ORDER BY "created_at" ASC
  `
  return rows.map(mapOrder)
}

/** The same, for several orders at once - the account's order list, which would
 *  otherwise ask this question once per order on the page. */
export async function listReplacementOrdersForParents(parentOrderIds: string[]): Promise<ShpOrder[]> {
  if (parentOrderIds.length === 0) return []
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT * FROM "shp_orders"
    WHERE "parent_order_id" IN (${Prisma.join(parentOrderIds)})
    ORDER BY "created_at" ASC
  `
  return rows.map(mapOrder)
}

/**
 * The next free replacement number for an order: DW000182-R1, then -R2.
 *
 * Counted off the suffix already in use rather than off how many replacements
 * exist, so a deleted one does not hand its number to the next part and leave
 * two years of emails pointing at the wrong parcel.
 *
 * Racy by nature - two people pressing the button at once both read 1 - which
 * is why the caller inserts inside a transaction and lets the UNIQUE index on
 * order_number settle it. See lib/replacements.ts.
 */
export async function nextReplacementNumber(parentOrderNumber: string): Promise<string> {
  const prefix = `${parentOrderNumber}-R`
  // The order number prefix is an owner-typed setting, so it can hold a % or an
  // underscore, and an unescaped one would match far more than this order's own
  // replacements - handing -R2 to an order that already had three.
  const pattern = `${prefix.replace(/([\\%_])/g, '\\$1')}%`
  const rows = await prisma.$queryRaw<Array<{ suffix: string }>>`
    -- ::int is not decoration. Prisma sends a JS number as int8, Postgres has
    -- no substring(text, int8) overload, and the whole statement fails with
    -- "function pg_catalog.substring(text, bigint) does not exist" - which
    -- typechecks, lints and builds perfectly on the way to production.
    SELECT substring("order_number" FROM ${prefix.length + 1}::int) AS suffix
    FROM "shp_orders"
    WHERE "order_number" LIKE ${pattern} ESCAPE '\\'
  `
  const highest = rows.reduce((best, row) => {
    const n = Number.parseInt(row.suffix, 10)
    return Number.isFinite(n) && n > best ? n : best
  }, 0)
  return `${prefix}${highest + 1}`
}
