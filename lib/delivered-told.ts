import { getOrderDispatchSummary, getShipmentsForOrder } from '@/modules/shop/lib/db/shipments'
import type { ShpShipment } from '@/modules/shop/lib/types'

// Whether a customer has already been told their whole order has arrived.
//
// Its own file so lib/order-status.ts can ask without importing
// lib/delivered-email.ts, which imports it back for the email's merge values.

/** Units of each order line not yet with the customer: never dispatched, plus
 *  dispatched in a parcel the courier has not called delivered. Lines with
 *  none left are absent. Pure, for the test. */
export function unitsStillToCome(
  lines: Array<{ orderItemId: string; outstandingQty: number }>,
  shipments: Array<Pick<ShpShipment, 'deliveredAt'> & { items: Array<{ orderItemId: string; quantity: number }> }>,
): Map<string, number> {
  const left = new Map<string, number>()
  const add = (id: string, qty: number) => {
    if (qty > 0) left.set(id, (left.get(id) ?? 0) + qty)
  }
  for (const line of lines) add(line.orderItemId, line.outstandingQty)
  for (const shipment of shipments) {
    if (shipment.deliveredAt) continue
    for (const item of shipment.items) add(item.orderItemId, item.quantity)
  }
  return left
}

/**
 * True when lib/delivered-email.ts has already sent this order its "Order
 * delivered" email, read off the same once-only stamp that email is claimed
 * with (shp_shipments.delivered_notified_at, see claimDeliveredNotifications).
 *
 * That email goes from there at exactly one moment: the claim that stamps the
 * last delivered parcel finds nothing left to come. So an order with at least
 * one parcel, every parcel delivered and stamped as told, and nothing still
 * waiting to be dispatched has had it. Anything short of that has not: a
 * parcel delivered but unstamped is still the hourly run's to tell, and a
 * parcel too old to claim (more than three days) never will be, so a
 * completion by hand is then the only thing that can tell the customer.
 *
 * One case reads as told when nothing went: the last parcel to be claimed was
 * a quiet one (068, recorded from a supplier's tracking in "record only"), on
 * which delivered-email.ts says nothing. Quiet means the shop asked for
 * silence about that delivery, so erring towards silence matches it.
 */
export async function orderToldDelivered(orderId: string): Promise<boolean> {
  const shipments = await getShipmentsForOrder(orderId)
  if (shipments.length === 0) return false
  if (!shipments.every((s) => s.deliveredAt && s.deliveredNotifiedAt)) return false
  const summary = await getOrderDispatchSummary(orderId)
  return unitsStillToCome(summary.lines, shipments).size === 0
}
