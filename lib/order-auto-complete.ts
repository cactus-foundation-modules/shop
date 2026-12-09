import { getOrderById } from '@/modules/shop/lib/db/orders'
import { allShipmentsDelivered, getOrderDispatchSummary, orderHasQuietShipment } from '@/modules/shop/lib/db/shipments'
import { applyOrderStatusChange } from '@/modules/shop/lib/order-status'
import { notifyDeliveredParcels } from '@/modules/shop/lib/delivered-email'
import type { ShpOrderStatus } from '@/modules/shop/lib/types'

// Finishing an order off once the courier says the last of it has arrived.
//
// One function, because two things learn that a parcel has been delivered: the
// hourly tracking job, and the customer's own order page, which asks the courier
// while somebody is watching a parcel that is out for delivery. The page poll
// used to record the delivery and stop there, and a delivered parcel drops out
// of the hourly queue - so an order delivered while its customer had the page
// open sat on Dispatched until the job's leftovers sweep came round to it.

/** An order in one of these is left alone however many parcels have landed.
 *  Completed is done already; a delivered parcel on a cancelled or refunded
 *  order is a conversation, not a completion.
 *
 *  Part refunded is NOT in here: an order with two of five chairs refunded
 *  before dispatch is still an order for three, and when they arrive it is
 *  complete - leaving it out stranded it on "Part refunded" for good, with no
 *  completion email and, on a shop that invoices on completion, no invoice for
 *  the three that were sold. The loop that once put it here (a completed order
 *  part refunded for a broken chair, dropped back to Part refunded, completed
 *  again with a second thank-you) is closed where it started: a part refund no
 *  longer moves a completed order's status (settleRefund, recordProviderRefund).
 *  On hold is somebody's deliberate stop (a chargeback, a payment that did not
 *  match, stock that was not there) and only a person lifts it. Must match the
 *  SQL in listOrdersAwaitingCompletion (lib/db/shipments.ts). */
const NOT_COMPLETABLE: ReadonlySet<ShpOrderStatus> = new Set(['COMPLETED', 'CANCELLED', 'REFUNDED', 'ON_HOLD'])

/**
 * Mark the order COMPLETED when every parcel on it has arrived AND nothing is
 * left owing. Both halves matter: an order with one of three parcels delivered
 * is not complete, and neither is one whose only parcel arrived while two items
 * still sit in the warehouse waiting for stock.
 *
 * Goes through applyOrderStatusChange rather than writing the status, so the
 * completion email, invoicing and everything else that hangs off a status
 * change behave exactly as when an owner presses the button. The email only
 * goes when this call is the one that moved the order, so the job and a
 * watching customer arriving at the same moment send one message, not two.
 *
 * True when the order was completed by this call.
 */
export async function completeOrderIfEveryParcelArrived(orderId: string): Promise<boolean> {
  const order = await getOrderById(orderId)
  if (!order || NOT_COMPLETABLE.has(order.status)) return false

  const [summary, everyParcelIn, quiet] = await Promise.all([
    getOrderDispatchSummary(orderId),
    allShipmentsDelivered(orderId),
    orderHasQuietShipment(orderId),
  ])
  if (!everyParcelIn || !summary.fullyDispatched) return false

  // An order with a quiet parcel on it (068, recorded from a supplier's
  // tracking in "record only") is still completed - it has arrived - but its
  // customer is not emailed about it.
  const result = await applyOrderStatusChange({
    orderId,
    status: 'COMPLETED',
    sendEmail: !quiet,
    emailOnlyIfChanged: true,
    // The email that goes is "Order delivered", not "Order completed": the
    // news is that the last of it has arrived. See lib/delivered-email.ts.
    courierDelivered: true,
  })
  if (!result.ok) {
    console.warn(`[shop] could not complete delivered order ${orderId}: ${result.error}`)
    return false
  }
  return result.changed
}


/**
 * Everything that follows a parcel landing, in the right order: finish the
 * order off if that was the last of it, then tell the customer about any
 * parcel nobody has told them about yet.
 *
 * Completion goes first because, when it happens, its email IS the delivery
 * email ("Order delivered", with the invoice and the instructions), and the
 * parcels it covers are then stamped as told rather than each getting a
 * "part of your order has arrived" of their own a second later.
 *
 * Never throws for the email half - the delivery is recorded either way.
 * True when the order was completed by this call.
 */
export async function settleOrderAfterDelivery(orderId: string): Promise<boolean> {
  const completed = await completeOrderIfEveryParcelArrived(orderId)
  await notifyDeliveredParcels(orderId, { completedNow: completed }).catch((error: unknown) => {
    console.error('[shop] could not send the delivered email for order', orderId, error)
  })
  return completed
}
