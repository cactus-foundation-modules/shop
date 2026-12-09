import { getShopConfigCached } from '@/modules/shop/lib/config'
import { getOrderById } from '@/modules/shop/lib/db/orders'
import { claimDeliveredNotifications, getOrderDispatchSummary, getShipmentsForOrder } from '@/modules/shop/lib/db/shipments'
import { notifyOrderCustomer } from '@/modules/shop/lib/order-notify'
import { gatherOrderEmailAttachments } from '@/modules/shop/lib/order-email-attachments'
import { orderStatusEmailVars } from '@/modules/shop/lib/order-status'
import { replacementDeliveryVars } from '@/modules/shop/lib/replacement-emails'
import { invoiceEmailAttachment } from '@/modules/shop/lib/invoice-attachment'
import { renderOrderItemsTable, type OrderEmailLine } from '@/modules/shop/lib/order-items-email'
import { orderItemEmailMedia } from '@/modules/shop/lib/order-item-email-media'
import { formatDeliveredDay } from '@/modules/shop/lib/order-display'
import { customerReferenceVars } from '@/modules/shop/lib/email'
import { getSiteTimezone } from '@/lib/config/timezone.server'
import type { ShpOrderStatus, ShpShipment, ShpShipmentWithItems } from '@/modules/shop/lib/types'

// "Part of your order has arrived" and "everything has arrived".
//
// Both are told off the courier's own tracking, once per parcel, after the
// order has had its chance to finish itself off (settleOrderAfterDelivery in
// lib/order-auto-complete.ts):
//
// - The order completed on this very delivery: its email was ORDER_DELIVERED,
//   sent by the status change with the invoice and the instructions. The
//   parcels are stamped as told here and nothing more goes.
// - Every parcel is in and nothing is left to dispatch, but the order did not
//   complete (it is on hold, say): ORDER_DELIVERED is sent from here, once,
//   however many parcels landed in the same read.
// - Anything still to come: PARTIAL_DELIVERED for each parcel that landed,
//   listing what was in it and what is still on its way or still with us, with
//   the instructions for what arrived.
//
// An order already marked complete before the last parcel landed has had its
// "Order completed" email, so is not told again that it is done - only a
// parcel still landing with more to follow gets its line.
//
// The claim is taken before the send and never given back, as every other
// once-only email here does: a mail server refusing the message has not
// un-delivered the parcel, and a second copy on the next hourly run would be
// worse than none.

/** An order in one of these is told nothing about its deliveries. A delivered
 *  parcel on a cancelled or refunded order is a conversation for a person. */
const NOT_TOLD: ReadonlySet<ShpOrderStatus> = new Set(['CANCELLED', 'REFUNDED'])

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
 * Tell the customer about every parcel on the order that has landed and not
 * been told about. `completedNow` is whether this same delivery has just
 * completed the order (and so already sent ORDER_DELIVERED).
 */
export async function notifyDeliveredParcels(orderId: string, { completedNow }: { completedNow: boolean }): Promise<void> {
  const order = await getOrderById(orderId)
  // A replacement's arrival is told by REPLACEMENT_DELIVERED as it completes.
  if (!order || order.kind === 'REPLACEMENT' || NOT_TOLD.has(order.status)) return

  const shipments = await getShipmentsForOrder(orderId)
  const untold = shipments.filter((s) => s.deliveredAt && !s.deliveredNotifiedAt)
  if (untold.length === 0) return

  const claimedIds = new Set(await claimDeliveredNotifications(orderId, untold.map((s) => s.id)))
  const claimed = untold.filter((s) => claimedIds.has(s.id))
  if (claimed.length === 0 || completedNow) return

  // A quiet parcel (068) tells the customer nothing. Claimed all the same, so
  // it is not looked at again.
  const tellable = claimed.filter((s) => !s.quietCustomerEmails)
  if (tellable.length === 0) return

  const summary = await getOrderDispatchSummary(orderId)
  const left = unitsStillToCome(summary.lines, shipments)

  if (left.size === 0) {
    // Everything is in. Completed already (by hand, before the last parcel
    // landed, or by whoever reached the completion first): that email has
    // gone. Otherwise this is the one telling them.
    if (order.status === 'COMPLETED') return
    await sendOrderDeliveredEmail(orderId)
    return
  }

  for (const parcel of tellable) {
    try {
      await sendPartDeliveredEmail(orderId, parcel, summary.lines, left)
    } catch (error) {
      console.error('[shop] part-delivered email failed', orderId, parcel.id, error)
    }
  }
}

/** ORDER_DELIVERED for an order that has every parcel in but was not
 *  completed by it. The same values the status change sends it with. */
async function sendOrderDeliveredEmail(orderId: string): Promise<void> {
  const order = await getOrderById(orderId)
  if (!order) return
  const config = await getShopConfigCached()
  const invoice = await invoiceEmailAttachment(orderId, config)
  const extra = await gatherOrderEmailAttachments('ORDER_DELIVERED', order)
  const attachments = [...(invoice ? [invoice] : []), ...extra.attachments]

  await notifyOrderCustomer(
    'ORDER_DELIVERED',
    order,
    {
      ...await orderStatusEmailVars(order, config, { trackingNumber: '', carrier: '', trackingUrl: '', trackingLinks: '' }),
      ...extra.vars,
      ...await replacementDeliveryVars(order),
    },
    attachments.length ? { attachments } : undefined,
  )
}

async function sendPartDeliveredEmail(
  orderId: string,
  parcel: ShpShipmentWithItems,
  lines: Array<{ orderItemId: string; productName: string }>,
  left: Map<string, number>,
): Promise<void> {
  const order = await getOrderById(orderId)
  if (!order || parcel.items.length === 0) return

  const config = await getShopConfigCached()
  const media = await orderItemEmailMedia(orderId, config)
  const nameFor = new Map(lines.map((l) => [l.orderItemId, l.productName]))
  const line = (orderItemId: string, quantity: number): OrderEmailLine | null => {
    const name = nameFor.get(orderItemId)
    return name
      ? { name, quantity, imageUrl: media.imageFor(orderItemId), url: media.linkFor(orderItemId) }
      : null
  }
  const byName = (a: OrderEmailLine, b: OrderEmailLine) => a.name.localeCompare(b.name)

  const delivered = parcel.items
    .map((i) => line(i.orderItemId, i.quantity))
    .filter((l): l is OrderEmailLine => l !== null)
    .sort(byName)
  if (delivered.length === 0) return
  const stillToCome = [...left]
    .map(([id, qty]) => line(id, qty))
    .filter((l): l is OrderEmailLine => l !== null)
    .sort(byName)

  const timezone = await getSiteTimezone()
  const deliveredOn = parcel.deliveredAt ? formatDeliveredDay(parcel.deliveredAt, timezone) : ''
  const signedBy = parcel.signedBy?.trim() ?? ''
  const carrier = parcel.carrier?.trim() ?? ''
  const trackingNumber = parcel.trackingNumber?.trim() ?? ''

  // The instructions for what came in this parcel, not the whole order's: the
  // rest travel with the parcels that bring them, and the full set with the
  // all-delivered email.
  const extra = await gatherOrderEmailAttachments(
    'PARTIAL_DELIVERED',
    order,
    parcel.items.map((i) => i.orderItemId),
  )

  await notifyOrderCustomer(
    'PARTIAL_DELIVERED',
    order,
    {
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      customerEmail: order.customerEmail,
      deliveredItems: renderOrderItemsTable(delivered),
      stillToComeItems: renderOrderItemsTable(stillToCome),
      hasStillToCome: stillToCome.length > 0 ? 'true' : 'false',
      deliveredOn,
      hasDeliveredOn: deliveredOn ? 'true' : 'false',
      signedBy,
      hasSignedBy: signedBy ? 'true' : 'false',
      carrier,
      hasCarrier: carrier ? 'true' : 'false',
      trackingNumber,
      hasTracking: trackingNumber ? 'true' : 'false',
      ...customerReferenceVars(order, config),
      ...extra.vars,
      shopName: config.shopTitle || 'Shop',
    },
    { shipmentId: parcel.id, ...(extra.attachments.length ? { attachments: extra.attachments } : {}) },
  )
}
