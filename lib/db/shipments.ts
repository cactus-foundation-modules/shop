import { trackingEventsSchema, type TrackingEvent } from '@/modules/shop/lib/tracking/reading'
import type { ConsignmentParcel } from '@/modules/shop/lib/consignment-parcels'
import { parseCarrierDetails, type CarrierDetails } from '@/modules/shop/lib/tracking/carrier-details'
import { parseConsignmentParcels } from '@/modules/shop/lib/consignment-parcels-schema'
import { prisma } from '@/lib/db/prisma'
import { Prisma } from '@prisma/client'
import { expandLinesToParts } from '@/modules/shop/lib/db/product-components'
import { outstandingUnits, unrefundedCancelledUnits } from '@/modules/shop/lib/order-requests'
import type {
  ShpDeliveryDelayReason,
  ShpOrderDispatchSummary,
  ShpOrderItemDispatch,
  ShpShipment,
  ShpShipmentItem,
  ShpShipmentWithItems,
} from '@/modules/shop/lib/types'

// ---------------------------------------------------------------------------
// STOCK: where shp_products.stock_count moves, and why each line only moves once.
//
//   1. Normal lines come off at PAYMENT (lib/order-fulfillment.ts ->
//      takeStockForPaidOrder in lib/db/order-stock.ts, which writes the stock
//      ledger), and undispatched units go back when a refund settles
//      (restockRefundedUnits, same file).
//   2. Pre-order lines come off per PARCEL, in createShipment below, and go back
//      if that parcel is deleted. Setting an order to SHIPPED by hand records an
//      implicit parcel for whatever is left, which lands back here rather than
//      being a second decrement (lib/order-status.ts).
//   3. A replacement part comes off when it is raised (settleReplacement in
//      lib/replacements.ts): it is born paid, so there is no payment for step 1
//      to hang off.
// Adding a normal-line decrement to dispatch would double-count against step 1
// and silently oversell - the failure only shows up as a customer buying stock
// that was never there.
// ---------------------------------------------------------------------------

function mapShipment(r: Record<string, unknown>): ShpShipment {
  return {
    id: r.id as string,
    orderId: r.order_id as string,
    shippedAt: r.shipped_at as Date,
    trackingNumber: (r.tracking_number as string | null) ?? null,
    trackingUrl: (r.tracking_url as string | null) ?? null,
    carrier: (r.carrier as string | null) ?? null,
    courierId: (r.courier_id as string | null) ?? null,
    deliveryDate: (r.delivery_date as string | null) ?? null,
    deliverySlotStart: (r.delivery_slot_start as string | null) ?? null,
    deliverySlotEnd: (r.delivery_slot_end as string | null) ?? null,
    slotNotifiedAt: (r.slot_notified_at as Date | null) ?? null,
    slotNotifiedWindow: (r.slot_notified_window as string | null) ?? null,
    // Migration 053. Defaulted here as well as in the DDL so a row read through
    // a query shape cached before the column existed answers "nobody has been
    // told" rather than undefined - which would read as truthy and silence the
    // message for good.
    trackingNotifiedAt: (r.tracking_notified_at as Date | null) ?? null,
    courierRearrangingAt: (r.courier_rearranging_at as Date | null) ?? null,
    // Migration 073.
    courierContactAt: (r.courier_contact_at as Date | null) ?? null,
    failedNotifiedAt: (r.failed_notified_at as Date | null) ?? null,
    // Migration 070. Anything but the two known words reads as no delay.
    deliveryDelay: r.delivery_delay === 'today' || r.delivery_delay === 'rebooking' ? r.delivery_delay : null,
    deliveryDelayedAt: (r.delivery_delayed_at as Date | null) ?? null,
    deliveryDelayedFrom: (r.delivery_delayed_from as string | null) ?? null,
    deliveryDelayNote: (r.delivery_delay_note as string | null) ?? null,
    // Migration 082. Anything but 'missed' reads as the shop's own delay.
    deliveryDelayReason: r.delivery_delay_reason === 'missed' ? 'missed' : null,
    // Migration 068. Absent reads as false: a parcel recorded before it was
    // never quiet.
    quietCustomerEmails: r.quiet_customer_emails === true,
    trackingStage: (r.tracking_stage as string | null) ?? null,
    trackingStageAt: (r.tracking_stage_at as Date | null) ?? null,
    trackingCheckedAt: (r.tracking_checked_at as Date | null) ?? null,
    deliveredAt: (r.delivered_at as Date | null) ?? null,
    // Migration 085.
    deliveredNotifiedAt: (r.delivered_notified_at as Date | null) ?? null,
    // Migration 088.
    deliveryReopenedAt: (r.delivery_reopened_at as Date | null) ?? null,
    trackingShortCode: (r.tracking_short_code as string | null) ?? null,
    // jsonb comes back as a parsed value, and one written by an older build
    // could be anything at all - so it is checked rather than cast. A row that
    // does not look like a history reads as no history, which is what the page
    // renders for every parcel that has never had one.
    trackingEvents: trackingEventsSchema.safeParse(r.tracking_events).data ?? [],
    // Migration 090. Checked on the way out like the history.
    carrierDetails: parseCarrierDetails(r.carrier_details),
    // Migration 074. Checked on the way out like the history above.
    consignmentNumber: (r.consignment_number as string | null) ?? null,
    consignmentParcels: parseConsignmentParcels(r.consignment_parcels),
    // Migration 078. Absent on a row read before it, which is nothing waiting.
    pendingParcelLinks: Array.isArray(r.pending_parcel_links)
      ? (r.pending_parcel_links as unknown[]).filter((c): c is string => typeof c === 'string')
      : [],
    // Migration 079.
    courierDay: (r.courier_day as string | null) ?? null,
    deliveryWindowFrom: (r.delivery_window_from as Date | null) ?? null,
    deliveryWindowTo: (r.delivery_window_to as Date | null) ?? null,
    stopNumber: (r.stop_number as number | null) ?? null,
    stopsCompleted: (r.stops_completed as number | null) ?? null,
    stopsTotal: (r.stops_total as number | null) ?? null,
    minutesToStop: (r.minutes_to_stop as number | null) ?? null,
    driverName: (r.driver_name as string | null) ?? null,
    carrierOutForDelivery: (r.carrier_out_for_delivery as boolean | null) ?? null,
    trackingClientId: (r.tracking_client_id as string | null) ?? null,
    trackingRouteId: (r.tracking_route_id as string | null) ?? null,
    crewLine: (r.crew_line as string | null) ?? null,
    dropsAway: (r.drops_away as number | null) ?? null,
    vehicleLat: (r.vehicle_lat as string | null) ?? null,
    vehicleLng: (r.vehicle_lng as string | null) ?? null,
    vehicleHeading: (r.vehicle_heading as number | null) ?? null,
    vehicleFixedAt: (r.vehicle_fixed_at as Date | null) ?? null,
    vehiclePolledAt: (r.vehicle_polled_at as Date | null) ?? null,
    destinationLat: (r.destination_lat as string | null) ?? null,
    destinationLng: (r.destination_lng as string | null) ?? null,
    signedBy: (r.signed_by as string | null) ?? null,
    signedAt: (r.signed_at as Date | null) ?? null,
    signatureUrl: (r.signature_url as string | null) ?? null,
    signatureKey: (r.signature_key as string | null) ?? null,
    deliveryPhotoUrl: (r.delivery_photo_url as string | null) ?? null,
    deliveryPhotoKey: (r.delivery_photo_key as string | null) ?? null,
    notes: (r.notes as string | null) ?? null,
    createdAt: r.created_at as Date,
    updatedAt: r.updated_at as Date,
  }
}

function mapShipmentItem(r: Record<string, unknown>): ShpShipmentItem {
  return {
    id: r.id as string,
    shipmentId: r.shipment_id as string,
    orderItemId: r.order_item_id as string,
    quantity: r.quantity as number,
  }
}

// Advisory-lock namespace. This is the SAME value lib/db/refunds.ts uses on
// purpose: refunds and dispatch both police the same units of the same order,
// so they have to be mutually exclusive on it. A refund that lands between a
// shipment's validation and its insert would otherwise refund units this code
// had just decided were still dispatchable, and the dispatched + refunded total
// would quietly exceed what the customer bought. Sharing the namespace means
// one of the two simply waits (or is turned away with a 409) instead.
// Exported so lib/db/order-requests.ts can take the same lock rather than
// keeping a fourth copy of the literal: approving a return refunds units, so it
// polices exactly the same quantities as dispatch and refunds do.
export const ORDER_LOCK_NAMESPACE = 0x53485250

const ORDER_BUSY_ERROR = 'Something else is updating this order right now. Give it a moment and try again.'

export type CreateShipmentInput = {
  orderId: string
  // When the parcel actually went out. Defaults to now.
  shippedAt?: Date | null
  trackingNumber?: string | null
  trackingUrl?: string | null
  /** The code out of a follow-my-parcel link. Stored as the code, never the
   *  whole address: the address is the courier's to restructure. */
  trackingShortCode?: string | null
  carrier?: string | null
  courierId?: string | null
  /** 'YYYY-MM-DD'. Validated by the caller, and again by the table's own CHECK. */
  deliveryDate?: string | null
  /** 'HH:MM'. Rarely known at dispatch - the courier usually confirms the
   *  window the evening before, which is what updateShipmentDelivery is for. */
  deliverySlotStart?: string | null
  deliverySlotEnd?: string | null
  notes?: string | null
  items: Array<{ orderItemId: string; quantity: number }>
  /** Refuse, under the lock, when a parcel on this order already carries this
   *  tracking. For a caller that is not a person looking at the order - two
   *  announcements of one parcel arriving together must make one parcel. */
  unlessTrackingOnOrder?: { trackingNumber: string | null; trackingShortCode: string | null; trackingUrl: string | null }
  /** No customer email that can follow from this parcel is sent (068). */
  quietCustomerEmails?: boolean
}

export type CreateShipmentResult =
  | { ok: false; status: number; error: string; code?: 'busy' | 'duplicate' }
  | { ok: true; shipment: ShpShipmentWithItems }

// Per-line dispatch position, read fresh inside a transaction. The dispatched
// total is aggregated in a subquery BEFORE it is joined to the order lines:
// joining shp_shipment_items straight onto shp_order_items fans the line out
// once per shipment, and any later arithmetic then counts the same line several
// times. That exact trap already caused a real overselling bug in
// decrementStockOnShip, so it is spelled out here rather than rediscovered.
const dispatchRowsQuery = (orderId: string) => Prisma.sql`
  SELECT oi."id" AS order_item_id,
         oi."product_name" AS product_name,
         oi."quantity" AS quantity,
         oi."refunded_qty" AS refunded_qty,
         oi."is_pre_order" AS is_pre_order,
         oi."product_id" AS product_id,
         COALESCE(agg."dispatched_qty", 0)::int AS dispatched_qty,
         COALESCE(cancelled."cancelled_qty", 0)::int AS cancelled_qty
  FROM "shp_order_items" oi
  LEFT JOIN (
    SELECT si."order_item_id" AS order_item_id, SUM(si."quantity")::int AS dispatched_qty
    FROM "shp_shipment_items" si
    JOIN "shp_shipments" s ON s."id" = si."shipment_id"
    WHERE s."order_id" = ${orderId}
    GROUP BY si."order_item_id"
  ) agg ON agg."order_item_id" = oi."id"
  -- Units an APPROVED cancellation has taken off the order. Aggregated in its
  -- own subquery before the join, exactly as the dispatch total above is and
  -- for the same reason: joining the line table straight on fans each order
  -- line out once per request and every sum afterwards counts it twice.
  --
  -- Approved only. A cancellation somebody has merely ASKED for must not stop
  -- the shop dispatching - the owner may yet say no - and a declined or
  -- withdrawn one never happened. A whole-order cancellation writes no item
  -- rows at all and contributes nothing here; it stops dispatch by putting the
  -- order into CANCELLED instead.
  LEFT JOIN (
    SELECT ri."order_item_id" AS order_item_id, SUM(ri."quantity")::int AS cancelled_qty
    FROM "shp_order_request_items" ri
    JOIN "shp_order_requests" req ON req."id" = ri."request_id"
    WHERE req."order_id" = ${orderId} AND req."type" = 'CANCEL' AND req."status" = 'APPROVED'
    GROUP BY ri."order_item_id"
  ) cancelled ON cancelled."order_item_id" = oi."id"
  WHERE oi."order_id" = ${orderId}
  ORDER BY oi."product_name" ASC
`

type DispatchRow = {
  order_item_id: string
  product_name: string
  quantity: number
  refunded_qty: number
  is_pre_order: boolean
  product_id: string | null
  dispatched_qty: number
  cancelled_qty: number
}

// Narrow enough that both the client and a transaction client satisfy it, so
// the same read serves createShipment's validation and the plain summary.
type RawClient = { $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T> }

async function readDispatchRows(client: RawClient, orderId: string): Promise<DispatchRow[]> {
  return client.$queryRaw<DispatchRow[]>(dispatchRowsQuery(orderId))
}

function toDispatchLine(r: DispatchRow): ShpOrderItemDispatch {
  return {
    orderItemId: r.order_item_id,
    productName: r.product_name,
    quantity: r.quantity,
    refundedQty: r.refunded_qty,
    dispatchedQty: r.dispatched_qty,
    cancelledQty: r.cancelled_qty,
    outstandingQty: outstandingUnits({
      quantity: r.quantity,
      refundedQty: r.refunded_qty,
      dispatchedQty: r.dispatched_qty,
      cancelledQty: r.cancelled_qty,
    }),
  }
}

// Pure, so the UI can reuse it against a summary it already has rather than
// asking the database the same question twice.
//
// Fully dispatched means every unit that could go out has gone out. An order
// with nothing dispatchable (empty, refunded down to nothing, or called off) is
// NOT "fully dispatched" - there was never a parcel to send.
export function isFullyDispatched(lines: ShpOrderItemDispatch[]): boolean {
  const dispatchable = lines.reduce(
    (sum, l) => sum + Math.max(l.quantity - l.refundedQty - unrefundedCancelledUnits(l.cancelledQty, l.refundedQty), 0),
    0,
  )
  if (dispatchable === 0) return false
  return lines.every((l) => l.outstandingQty === 0)
}

export function isPartiallyDispatched(lines: ShpOrderItemDispatch[]): boolean {
  const dispatched = lines.reduce((sum, l) => sum + l.dispatchedQty, 0)
  return dispatched > 0 && !isFullyDispatched(lines)
}

function toSummary(orderId: string, rows: DispatchRow[]): ShpOrderDispatchSummary {
  const lines = rows.map(toDispatchLine)
  return {
    orderId,
    lines,
    fullyDispatched: isFullyDispatched(lines),
    partiallyDispatched: isPartiallyDispatched(lines),
  }
}

// Records one dispatch of a subset of an order's lines, in a single
// transaction, under the order's advisory lock.
//
// Rejections come back as { ok: false, status, error } with a message fit to
// show a shop owner, matching how processRefund reports its failures - callers
// can hand `error` straight to the response body.
export async function createShipment(input: CreateShipmentInput): Promise<CreateShipmentResult> {
  const items = input.items.filter((i) => i.quantity > 0)
  if (items.length === 0) {
    return { ok: false, status: 400, error: 'Choose at least one item to mark as dispatched.' }
  }
  if (items.some((i) => !Number.isInteger(i.quantity))) {
    return { ok: false, status: 400, error: 'Dispatch quantities have to be whole numbers.' }
  }

  // Two lines for the same order item in one request would each validate
  // against the same starting figure and together sail past the cap, so fold
  // them together before anything is checked.
  const merged = new Map<string, number>()
  for (const item of items) merged.set(item.orderItemId, (merged.get(item.orderItemId) ?? 0) + item.quantity)

  return prisma.$transaction(async (tx): Promise<CreateShipmentResult> => {
    // Transaction-scoped, so Postgres releases it on commit or rollback and a
    // request that dies mid-flight cannot strand it.
    const locked = await tx.$queryRaw<[{ locked: boolean }]>`
      SELECT pg_try_advisory_xact_lock(${ORDER_LOCK_NAMESPACE}::int4, hashtext(${input.orderId})) AS locked
    `
    if (!locked[0]?.locked) return { ok: false, status: 409, error: ORDER_BUSY_ERROR, code: 'busy' }

    const orderRows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "shp_orders" WHERE "id" = ${input.orderId}
    `
    if (!orderRows[0]) return { ok: false, status: 404, error: 'Order not found' }

    if (input.unlessTrackingOnOrder) {
      const t = input.unlessTrackingOnOrder
      const number = (t.trackingNumber ?? '').replace(/[\s-]/g, '').toUpperCase() || null
      const already = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "shp_shipments"
        WHERE "order_id" = ${input.orderId}
          AND (
            (${number}::text IS NOT NULL AND upper(regexp_replace(COALESCE("tracking_number", ''), '[[:space:]-]', '', 'g')) = ${number}::text)
            OR (${t.trackingShortCode}::text IS NOT NULL AND "tracking_short_code" = ${t.trackingShortCode}::text)
            OR (${t.trackingUrl}::text IS NOT NULL AND "tracking_url" = ${t.trackingUrl}::text)
          )
        LIMIT 1
      `
      if (already[0]) return { ok: false, status: 409, error: 'That parcel is already on this order.', code: 'duplicate' }
    }

    // Read every line's position under the lock - not just the ones being
    // dispatched - so the same figures decide both the caps and the summary.
    const rows = await readDispatchRows(tx, input.orderId)
    const byId = new Map(rows.map((r) => [r.order_item_id, r]))

    for (const [orderItemId, quantity] of merged) {
      const row = byId.get(orderItemId)
      if (!row) return { ok: false, status: 404, error: 'Order item not found' }

      // Cannot dispatch units that were never bought, units that have since
      // been refunded, or units the shop has agreed to call off.
      //
      // That last one is not decoration. A customer who cancels two of five and
      // has it approved on a shop that settles refunds by hand would otherwise
      // have all five turn up: the approval moved no money, so nothing took the
      // units off the dispatch screen and the owner packed what was in front of
      // them.
      const calledOff = unrefundedCancelledUnits(row.cancelled_qty, row.refunded_qty)
      const dispatchable = Math.max(row.quantity - row.refunded_qty - calledOff, 0)
      if (row.dispatched_qty + quantity > dispatchable) {
        const remaining = Math.max(dispatchable - row.dispatched_qty, 0)
        if (remaining === 0) {
          return {
            ok: false,
            status: 400,
            error: calledOff > 0
              ? `There is nothing left to dispatch for ${row.product_name} - the rest has been cancelled.`
              : row.refunded_qty > 0
                ? `There is nothing left to dispatch for ${row.product_name} - the rest has been refunded.`
                : `${row.product_name} has already been dispatched in full.`,
          }
        }
        return {
          ok: false,
          status: 400,
          error: `Cannot dispatch ${quantity} of ${row.product_name}: only ${remaining} of the ${row.quantity} bought are still to go out.`,
        }
      }
    }

    const shippedAt = input.shippedAt ?? new Date()
    const created = await tx.$queryRaw<[Record<string, unknown>]>`
      INSERT INTO "shp_shipments" (
        "order_id", "shipped_at", "tracking_number", "tracking_url", "tracking_short_code",
        "carrier", "courier_id",
        "delivery_date", "delivery_slot_start", "delivery_slot_end", "notes", "quiet_customer_emails"
      )
      VALUES (
        ${input.orderId}, ${shippedAt}, ${input.trackingNumber ?? null}, ${input.trackingUrl ?? null},
        ${input.trackingShortCode ?? null},
        ${input.carrier ?? null}, ${input.courierId ?? null},
        ${input.deliveryDate ?? null}, ${input.deliverySlotStart ?? null}, ${input.deliverySlotEnd ?? null},
        ${input.notes ?? null}, ${input.quietCustomerEmails === true}
      )
      RETURNING *
    `
    const shipment = mapShipment(created[0])

    const shipmentItems: ShpShipmentItem[] = []
    for (const [orderItemId, quantity] of merged) {
      const itemRows = await tx.$queryRaw<[Record<string, unknown>]>`
        INSERT INTO "shp_shipment_items" ("shipment_id", "order_item_id", "quantity")
        VALUES (${shipment.id}, ${orderItemId}, ${quantity})
        RETURNING *
      `
      shipmentItems.push(mapShipmentItem(itemRows[0]))
    }

    // THE SINGLE-DECREMENT INVARIANT. Every unit sold reduces stock exactly once,
    // ever. Where that happens depends on the kind of line:
    //
    //   normal line    -> at payment, in lib/order-fulfillment.ts
    //   pre-order line -> here, when the units actually go out
    //
    // Pre-order stock used to come off when the whole order was flipped to
    // SHIPPED, which part-dispatch broke in both directions: dispatch 1 of 3 and
    // stock fell by 3, or never flip the order and stock never fell at all. It
    // now comes off per shipment, for the units in THAT shipment.
    //
    // So: do NOT add a decrement for normal lines here (they have already been
    // counted at payment - doing it again quietly loses stock), and do NOT
    // reinstate one on the SHIPPED transition (the status route now records an
    // implicit shipment for whatever is left, which lands back here).
    //
    // Inside the same transaction and the same advisory lock as the validation
    // above, so it cannot interleave with a concurrent refund or dispatch.
    // A pre-order kit comes off as its parts, like any kit (migration 075).
    const dispatching: Array<{ productId: string; quantity: number }> = []
    for (const [orderItemId, quantity] of merged) {
      const row = byId.get(orderItemId)
      if (!row?.is_pre_order || !row.product_id) continue
      dispatching.push({ productId: row.product_id, quantity })
    }
    for (const [productId, quantity] of await expandLinesToParts(dispatching, tx)) {
      await tx.$executeRaw`
        UPDATE "shp_products"
        SET "stock_count" = GREATEST(COALESCE("stock_count", 0) - ${quantity}, 0),
            "updated_at" = CURRENT_TIMESTAMP
        WHERE "id" = ${productId} AND "track_inventory" = true
      `
    }

    return { ok: true, shipment: { ...shipment, items: shipmentItems } }
  })
}

// Every shipment on an order, oldest first, each with its lines. Two queries
// rather than a join, so nothing has to be de-duplicated on the way out.
export async function getShipmentsForOrder(orderId: string): Promise<ShpShipmentWithItems[]> {
  const shipmentRows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT * FROM "shp_shipments" WHERE "order_id" = ${orderId} ORDER BY "shipped_at" ASC, "created_at" ASC
  `
  const shipments = shipmentRows.map(mapShipment)
  if (shipments.length === 0) return []

  const itemRows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT si.* FROM "shp_shipment_items" si
    JOIN "shp_shipments" s ON s."id" = si."shipment_id"
    WHERE s."order_id" = ${orderId}
  `
  const itemsByShipment = new Map<string, ShpShipmentItem[]>()
  for (const raw of itemRows) {
    const item = mapShipmentItem(raw)
    const list = itemsByShipment.get(item.shipmentId)
    if (list) list.push(item)
    else itemsByShipment.set(item.shipmentId, [item])
  }

  return shipments.map((s) => ({ ...s, items: itemsByShipment.get(s.id) ?? [] }))
}

// orderItemId -> units already dispatched. Only lines with a dispatch appear,
// so read it with `?? 0`. Handy when a caller has the order lines already and
// just wants the extra column.
export async function getDispatchedQtyByOrderItem(orderId: string): Promise<Record<string, number>> {
  const rows = await prisma.$queryRaw<{ order_item_id: string; dispatched_qty: number }[]>`
    SELECT si."order_item_id" AS order_item_id, SUM(si."quantity")::int AS dispatched_qty
    FROM "shp_shipment_items" si
    JOIN "shp_shipments" s ON s."id" = si."shipment_id"
    WHERE s."order_id" = ${orderId}
    GROUP BY si."order_item_id"
  `
  const out: Record<string, number> = {}
  for (const row of rows) out[row.order_item_id] = row.dispatched_qty
  return out
}

// The whole picture for an order: a row per line with bought / refunded /
// dispatched / outstanding, plus the derived fully- and partially-dispatched
// flags. This is what the order screen wants.
export async function getOrderDispatchSummary(orderId: string): Promise<ShpOrderDispatchSummary> {
  const rows = await readDispatchRows(prisma, orderId)
  return toSummary(orderId, rows)
}

// Derived, never stored: no ShpOrderStatus value is added for this.
export async function isOrderFullyDispatched(orderId: string): Promise<boolean> {
  const summary = await getOrderDispatchSummary(orderId)
  return summary.fullyDispatched
}

// Undo a dispatch recorded by mistake. The lines go with it (ON DELETE CASCADE)
// and the dispatched totals fall back out on their own, because they are summed
// from those lines rather than held in a counter. Returns false if the shipment
// does not exist or belongs to another order.
// Undoing a dispatch has to put the stock back, or "recorded it on the wrong
// order" becomes a way to quietly lose stock with no trace. Same rule as
// createShipment: only pre-order lines moved stock here, so only they get it
// back - handing stock back for a normal line would invent inventory that was
// counted at payment and never taken off here.
//
// Wrapped in a transaction taking the order's advisory lock so the read of what
// the shipment covered and the delete cannot race a concurrent dispatch.
export async function deleteShipment(shipmentId: string, orderId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    // $executeRaw, not $queryRaw: pg_advisory_xact_lock returns `void` and
    // Prisma cannot deserialise that type, so $queryRaw throws before the lock
    // is any use. See the longer note in lib/db/refunds.ts, where the same line
    // broke every refund the shop tried to settle.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ORDER_LOCK_NAMESPACE}::int4, hashtext(${orderId}))`

    const covered = await tx.$queryRaw<{ product_id: string | null; quantity: number; is_pre_order: boolean }[]>`
      SELECT oi."product_id" AS product_id, si."quantity" AS quantity, oi."is_pre_order" AS is_pre_order
      FROM "shp_shipment_items" si
      JOIN "shp_shipments" s ON s."id" = si."shipment_id"
      JOIN "shp_order_items" oi ON oi."id" = si."order_item_id"
      WHERE si."shipment_id" = ${shipmentId} AND s."order_id" = ${orderId}
    `

    const deleted = await tx.$executeRaw`
      DELETE FROM "shp_shipments" WHERE "id" = ${shipmentId} AND "order_id" = ${orderId}
    `
    if (deleted === 0) return false

    const returning = covered.flatMap((line) =>
      line.is_pre_order && line.product_id ? [{ productId: line.product_id, quantity: line.quantity }] : [],
    )
    for (const [productId, quantity] of await expandLinesToParts(returning, tx)) {
      await tx.$executeRaw`
        UPDATE "shp_products"
        SET "stock_count" = COALESCE("stock_count", 0) + ${quantity},
            "updated_at" = CURRENT_TIMESTAMP
        WHERE "id" = ${productId} AND "track_inventory" = true
      `
    }
    return true
  })
}

// The parcel details, corrected or filled in after the event.
//
// A courier books a delivery in two instalments: the DAY when the parcel is
// collected, and the four-hour WINDOW the evening before it arrives. Dispatch
// is recorded once, at the first of those, so the second has to be an edit -
// there is no second parcel to record, and recording one would tell the
// customer their order had been split.
//
// Only the details move. Which lines are in the parcel, and how many, are the
// quantities every cap in createShipment is written to police, and they stay
// where they are: to change those, delete the shipment and record it again.
// That is also why this needs no advisory lock - it cannot alter a total that a
// refund or a second dispatch is competing for.
//
// A field left out is left alone; a field set to null is cleared. Returns the
// updated parcel, or null if it does not exist or belongs to another order.
export type UpdateShipmentDetailsInput = {
  trackingNumber?: string | null
  trackingUrl?: string | null
  /** The code out of a follow-my-parcel link. Stored as the code, never the
   *  whole address: the address is the courier's to restructure. */
  trackingShortCode?: string | null
  carrier?: string | null
  courierId?: string | null
  deliveryDate?: string | null
  deliverySlotStart?: string | null
  deliverySlotEnd?: string | null
  notes?: string | null
  shippedAt?: Date | null
  /** The courier has said they will contact the customer about a failed
   *  delivery. True stamps it now, false clears it. */
  courierRearranging?: boolean
  /** The customer has to contact the courier to arrange this delivery
   *  (migration 073). True stamps it now, false clears it. */
  courierContact?: boolean
}

export async function updateShipmentDetails(
  shipmentId: string,
  orderId: string,
  patch: UpdateShipmentDetailsInput,
): Promise<ShpShipmentWithItems | null> {
  const assignments: Prisma.Sql[] = []
  const set = (column: string, value: unknown) => {
    assignments.push(Prisma.sql`${Prisma.raw(`"${column}"`)} = ${value}`)
  }

  if (patch.trackingNumber !== undefined) set('tracking_number', patch.trackingNumber)
  if (patch.trackingUrl !== undefined) set('tracking_url', patch.trackingUrl)
  if (patch.trackingShortCode !== undefined) set('tracking_short_code', patch.trackingShortCode)
  if (patch.carrier !== undefined) set('carrier', patch.carrier)
  if (patch.courierId !== undefined) set('courier_id', patch.courierId)
  if (patch.deliveryDate !== undefined) set('delivery_date', patch.deliveryDate)
  // A new day after the one a reported delay missed (070) is the answer to
  // it, so it closes the delay. The same day saved again, an earlier day, or
  // the day cleared, leave it open. The window email's stamp is the caller's
  // business (see newDayAfterDelay in lib/dispatch-follow-up.ts): only the
  // caller knows whether the customer was still waiting on this day.
  if (typeof patch.deliveryDate === 'string') {
    assignments.push(Prisma.sql`"delivery_delay" = CASE
      WHEN "delivery_delay" IS NOT NULL
        AND ${patch.deliveryDate}::text IS DISTINCT FROM "delivery_date"
        AND ("delivery_delayed_from" IS NULL OR ${patch.deliveryDate}::text > "delivery_delayed_from")
      THEN NULL
      ELSE "delivery_delay"
    END`)
  }
  if (patch.deliverySlotStart !== undefined) set('delivery_slot_start', patch.deliverySlotStart)
  if (patch.deliverySlotEnd !== undefined) set('delivery_slot_end', patch.deliverySlotEnd)
  if (patch.notes !== undefined) set('notes', patch.notes)
  if (patch.shippedAt !== undefined && patch.shippedAt) set('shipped_at', patch.shippedAt)
  // Stamped by the database's clock rather than this server's, like every
  // other moment on this row. Re-sending true keeps the first stamp.
  if (patch.courierRearranging === true) {
    assignments.push(Prisma.sql`"courier_rearranging_at" = COALESCE("courier_rearranging_at", CURRENT_TIMESTAMP)`)
  } else if (patch.courierRearranging === false) {
    // A literal NULL, not a bound one: a parameter with no type of its own can
    // arrive as text, and Postgres will not put text in a timestamp column.
    assignments.push(Prisma.sql`"courier_rearranging_at" = NULL`)
  }
  // Same two moves for "the customer must contact the courier" (073).
  if (patch.courierContact === true) {
    assignments.push(Prisma.sql`"courier_contact_at" = COALESCE("courier_contact_at", CURRENT_TIMESTAMP)`)
  } else if (patch.courierContact === false) {
    assignments.push(Prisma.sql`"courier_contact_at" = NULL`)
  }

  // Nothing to change still has to answer "does this parcel exist", because the
  // caller uses that answer to decide between a 404 and a success.
  if (assignments.length > 0) {
    assignments.push(Prisma.sql`"updated_at" = CURRENT_TIMESTAMP`)
    const changed = await prisma.$executeRaw`
      UPDATE "shp_shipments"
      SET ${Prisma.join(assignments, ', ')}
      WHERE "id" = ${shipmentId} AND "order_id" = ${orderId}
    `
    if (changed === 0) return null
  }

  const shipments = await getShipmentsForOrder(orderId)
  return shipments.find((s) => s.id === shipmentId) ?? null
}

/**
 * Record a delay the shop has been told about (migration 070).
 *
 *   today      running late, still trying today. The booking stands.
 *   rebooking  a new day to follow. The booking is cleared - it is the day
 *              that is not happening - and so is the window email's stamp, so
 *              the customer is told the new window when there is one.
 *   new-date   delayed to `newDate`. Any open delay closes. The window email's
 *              stamp is taken here when the new window comes with it, because
 *              the delay email carries the window and the customer must not
 *              get the same news twice; without a window it is cleared, so the
 *              window email follows once there is one.
 *
 * `missedDay` is the day that was booked when the delay was reported, kept for
 * lib/delivery-delay.ts. Returns false when the parcel is not on this order.
 */
export async function recordDeliveryDelay(shipmentId: string, orderId: string, input: {
  kind: 'today' | 'rebooking' | 'new-date'
  missedDay: string | null
  note: string | null
  /** Why (migration 082). Running late today is always the shop's own. */
  reason?: ShpDeliveryDelayReason
  newDate?: string | null
  slotStart?: string | null
  slotEnd?: string | null
  /** The delay email is going, and will carry the window. */
  told?: boolean
}): Promise<boolean> {
  const delay = input.kind === 'new-date' ? null : input.kind
  const reason = input.kind !== 'today' && input.reason === 'missed' ? 'missed' : 'ours'
  const booking = input.kind === 'today'
    ? Prisma.empty
    : input.kind === 'rebooking'
      ? Prisma.sql`,
        "delivery_date" = NULL,
        "delivery_slot_start" = NULL,
        "delivery_slot_end" = NULL,
        "slot_notified_at" = NULL`
      : newBookingAssignments(input.newDate ?? null, input.slotStart ?? null, input.slotEnd ?? null, input.told === true)

  const changed = await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "delivery_delay" = ${delay}::text,
        "delivery_delayed_at" = CURRENT_TIMESTAMP,
        "delivery_delayed_from" = ${input.missedDay}::text,
        "delivery_delay_note" = ${input.note}::text,
        "delivery_delay_reason" = ${reason}::text,
        "updated_at" = CURRENT_TIMESTAMP${booking}
    WHERE "id" = ${shipmentId} AND "order_id" = ${orderId}
  `
  return changed > 0
}

/**
 * The new day for a parcel whose delay said one would follow. Closes the delay
 * and leaves its history (when, the missed day, the note) where it is.
 */
export async function recordDelayedParcelNewDate(shipmentId: string, orderId: string, input: {
  newDate: string
  slotStart: string | null
  slotEnd: string | null
  /** The new-date email is going, and will carry the window. */
  told: boolean
}): Promise<boolean> {
  const changed = await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "delivery_delay" = NULL,
        "updated_at" = CURRENT_TIMESTAMP${newBookingAssignments(input.newDate, input.slotStart, input.slotEnd, input.told)}
    WHERE "id" = ${shipmentId} AND "order_id" = ${orderId}
  `
  return changed > 0
}

/** Take back a delay reported by mistake. All of it goes, the missed day
 *  included - left behind, it would go on hiding the courier's window for that
 *  day as the booking that fell through. The booking is not restored: a
 *  rebooking cleared it, and only staff know what it should now say. */
export async function clearDeliveryDelay(shipmentId: string, orderId: string): Promise<boolean> {
  const changed = await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "delivery_delay" = NULL,
        "delivery_delayed_at" = NULL,
        "delivery_delayed_from" = NULL,
        "delivery_delay_note" = NULL,
        "delivery_delay_reason" = NULL,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId} AND "order_id" = ${orderId}
  `
  return changed > 0
}

/** The new day's columns. The window email's stamp is taken only when the
 *  email about to go carries the window; otherwise it is let go, so the window
 *  email can tell the customer once they are to be told. */
function newBookingAssignments(date: string | null, slotStart: string | null, slotEnd: string | null, told: boolean): Prisma.Sql {
  const hasWindow = Boolean(slotStart && slotEnd)
  return Prisma.sql`,
        "delivery_date" = ${date}::text,
        "delivery_slot_start" = ${hasWindow ? slotStart : null}::text,
        "delivery_slot_end" = ${hasWindow ? slotEnd : null}::text,
        "slot_notified_at" = ${hasWindow && told ? Prisma.sql`CURRENT_TIMESTAMP` : Prisma.sql`NULL`}`
}

/**
 * Put tracking on a parcel that went out with none, if it still has none.
 *
 * Guarded in the statement rather than read first, so two announcements of
 * different parcels for the same lines cannot both fill the one blank parcel,
 * the second overwriting the first: the loser changes nothing and is told so.
 * The courier is filled only where the parcel names none. True when it filled.
 */
export async function fillBlankShipmentTracking(
  shipmentId: string,
  orderId: string,
  tracking: {
    trackingNumber: string | null
    trackingUrl: string | null
    trackingShortCode: string | null
    carrier: string | null
    courierId: string | null
  },
  quiet = false,
): Promise<boolean> {
  const changed = await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "tracking_number" = ${tracking.trackingNumber},
        "quiet_customer_emails" = "quiet_customer_emails" OR ${quiet},
        "tracking_url" = ${tracking.trackingUrl},
        "tracking_short_code" = ${tracking.trackingShortCode},
        "carrier" = CASE WHEN "courier_id" IS NULL AND NULLIF(TRIM(COALESCE("carrier", '')), '') IS NULL
                         THEN ${tracking.carrier} ELSE "carrier" END,
        "courier_id" = CASE WHEN "courier_id" IS NULL AND NULLIF(TRIM(COALESCE("carrier", '')), '') IS NULL
                            THEN ${tracking.courierId} ELSE "courier_id" END,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId} AND "order_id" = ${orderId}
      AND NULLIF(TRIM(COALESCE("tracking_number", '')), '') IS NULL
      AND NULLIF(TRIM(COALESCE("tracking_url", '')), '') IS NULL
      AND NULLIF(TRIM(COALESCE("tracking_short_code", '')), '') IS NULL
  `
  return changed > 0
}

/**
 * Let a quiet parcel speak: clears its flag, true only for the one caller
 * that cleared it, so two presses of "Send dispatch note" send one note.
 */
export async function releaseQuietShipment(shipmentId: string, orderId: string): Promise<boolean> {
  const changed = await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "quiet_customer_emails" = false, "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId} AND "order_id" = ${orderId} AND "quiet_customer_emails"
  `
  return changed > 0
}

/** Whether any parcel on the order is quiet, for the completion email. */
export async function orderHasQuietShipment(orderId: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ quiet: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "shp_shipments" WHERE "order_id" = ${orderId} AND "quiet_customer_emails"
    ) AS "quiet"
  `
  return Boolean(rows[0]?.quiet)
}

/**
 * Claim the right to email the customer about a failed delivery attempt.
 *
 * True once per failed stage. The stamp is set by the statement that reads
 * it, so the hourly job and a page poll reading the same failure at the same
 * moment cannot both send it. recordTrackingStage clears it when the stage
 * moves on, which is what lets a second failed attempt send a second email.
 */
export async function claimFailedDeliveryNotification(shipmentId: string): Promise<boolean> {
  const claimed = await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "failed_notified_at" = CURRENT_TIMESTAMP, "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId} AND "failed_notified_at" IS NULL AND "delivered_at" IS NULL
  `
  return claimed > 0
}

/**
 * Claim the right to tell the customer these parcels have arrived.
 *
 * Returns the ids actually claimed, each at most once ever: the stamp is set by
 * the statement that reads it, so the hourly job and a watched order page
 * reading the same delivery together cannot both send it. Only a parcel the
 * courier has called delivered in the last few days can be claimed - a parcel
 * that landed weeks ago and was never told (an install that predates migration
 * 085 and somehow missed its backfill) is not news, and must never set off a
 * pile of "your order has arrived" emails for furniture already assembled.
 *
 * Never cleared, not even by reopenShipmentDelivery: a customer already told
 * "it has arrived" is not told it again because a box turned out to be adrift.
 * The order's own completion still sends the whole-order email once the last
 * box is in.
 */
export async function claimDeliveredNotifications(orderId: string, shipmentIds: string[]): Promise<string[]> {
  if (shipmentIds.length === 0) return []
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE "shp_shipments"
    SET "delivered_notified_at" = CURRENT_TIMESTAMP, "updated_at" = CURRENT_TIMESTAMP
    WHERE "order_id" = ${orderId}
      AND "id" = ANY(${shipmentIds}::text[])
      AND "delivered_notified_at" IS NULL
      AND "delivered_at" IS NOT NULL
      AND "delivered_at" > CURRENT_TIMESTAMP - INTERVAL '3 days'
    RETURNING "id"
  `
  return rows.map((r) => r.id)
}

/**
 * Claim the right to send the "your delivery window is confirmed" email.
 *
 * True exactly once per parcel. The stamp is set by the same statement that
 * reads it, so two admins saving the same window at the same moment cannot both
 * come away believing they are the one sending it - which is the shape this
 * kind of bug always takes, and the customer sees it as two identical emails.
 */
export async function claimSlotNotification(shipmentId: string, orderId: string): Promise<boolean> {
  const claimed = await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "slot_notified_at" = CURRENT_TIMESTAMP, "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId} AND "order_id" = ${orderId} AND "slot_notified_at" IS NULL
  `
  return claimed > 0
}

/**
 * Claim the right to tell a customer who was already told a window that the
 * courier has moved them to a different DAY. True exactly once per move: the
 * statement only matches while the record still holds the window they were
 * last emailed, and rewrites it to the new one, so the hourly job and a
 * watched page reading the same rebooking cannot both send.
 */
export async function claimMovedWindowNotification(
  shipmentId: string,
  orderId: string,
  previousWindow: string,
  newWindow: string,
): Promise<boolean> {
  const claimed = await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "slot_notified_at" = CURRENT_TIMESTAMP,
        "slot_notified_window" = ${newWindow}::text,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId} AND "order_id" = ${orderId}
      AND "slot_notified_at" IS NOT NULL
      AND "slot_notified_window" = ${previousWindow}::text
      AND "delivered_at" IS NULL
  `
  return claimed > 0
}

/** Record which window the customer has just been emailed (migration 072),
 *  as 'YYYY-MM-DD HH:MM-HH:MM' - see toldWindowKey in lib/delivery-slot.ts. */
export async function recordToldWindow(shipmentId: string, orderId: string, window: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "slot_notified_window" = ${window}::text, "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId} AND "order_id" = ${orderId}
  `
}

/**
 * Set the window email's stamp outright, in one statement: taken (true) when
 * an email carrying the new window is about to go, let go (false) so the next
 * window is told. For a delayed parcel given its new day, whose stamp belonged
 * to the window that fell through. One statement rather than a release and a
 * claim, so a tracking poll landing between the two cannot send the window
 * email as well.
 */
export async function setSlotNotification(shipmentId: string, orderId: string, told: boolean): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "slot_notified_at" = ${told ? Prisma.sql`CURRENT_TIMESTAMP` : Prisma.sql`NULL`},
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId} AND "order_id" = ${orderId}
  `
}

/**
 * The courier's own tracking has booked a day after the one a reported delay
 * missed: that is the new day the customer was promised. Closes the delay,
 * puts the day on the parcel - clearing any times typed for the missed one, so
 * the courier's window is the one shown - and takes the window email's stamp,
 * because the email about to go carries the window.
 *
 * True exactly once: the statement that reads the delay also closes it, so
 * the hourly job and a watched page reading the same window cannot both send.
 */
export async function claimDelayAnsweredByCourier(shipmentId: string, windowDate: string, withWindow = true): Promise<boolean> {
  const claimed = await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "delivery_delay" = NULL,
        "delivery_date" = ${windowDate}::text,
        "delivery_slot_start" = NULL,
        "delivery_slot_end" = NULL,
        -- A day with no time (a whole-day window) leaves the stamp free for
        -- the window email when the courier does give a time.
        "slot_notified_at" = ${withWindow ? Prisma.sql`CURRENT_TIMESTAMP` : Prisma.sql`NULL`},
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId}
      AND "delivery_delay" IS NOT NULL
      AND "delivery_delayed_from" IS NOT NULL
      AND ${windowDate}::text > "delivery_delayed_from"
      AND "delivered_at" IS NULL
      -- The poller still reads a completed order's parcels for a signature;
      -- an order that is finished, or called off, has no new day to tell.
      AND NOT EXISTS (
        SELECT 1 FROM "shp_orders" o
        WHERE o."id" = "shp_shipments"."order_id"
          AND o."status" IN ('COMPLETED', 'CANCELLED', 'REFUNDED')
      )
  `
  return claimed > 0
}

/**
 * The courier's tracking has booked a day (Multidrop's "Date Scheduled") that
 * the parcel does not have yet: put it on the parcel, and say whether the
 * customer is still to hear about it.
 *
 * Taken only while the day on the parcel is the courier's own - none at all,
 * or the one the courier booked last time. A day staff typed differs from
 * courier_day and stands, as bookedDayStands says it should; a day staff
 * cleared stays cleared until the courier books a different one. Never on a
 * delayed parcel (the delay has its own answer, claimDelayAnsweredByCourier)
 * or on one that has arrived.
 *
 * Times on the parcel do not stop it while the day is still the courier's:
 * times typed for the courier's day belong to that day, so when the courier
 * moves the day they go with it, and so does the stamp of a window told for
 * it - that email now names a day that is not happening, and the customer is
 * told the new day instead (a window for it, if the courier gives one, is a
 * fresh window email). Order DW000295, 27 November 2026: Route1 booked the
 * 27th, staff added 13:00-16:00 and the customer was told it, then Route1
 * moved it to the 30th. Times used to block this claim outright, Multidrop
 * never gives times for the window email to correct it with, so the parcel
 * sat on the 27th and the customer heard nothing. Times on a day staff typed
 * themselves (not the courier's) still stand, as the day does.
 *
 * A parcel already carrying that very day - typed by staff, or set by a
 * delay the courier answered - takes the courier's day as its own with
 * nothing new to tell, times and all, so a later move by the courier is
 * followed.
 *
 * The statement that checks is the one that writes, so the hourly job and a
 * watched order page reading the same page take it once between them, and the
 * day email goes once. Null when nothing was taken; otherwise whether the day
 * on the parcel changed and whether the customer has already been told a
 * window, which between them settle the email (see maybeSendCourierDayEmail).
 */
export async function claimCourierDay(
  shipmentId: string,
  day: string,
): Promise<{ dayChanged: boolean; windowTold: boolean; previousDay: string | null } | null> {
  // The day before, off the statement's own snapshot. No FOR UPDATE: it would
  // skip the row this same statement updates and read back NULL. The update's
  // row lock is what keeps it once-only - a second caller waits on it, then
  // re-checks courier_day and finds it already moved.
  const rows = await prisma.$queryRaw<{ slot_notified_at: Date | null; previous_date: string | null }[]>`
    WITH "previous" AS (
      SELECT "delivery_date" FROM "shp_shipments" WHERE "id" = ${shipmentId}
    )
    UPDATE "shp_shipments"
    SET "delivery_date" = ${day}::text,
        "courier_day" = ${day}::text,
        -- The right-hand side reads the row as it was. Times for the day being
        -- left belong to it; on the same day they are kept.
        "delivery_slot_start" = CASE WHEN "delivery_date" IS DISTINCT FROM ${day}::text THEN NULL ELSE "delivery_slot_start" END,
        "delivery_slot_end" = CASE WHEN "delivery_date" IS DISTINCT FROM ${day}::text THEN NULL ELSE "delivery_slot_end" END,
        -- A window told for another day than the new one is no longer true:
        -- the stamp goes, so the new day is told (maybeSendCourierDayEmail).
        "slot_notified_at" = CASE
          WHEN "delivery_date" IS DISTINCT FROM ${day}::text
            AND LEFT(COALESCE("slot_notified_window", ''), 10) IS DISTINCT FROM ${day}::text
          THEN NULL ELSE "slot_notified_at" END,
        "slot_notified_window" = CASE
          WHEN "delivery_date" IS DISTINCT FROM ${day}::text
            AND LEFT(COALESCE("slot_notified_window", ''), 10) IS DISTINCT FROM ${day}::text
          THEN NULL ELSE "slot_notified_window" END,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId}
      AND "delivered_at" IS NULL
      AND "delivery_delay" IS NULL
      AND "courier_day" IS DISTINCT FROM ${day}::text
      -- No day on the parcel (and so no times either), the courier's own day,
      -- or the very day now booked. A day staff typed stands, times and all.
      AND (
        ("delivery_date" IS NULL AND "delivery_slot_start" IS NULL AND "delivery_slot_end" IS NULL)
        OR "delivery_date" = "courier_day"
        OR "delivery_date" = ${day}::text
      )
      -- The poller still reads a completed order's parcels for a signature;
      -- an order that is finished, or called off, has no day to tell.
      AND NOT EXISTS (
        SELECT 1 FROM "shp_orders" o
        WHERE o."id" = "shp_shipments"."order_id"
          AND o."status" IN ('COMPLETED', 'CANCELLED', 'REFUNDED')
      )
    RETURNING "slot_notified_at", (SELECT "delivery_date" FROM "previous") AS "previous_date"
  `
  const row = rows[0]
  return row
    ? { dayChanged: row.previous_date !== day, windowTold: row.slot_notified_at !== null, previousDay: row.previous_date }
    : null
}

/**
 * Claim the right to tell somebody the tracking that was not known when the
 * parcel went out.
 *
 * True exactly once per parcel, for the reason claimSlotNotification above is:
 * the stamp is set by the statement that reads it, so two admins saving the
 * same parcel together cannot both come away believing they are the one
 * sending it.
 */
export async function claimTrackingNotification(shipmentId: string, orderId: string): Promise<boolean> {
  const claimed = await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "tracking_notified_at" = CURRENT_TIMESTAMP, "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId} AND "order_id" = ${orderId} AND "tracking_notified_at" IS NULL
  `
  return claimed > 0
}

/** How long a finished order's parcel keeps being asked about while it has no
 *  proof of delivery. A fortnight covers a courier who uploads the signature
 *  the following morning, and stops a parcel that will never have one being
 *  asked about for the rest of the shop's life. */
const SIGNATURE_CATCHUP_DAYS = 14

// The courier's photograph of the delivery, caught up on the same way, and
// only for parcels whose page is the kind that shows one: `tracking_client_id`
// is written from Multidrop's page config and from nothing else. It cannot
// settle itself the way the signature does - plenty of drops come with no
// photograph at all, and "none yet" looks exactly like "none ever" - so the
// window is short and runs from the delivery rather than the despatch: a week
// of hourly reads at most for a parcel that never had one, which is enough to
// ride out their bucket having a bad day and to pick up parcels delivered
// before the shop kept these.
const PHOTO_CATCHUP_DAYS = 7

// Parcels worth asking a courier about, in two kinds.
//
// The first is the obvious one: a tracking link, not yet delivered, on an order
// that is still live.
//
// The second exists because of what happened the first time this ran for real.
// An owner who marks an order complete HIMSELF - which is the normal thing to do
// when the van has just been - closes the order before the next hourly check,
// and the parcel then fails the "still live" test for ever. Its signature is
// never taken, and the proof of delivery is quietly lost on exactly the orders
// somebody was paying enough attention to close by hand. So a completed order's
// parcel stays in the queue while it has no signature and was sent recently
// enough to be worth asking about.
//
// It settles itself: the run that finds the signature writes it, and the row
// then fails both tests. Cancelled and refunded orders are in neither - nobody
// wants a proof of delivery for a parcel that was not delivered.
//
// Oldest check first, so a run that hits its cap works its way round rather than
// asking about the same parcel every hour.
//
// Capped by the caller. A scheduled route that fans out over an unbounded list
// is one busy Christmas away from taking longer than its own interval.
export async function listShipmentsForTrackingPoll(limit: number): Promise<ShpShipmentWithItems[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT s.* FROM "shp_shipments" s
    JOIN "shp_orders" o ON o."id" = s."order_id"
    WHERE (s."tracking_url" IS NOT NULL OR s."tracking_short_code" IS NOT NULL)
      AND (
        (
          s."delivered_at" IS NULL
          AND o."status" NOT IN ('COMPLETED', 'CANCELLED', 'REFUNDED')
        )
        OR (
          o."status" = 'COMPLETED'
          AND s."signature_url" IS NULL
          AND s."shipped_at" > CURRENT_TIMESTAMP - ${SIGNATURE_CATCHUP_DAYS}::int * INTERVAL '1 day'
        )
        OR (
          s."delivered_at" > CURRENT_TIMESTAMP - ${PHOTO_CATCHUP_DAYS}::int * INTERVAL '1 day'
          AND s."delivery_photo_url" IS NULL
          AND s."tracking_client_id" IS NOT NULL
          AND o."status" NOT IN ('CANCELLED', 'REFUNDED')
        )
      )
    ORDER BY
      CASE WHEN s."carrier_out_for_delivery" = true THEN 0 ELSE 1 END,
      s."tracking_checked_at" ASC NULLS FIRST,
      s."shipped_at" ASC
    LIMIT ${limit}
  `
  // The lines are not read here: the poller does not care what is in the parcel,
  // and a second query per parcel to find out would be the expensive half of a
  // job that is meant to be cheap.
  return rows.map((row) => ({ ...mapShipment(row), items: [] }))
}

/**
 * Write back what the courier's page said.
 *
 * `checked` always moves, whether anything changed or not - that is what makes
 * "this feed has gone quiet" answerable, and what stops the poller returning to
 * the same parcel every run. `stage_at` moves only when the stage itself
 * changes, so it means "when it last moved" rather than "when we last looked".
 *
 * `delivered_at` is set once and never cleared here. A courier that
 * un-completes a parcel is either correcting itself or having a bad afternoon;
 * either way an order that has been marked finished is not something a
 * scheduled job should quietly reopen behind the owner's back.
 */
export async function recordTrackingStage(shipmentId: string, input: {
  stage: string | null
  delivered: boolean
}): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "tracking_checked_at" = CURRENT_TIMESTAMP,
        "tracking_stage_at" = CASE
          WHEN ${input.stage}::text IS DISTINCT FROM "tracking_stage" THEN CURRENT_TIMESTAMP
          ELSE "tracking_stage_at"
        END,
        "tracking_stage" = COALESCE(${input.stage}::text, "tracking_stage"),
        -- "The courier will ring you" was said about the stage it was set
        -- against. A new day booked, or another failed attempt, is a different
        -- conversation, and the old promise must not hang over it.
        "courier_rearranging_at" = CASE
          WHEN ${input.stage}::text IS NOT NULL AND ${input.stage}::text IS DISTINCT FROM "tracking_stage" THEN NULL
          ELSE "courier_rearranging_at"
        END,
        -- Same rule for the failed-delivery email: a second failed attempt is
        -- news, and the customer hears about it too.
        "failed_notified_at" = CASE
          WHEN ${input.stage}::text IS NOT NULL AND ${input.stage}::text IS DISTINCT FROM "tracking_stage" THEN NULL
          ELSE "failed_notified_at"
        END,
        "delivered_at" = CASE
          WHEN ${input.delivered} AND "delivered_at" IS NULL THEN CURRENT_TIMESTAMP
          ELSE "delivered_at"
        END,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId}
  `
}

/**
 * The rest of what the courier's page said: the ids their map endpoint needs,
 * their sentence about the crew, and the number read out of it.
 *
 * Overwrites rather than coalescing, and that is the point. A round that has
 * finished stops printing a crew sentence, and a parcel still showing
 * yesterday's "1 more drop to make" would have somebody waiting at a window.
 * Absent on the page means absent here.
 */
export async function recordTrackingPageDetails(shipmentId: string, input: {
  clientId: string | null
  routeId: string | null
  crewLine: string | null
  dropsAway: number | null
  destinationLat: string | null
  destinationLng: string | null
}): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "tracking_client_id" = ${input.clientId}::text,
        "tracking_route_id" = ${input.routeId}::text,
        "crew_line" = ${input.crewLine}::text,
        "drops_away" = ${input.dropsAway}::int,
        "destination_lat" = COALESCE(${input.destinationLat}::text, "destination_lat"),
        "destination_lng" = COALESCE(${input.destinationLng}::text, "destination_lng"),
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId}
  `
}

/**
 * What the courier's page said about the delivery itself (migration 090).
 *
 * Only called with a reading that carried some of it, and written whole: the
 * newest page is the truth about the depot and the load, and a field it has
 * stopped printing is one we no longer know.
 */
export async function recordCarrierDetails(shipmentId: string, details: CarrierDetails): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "carrier_details" = ${JSON.stringify(details)}::jsonb,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId}
  `
}

/**
 * What the carrier said about the parcel beyond its stage.
 *
 * Written whole, every poll, including the nulls. That is deliberate and it is
 * the opposite of how the page details are written a few lines up: those are
 * ids that persist, while these describe TODAY. A parcel that was 34th on the
 * round this morning is not 34th tomorrow, and a stop number left behind
 * because the courier stopped mentioning it would be a sentence on a customer's
 * order page that was true yesterday. The exception is the history, which only
 * ever grows: an empty read leaves the stored one alone rather than wiping a
 * timeline because a feed had a bad minute.
 */
export async function recordCarrierReading(shipmentId: string, input: {
  events: TrackingEvent[]
  windowFrom: Date | null
  windowTo: Date | null
  stopNumber: number | null
  stopsCompleted: number | null
  stopsTotal: number | null
  minutesToStop: number | null
  driverName: string | null
  outForDelivery: boolean | null
}): Promise<void> {
  const events = input.events.length > 0 ? JSON.stringify(input.events) : null
  await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "tracking_events" = COALESCE(${events}::jsonb, "tracking_events"),
        "delivery_window_from" = ${input.windowFrom}::timestamp,
        "delivery_window_to" = ${input.windowTo}::timestamp,
        "stop_number" = ${input.stopNumber}::int,
        "stops_completed" = ${input.stopsCompleted}::int,
        "stops_total" = ${input.stopsTotal}::int,
        "minutes_to_stop" = ${input.minutesToStop}::int,
        "driver_name" = COALESCE(${input.driverName}::text, "driver_name"),
        "carrier_out_for_delivery" = ${input.outForDelivery}::boolean,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId}
  `
}

/**
 * The boxes a parcel is travelling as (migration 074), written whole.
 *
 * Whole rather than per box because the list is read and judged as one - "has
 * every box arrived" - and two writers racing on it are the hourly job and a
 * customer's page open, both of which write what the courier said a moment
 * ago. Null clears it, so the next tracking check asks the courier again: what
 * a changed tracking link does.
 *
 * Scoped to the order where the caller has one, as every staff-facing write
 * here is.
 */
export async function recordConsignment(
  shipmentId: string,
  consignment: { number: string; parcels: ConsignmentParcel[] } | null,
  orderId?: string,
): Promise<void> {
  const parcels = consignment ? JSON.stringify(consignment.parcels) : null
  const number = consignment?.number ?? null
  if (orderId) {
    await prisma.$executeRaw`
      UPDATE "shp_shipments"
      SET "consignment_number" = ${number}::text,
          "consignment_parcels" = ${parcels}::jsonb,
          "updated_at" = CURRENT_TIMESTAMP
      WHERE "id" = ${shipmentId} AND "order_id" = ${orderId}
    `
    return
  }
  await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "consignment_number" = ${number}::text,
        "consignment_parcels" = ${parcels}::jsonb,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId}
  `
}

/** The follow-my-parcel links still waiting to be put on a box (migration
 *  078). An empty list clears the column. */
export async function recordPendingParcelLinks(shipmentId: string, codes: readonly string[]): Promise<void> {
  const value = codes.length > 0 ? [...codes] : null
  await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "pending_parcel_links" = ${value}::text[],
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId}
  `
}

/**
 * A parcel called delivered that is not: the courier has since said one of
 * its boxes is still to come (migration 074).
 *
 * The one place `delivered_at` is ever cleared, and only ever on staff's say -
 * a save on the order screen that found the boxes - never from the tracking
 * check, which still never reopens anything behind the owner's back. While it
 * stays set, the hourly tidy-up finishes the order off again however often
 * staff move it back (order DW000231).
 *
 * The parcel's own "received by" goes too. Every page reads a name or a
 * signing time on the parcel as "it has arrived", so leaving the first drop's
 * on it kept the customer's page saying delivered with a box still out. That
 * proof is not lost: each box keeps its own photograph and name in the box
 * list, and the parcel takes the last drop's once every box is in. The media
 * item itself stays in the library.
 *
 * `delivery_reopened_at` is stamped, so the courier's page still saying
 * "Delivered" about the old drop is not read back in as a fresh delivery
 * (storeParcelReading).
 *
 * Returns whether anything was reopened.
 */
export async function reopenShipmentDelivery(shipmentId: string, orderId: string): Promise<boolean> {
  const changed = await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "delivered_at" = NULL,
        "carrier_out_for_delivery" = NULL,
        "signed_by" = NULL,
        "signed_at" = NULL,
        "signature_url" = NULL,
        "signature_key" = NULL,
        "delivery_photo_url" = NULL,
        "delivery_photo_key" = NULL,
        "delivery_reopened_at" = CURRENT_TIMESTAMP,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId} AND "order_id" = ${orderId}
      AND ("delivered_at" IS NOT NULL OR "signed_at" IS NOT NULL
        OR "signed_by" IS NOT NULL OR "signature_url" IS NOT NULL)
  `
  return changed > 0
}

/**
 * Every parcel on an order taken back to "not delivered", for staff moving a
 * completed order back to an open status (applyOrderStatusChange). Clears what
 * reopenShipmentDelivery clears, for the same reason: while any of it stays,
 * the hourly tidy-up completes the order again (order DW000322).
 *
 * `delivered_notified_at` stays, as everywhere: a customer told once is not
 * told again when the parcel is delivered a second time.
 *
 * `delivery_reopened_at` is stamped for the same reason as there: a tracking
 * link still saying "Delivered" about the old drop must not complete the order
 * again on the next hourly check.
 *
 * Returns how many parcels were reopened.
 */
export async function reopenOrderDeliveries(orderId: string): Promise<number> {
  return prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "delivered_at" = NULL,
        "carrier_out_for_delivery" = NULL,
        "signed_by" = NULL,
        "signed_at" = NULL,
        "signature_url" = NULL,
        "signature_key" = NULL,
        "delivery_photo_url" = NULL,
        "delivery_photo_key" = NULL,
        "delivery_reopened_at" = CURRENT_TIMESTAMP,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "order_id" = ${orderId}
      AND ("delivered_at" IS NOT NULL OR "signed_at" IS NOT NULL
        OR "signed_by" IS NOT NULL OR "signature_url" IS NOT NULL)
  `
}

/**
 * Forget what a parcel's tracking said, for a save that takes its tracking
 * link off or swaps it for another. Everything the courier's page told us -
 * the stage, the event list, "delivered", the proof - was about the old link,
 * and is not evidence about this parcel any more. Left in place, a parcel
 * whose wrong tracking said "Delivered" stayed delivered with no tracking at
 * all, and the order kept completing itself (order DW000322).
 *
 * Only a delivery the courier's page reported is undone (`tracking_stage` is
 * set). A parcel with no stage was called delivered by hand, and changing its
 * link says nothing about that. `delivered_notified_at` stays: see above.
 *
 * Returns whether the parcel had been called delivered.
 */
export async function forgetCourierReading(shipmentId: string, orderId: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ was_delivered: boolean }[]>`
    UPDATE "shp_shipments" s
    SET "delivered_at" = CASE WHEN s."tracking_stage" IS NOT NULL THEN NULL ELSE s."delivered_at" END,
        "signed_by" = CASE WHEN s."tracking_stage" IS NOT NULL THEN NULL ELSE s."signed_by" END,
        "signed_at" = CASE WHEN s."tracking_stage" IS NOT NULL THEN NULL ELSE s."signed_at" END,
        "signature_url" = CASE WHEN s."tracking_stage" IS NOT NULL THEN NULL ELSE s."signature_url" END,
        "signature_key" = CASE WHEN s."tracking_stage" IS NOT NULL THEN NULL ELSE s."signature_key" END,
        "delivery_photo_url" = CASE WHEN s."tracking_stage" IS NOT NULL THEN NULL ELSE s."delivery_photo_url" END,
        "delivery_photo_key" = CASE WHEN s."tracking_stage" IS NOT NULL THEN NULL ELSE s."delivery_photo_key" END,
        "carrier_out_for_delivery" = NULL,
        "tracking_stage" = NULL,
        "tracking_stage_at" = NULL,
        "tracking_checked_at" = NULL,
        "tracking_events" = NULL,
        -- A new link has no old delivery to ignore.
        "delivery_reopened_at" = NULL,
        "updated_at" = CURRENT_TIMESTAMP
    FROM (SELECT "id", "delivered_at", "tracking_stage" FROM "shp_shipments" WHERE "id" = ${shipmentId}) old
    WHERE s."id" = old."id" AND s."order_id" = ${orderId}
    RETURNING (old."tracking_stage" IS NOT NULL AND old."delivered_at" IS NOT NULL) AS was_delivered
  `
  return rows[0]?.was_delivered ?? false
}

/**
 * Where the van was, and when it said so.
 *
 * Two timestamps because they answer different questions: `vehicle_fixed_at` is
 * the courier's own, and `vehicle_polled_at` is ours. A customer is shown the
 * first - "updated four minutes ago" is about the van, not about our diligence.
 */
export async function recordVehiclePosition(shipmentId: string, input: {
  lat: string
  lng: string
  heading: number | null
  fixedAt: Date | null
}): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "vehicle_lat" = ${input.lat}::text,
        "vehicle_lng" = ${input.lng}::text,
        "vehicle_heading" = ${input.heading}::int,
        "vehicle_fixed_at" = ${input.fixedAt}::timestamp,
        "vehicle_polled_at" = CURRENT_TIMESTAMP,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId}
  `
}

/**
 * The proof of delivery, written once.
 *
 * `WHERE "signature_url" IS NULL` is the whole safety of it: this runs from a
 * scheduled job that will see the same delivered page every hour until the
 * order is closed, and without the guard every one of those runs would fetch
 * the courier's image again and leave another orphan in the bucket.
 */
export async function recordSignature(shipmentId: string, input: {
  signedBy: string | null
  signedAt: Date | null
  url: string
  key: string
}): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "signed_by" = ${input.signedBy}::text,
        "signed_at" = ${input.signedAt}::timestamp,
        "signature_url" = ${input.url},
        "signature_key" = ${input.key},
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId} AND "signature_url" IS NULL
  `
}

/**
 * The courier's photograph of the delivery, written once.
 *
 * Its own column and its own guard, for the reason recordSignature has one: a
 * delivered page is read again every hour while the catch-up holds it, and
 * without `delivery_photo_url IS NULL` each read would fetch the picture into
 * the bucket again. Kept apart from the signature because Multidrop give both.
 */
export async function recordDeliveryPhoto(shipmentId: string, input: { url: string; key: string }): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "delivery_photo_url" = ${input.url},
        "delivery_photo_key" = ${input.key},
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId} AND "delivery_photo_url" IS NULL
  `
}

/**
 * Proof of delivery where the courier gives a name and a time but no picture.
 *
 * Separate from recordSignature because the guard has to be different. That one
 * is protected by `signature_url IS NULL` - it exists to stop an hourly job
 * fetching the same image into the bucket over and over. There is nothing to
 * fetch here and nothing to orphan, so this may run every time; what it must
 * NOT do is overwrite a real signature with a bare name, hence the guard on the
 * name rather than on the url.
 */
export async function recordReceipt(shipmentId: string, input: {
  receivedBy: string
  receivedAt: Date | null
}): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_shipments"
    SET "signed_by" = ${input.receivedBy}::text,
        "signed_at" = COALESCE(${input.receivedAt}::timestamp, "signed_at"),
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId} AND "signed_by" IS DISTINCT FROM ${input.receivedBy}::text
  `
}

/**
 * Orders every parcel of which has arrived, and which are still open.
 *
 * The poller finishes an order off in the run that FIRST sees its last parcel
 * delivered. That is one run, and it is the only chance the order gets: a
 * delivered parcel drops straight out of the polling queue, so nothing looks at
 * it again. Anything that stopped completion happening in that one run - a line
 * still owed at the time, an order somebody was editing, a parcel marked
 * delivered by hand - left the order open for ever with every box on the
 * doorstep.
 *
 * So each run also sweeps for the leftovers. Bounded, oldest first, and it
 * settles itself: the order completes and stops matching. Cancelled and
 * refunded orders are excluded, because a delivered parcel on a refunded order
 * is a conversation, not a completion - and so are ones on hold. A part-refunded
 * order is NOT excluded: what is left of it still completes. The reasons are on
 * NOT_COMPLETABLE in lib/order-auto-complete.ts, which this list must match.
 */
export async function listOrdersAwaitingCompletion(limit: number): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT o."id"
    FROM "shp_orders" o
    WHERE o."status" NOT IN ('COMPLETED', 'CANCELLED', 'REFUNDED', 'ON_HOLD')
      AND EXISTS (SELECT 1 FROM "shp_shipments" s WHERE s."order_id" = o."id")
      AND NOT EXISTS (
        SELECT 1 FROM "shp_shipments" s
        WHERE s."order_id" = o."id" AND s."delivered_at" IS NULL
      )
    ORDER BY o."created_at" ASC
    LIMIT ${limit}
  `
  return rows.map((row) => row.id)
}

/** One parcel, for the live position route. By id and order together, so a
 *  shipment id from one order can never be read through another order's
 *  access. */
export async function getShipmentForOrder(orderId: string, shipmentId: string): Promise<ShpShipment | null> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT * FROM "shp_shipments" WHERE "id" = ${shipmentId} AND "order_id" = ${orderId} LIMIT 1
  `
  return rows[0] ? mapShipment(rows[0]) : null
}

/**
 * Claims one on-view look at a parcel's courier, or says somebody already has.
 *
 * The order page asks the courier when it is opened, so a customer never waits
 * on the hourly job to learn what DPD already know. That makes every reload a
 * request to somebody else's site, so the claim is the throttle: one look per
 * parcel per `minAgeMinutes`, however many people and tabs are reloading, taken
 * in a single conditional UPDATE so two viewers at the same instant cannot both
 * win it. It stamps `tracking_checked_at` exactly as the hourly job would, which
 * also moves the parcel to the back of that job's queue - fair, as it has just
 * been asked.
 */
export async function claimViewerTrackingCheck(shipmentId: string, minAgeMinutes: number): Promise<boolean> {
  const claimed = await prisma.$executeRaw`
    UPDATE "shp_shipments" SET "tracking_checked_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${shipmentId}
      AND "delivered_at" IS NULL
      AND (
        "tracking_checked_at" IS NULL
        OR "tracking_checked_at" < CURRENT_TIMESTAMP - ${minAgeMinutes}::int * INTERVAL '1 minute'
      )
  `
  return claimed > 0
}

/** Marks only that this parcel was looked at, for a fetch that failed. Without
 *  it a courier whose site is down would be retried first every single run,
 *  starving every other parcel behind the cap. */
export async function recordTrackingCheck(shipmentId: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_shipments" SET "tracking_checked_at" = CURRENT_TIMESTAMP WHERE "id" = ${shipmentId}
  `
}

/** Every parcel on an order has been delivered, and there was at least one.
 *  The question the auto-complete hangs on. */
export async function allShipmentsDelivered(orderId: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ total: bigint; delivered: bigint }[]>`
    SELECT COUNT(*)::bigint AS total,
           COUNT("delivered_at")::bigint AS delivered
    FROM "shp_shipments" WHERE "order_id" = ${orderId}
  `
  const row = rows[0]
  if (!row) return false
  return row.total > 0n && row.total === row.delivered
}

/** A parcel still on its way on an AIT short link, with where it is going. */
export type OpenAitParcel = { shipmentId: string; orderId: string; orderNumber: string; postcode: string }

/**
 * Every parcel on an AIT short link that has not arrived, on an order still
 * open, with its delivery postcode - what an AIT window email
 * (lib/ait-window-inbound.ts) is matched against. Recent ones only: a parcel
 * recorded three months ago and never marked delivered is not tomorrow's.
 */
export async function openAitParcels(): Promise<OpenAitParcel[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string; order_id: string; order_number: string; postcode: string | null }>>`
    SELECT s."id", s."order_id", o."order_number", o."shipping_address"->>'postcode' AS "postcode"
      FROM "shp_shipments" s
      JOIN "shp_orders" o ON o."id" = s."order_id"
     WHERE s."delivered_at" IS NULL
       AND s."tracking_url" LIKE 'https://aithd.%'
       AND s."created_at" > now() - interval '90 days'
       AND o."status" NOT IN ('COMPLETED', 'CANCELLED', 'REFUNDED')
  `
  return rows.map((r) => ({ shipmentId: r.id, orderId: r.order_id, orderNumber: r.order_number, postcode: r.postcode ?? '' }))
}

/**
 * Parcels still on their way - not arrived, on an order nobody has finished,
 * cancelled or refunded - grouped by the two things a parcel names its courier
 * by. Grouped here and matched to couriers by the caller with
 * `courierForShipment`, so "which courier is this" stays one rule.
 *
 * For the Couriers screen, which says how many parcels are still out with a
 * courier before it is removed.
 */
export async function countOpenParcelsByCourierRef(): Promise<{ courierId: string | null; carrier: string | null; count: number }[]> {
  const rows = await prisma.$queryRaw<{ courier_id: string | null; carrier: string | null; n: number }[]>`
    SELECT s."courier_id", s."carrier", COUNT(*)::int AS n
    FROM "shp_shipments" s
    JOIN "shp_orders" o ON o."id" = s."order_id"
    WHERE s."delivered_at" IS NULL
      AND o."status" NOT IN ('COMPLETED', 'CANCELLED', 'REFUNDED')
    GROUP BY s."courier_id", s."carrier"
  `
  return rows.map((r) => ({ courierId: r.courier_id, carrier: r.carrier, count: r.n }))
}
