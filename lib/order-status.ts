import {
  addOrderNote,
  getOrderById,
  getOrderItems,
  outstandingPreOrderItems,
  releasePreOrderAllocationForOrder,
  updateOrderStatus,
} from '@/modules/shop/lib/db/orders'
import { allShipmentsDelivered, createShipment, getOrderDispatchSummary, getShipmentsForOrder, reopenOrderDeliveries } from '@/modules/shop/lib/db/shipments'
import { orderToldDelivered } from '@/modules/shop/lib/delivered-told'
import { getShopConfigCached, type ShpConfig } from '@/modules/shop/lib/config'
import { notifyOrderCustomer } from '@/modules/shop/lib/order-notify'
import { notifyOrderCompleted } from '@/modules/shop/lib/order-completed-hooks'
import { parentOrderVars, replacementDeliveryVars } from '@/modules/shop/lib/replacement-emails'
import { issueInvoiceForOrder, shouldIssueOn, type InvoiceTrigger } from '@/modules/shop/lib/invoices'
import { invoiceEmailAttachment } from '@/modules/shop/lib/invoice-attachment'
import { gatherOrderEmailAttachments } from '@/modules/shop/lib/order-email-attachments'
import { renderOrderItemsEmailTable } from '@/modules/shop/lib/order-items-email'
import { customerReferenceVars } from '@/modules/shop/lib/email'
import { formatMoney } from '@/modules/shop/lib/money'
import { getSiteUrl } from '@/lib/config/env'
import { escapeHtml } from '@/lib/email/blocks'
import { safeTrackingUrl } from '@/modules/shop/lib/tracking-url'
import { deliveryHoursFromConfig, dispatchDeliveryVars } from '@/modules/shop/lib/delivery-slot'
import { statusChangeRefusal } from '@/modules/shop/lib/order-status-money'
import type { ShpEmailTemplateTrigger, ShpOrder, ShpOrderItem, ShpOrderStatus } from '@/modules/shop/lib/types'

// Everything that happens when an order's status changes, in one place.
//
// It lives here rather than in the status route because two callers now make
// the same change: the single order screen, and the bulk bar on the orders
// list. A second copy of "what marking an order as dispatched actually means"
// would drift, and the two would then disagree about whether a pre-order is
// holding an order shut, or whether stock has been counted off - the same
// reasoning that keeps outstandingPreOrderItems in lib/db/orders.ts with two
// callers rather than one copy each.

const STATUS_EMAIL_TRIGGER: Partial<Record<ShpOrderStatus, ShpEmailTemplateTrigger>> = {
  PROCESSING: 'STATUS_PROCESSING',
  PREPARING: 'STATUS_PREPARING',
  SHIPPED: 'STATUS_SHIPPED',
  COMPLETED: 'STATUS_COMPLETED',
  CANCELLED: 'STATUS_CANCELLED',
}

// What a replacement says instead. Two of the four transitions are worth a
// word - the part has gone, and the part has arrived - and the other two are
// not: "we are getting your order ready" is about something the customer
// bought, and "thanks for shopping with us" is the wrong sentence to end a
// complaint on.
//
// COMPLETED is the one the courier reaches on its own. Once every parcel has
// arrived the order is finished off through this same function (see
// lib/order-auto-complete.ts), so a replacement closes itself and this is the
// message that goes with it.
const REPLACEMENT_STATUS_EMAIL_TRIGGER: Partial<Record<ShpOrderStatus, ShpEmailTemplateTrigger>> = {
  SHIPPED: 'REPLACEMENT_DISPATCHED',
  COMPLETED: 'REPLACEMENT_DELIVERED',
}

function holdAllMessage(outstanding: ShpOrderItem[]): string {
  const count = outstanding.length
  const noun = count === 1 ? '1 item is' : `${count} items are`
  // Latest known date first - that is the one the whole order has to wait for.
  const latest = outstanding
    .map((i) => i.preOrderDispatchDate)
    .filter((d): d is Date => d != null)
    .sort((a, b) => b.getTime() - a.getTime())[0]
  const when = latest
    ? `${count === 1 ? 'expected' : 'the last of them expected'} on ${latest.toLocaleDateString('en-GB')}`
    : 'with no expected date yet'
  return (
    `Your shop is set to hold the whole order until every item is in stock, so this one cannot be marked as dispatched yet. ` +
    `${noun} still on pre-order, ${when}. ` +
    `Once the stock has arrived, take those products off pre-order and try again - or change the mixed basket setting to offer split shipping.`
  )
}

export type ApplyOrderStatusResult =
  | { ok: true; changed: boolean }
  | { ok: false; status: number; error: string }

function formatAddress(address: { line1: string; line2?: string; city: string; postcode: string; country: string }): string {
  return [address.line1, address.line2, address.city, address.postcode, address.country].filter(Boolean).join(', ')
}

export type DispatchDetails = {
  trackingNumber: string
  carrier: string
  /** The one tracking link, where there is exactly one. */
  trackingUrl: string
  /** Every tracking link as ready-made markup, one per parcel. */
  trackingLinks: string
}

/**
 * The carrier, tracking numbers and tracking links to quote in a dispatch
 * email.
 *
 * An order can have gone out in several parcels, and the customer being told
 * the whole order is dispatched wants every number, not the first one recorded
 * - so the distinct values are joined. Parcels with nothing recorded against
 * them simply contribute nothing; an order dispatched by hand with nothing at
 * all comes back with empty strings, and the template's `{{#if}}` drops the
 * line rather than printing "Tracking number:" followed by a blank.
 *
 * Links are the awkward one, because a single `{{trackingUrl}}` in somebody's
 * own wording is one anchor and three parcels are three. So both are offered:
 * `trackingUrl` is filled in ONLY when there is exactly one link, which is the
 * ordinary case and the only case where a lone anchor cannot point at the wrong
 * parcel, and `trackingLinks` is a block covering however many there are. The
 * default wording uses the block.
 */
export function dispatchDetails(
  shipments: Array<{ trackingNumber: string | null; trackingUrl?: string | null; carrier: string | null }>,
): DispatchDetails {
  const unique = (values: Array<string | null>): string[] =>
    [...new Set(values.map((v) => v?.trim() ?? '').filter(Boolean))]

  // Kept as pairs so a parcel's link can be labelled with its own number - two
  // bare "Track your parcel" links one under the other are no use to anybody.
  const parcels: Array<{ url: string; label: string }> = []
  for (const shipment of shipments) {
    const url = safeTrackingUrl(shipment.trackingUrl ?? null)
    if (!url || parcels.some((p) => p.url === url)) continue
    const number = shipment.trackingNumber?.trim() ?? ''
    parcels.push({ url, label: number ? `Track ${number}` : 'Track your parcel' })
  }

  // Escaped here because the value goes into the body unescaped - it is markup
  // this module assembled, and a tracking number is typed by a person.
  const trackingLinks = parcels.length === 0
    ? ''
    : parcels
        .map((p) => `<p style="margin:0 0 8px;"><a href="${escapeHtml(p.url)}">${escapeHtml(p.label)}</a></p>`)
        .join('')

  return {
    trackingNumber: unique(shipments.map((s) => s.trackingNumber)).join(', '),
    carrier: unique(shipments.map((s) => s.carrier)).join(', '),
    trackingUrl: parcels.length === 1 ? (parcels[0]?.url ?? '') : '',
    trackingLinks,
  }
}

/**
 * The merge values a customer's order email carries.
 *
 * A status email used to carry three values - the customer's name, the order
 * number and the shop's. Any owner who put the order's contents, its total or
 * the delivery address into their own wording got a blank where each one
 * should have been, because an unknown merge tag collapses to nothing rather
 * than complaining. They are all filled in here, so a dispatch notice can say
 * what is in the parcel and where it is going.
 *
 * Shared with the dispatch screen, which sends the same STATUS_SHIPPED wording
 * when one parcel covers the whole order - see lib/shipment-email.ts. Two
 * copies of this list would drift, and the owner editing the template would
 * find half their merge tags blank on one of the two paths.
 */
export async function orderStatusEmailVars(
  order: ShpOrder,
  config: ShpConfig,
  dispatch: DispatchDetails,
): Promise<Record<string, string>> {
  const items = await getOrderItems(order.id)

  return {
    orderNumber: order.orderNumber,
    customerName: order.customerName,
    customerEmail: order.customerEmail,
    orderTotal: formatMoney(order.total, config.currencySymbol),
    orderItems: await renderOrderItemsEmailTable(items, config),
    shippingAddress: formatAddress(order.shippingAddress),
    trackingNumber: dispatch.trackingNumber,
    carrier: dispatch.carrier,
    trackingUrl: dispatch.trackingUrl,
    trackingLinks: dispatch.trackingLinks,
    hasTracking: dispatch.trackingNumber ? 'true' : 'false',
    hasCarrier: dispatch.carrier ? 'true' : 'false',
    hasTrackingUrl: dispatch.trackingUrl ? 'true' : 'false',
    hasTrackingLinks: dispatch.trackingLinks ? 'true' : 'false',
    ...customerReferenceVars(order, config),
    // The flag an owner wraps their "leave us a review" paragraph in, so an
    // order that went badly can be finished off without asking for stars.
    hasReviewRequest: order.askForReview ? 'true' : 'false',
    shopName: config.shopTitle || 'Shop',
    shopUrl: `${getSiteUrl()}/shop`,
  }
}

/** The statuses that say an order is still on its way to the customer. Moving
 *  a completed order to one of these by hand takes its delivered stamps off. */
const REOPENING_STATUSES: ReadonlySet<ShpOrderStatus> = new Set(['PENDING', 'PROCESSING', 'PREPARING', 'SHIPPED'])

const NO_DELIVERY_VARS: Record<string, string> ={ deliveredOn: '', hasDeliveredOn: 'false', signedBy: '', hasSignedBy: 'false' }

/**
 * When the courier says it landed, and who took it in.
 *
 * The wording reads "the last of it on {{deliveredOn}}", which is only true
 * once every parcel has landed. The courier's completion guarantees that; a
 * completion by hand does not - it can come before any parcel is in, or with
 * one in and two still on the van - so there the date and signature go only
 * when every parcel is delivered, and otherwise the sentence drops out rather
 * than quoting an earlier parcel's day as the last.
 */
async function deliveryVars(order: ShpOrder, byHand: boolean): Promise<Record<string, string>> {
  if (byHand && !await allShipmentsDelivered(order.id).catch(() => false)) return NO_DELIVERY_VARS
  return replacementDeliveryVars(order)
}

/**
 * Records whatever is still outstanding on an order as one parcel, for a move
 * (SHIPPED, COMPLETED) that says it has all gone. No courier details: they
 * belong to a parcel somebody actually packed, and this is an accounting entry
 * for whatever was left. An owner with a tracking number to quote records the
 * parcel on the dispatch screen instead, and the emails read them back off
 * there. It goes through createShipment, the one place a pre-order line's
 * stock comes off. Nothing outstanding, nothing recorded.
 */
async function recordRemainingAsSent(orderId: string, note: string): Promise<void> {
  const summary = await getOrderDispatchSummary(orderId)
  const remaining = summary.lines
    .filter((l) => l.outstandingQty > 0)
    .map((l) => ({ orderItemId: l.orderItemId, quantity: l.outstandingQty }))
  if (remaining.length === 0) return
  const recorded = await createShipment({ orderId, items: remaining, notes: note })
  if (!recorded.ok) {
    console.error('[shop] could not record the implicit shipment for order', orderId, recorded.error)
  }
}

export async function applyOrderStatusChange({ orderId, status, sendEmail, emailOnlyIfChanged, byHand, actorId, courierDelivered }: {
  orderId: string
  status: ShpOrderStatus
  sendEmail?: boolean
  /** For callers that are not a person pressing a button. An owner re-sending
   *  a status gets the email again because they asked for it; the delivery
   *  poller and a customer's open order page can reach the same completion
   *  moments apart, and only the one that actually moved the order should
   *  tell the customer about it. */
  emailOnlyIfChanged?: boolean
  /** The owner picking this status off the menu - the single order screen or
   *  the bulk bar. Only then are the money rules in lib/order-status-money.ts
   *  applied: a paid order cannot be cancelled, or called refunded, without
   *  the money going back through Refund. The other callers move an order for
   *  reasons of their own and are left alone. */
  byHand?: boolean
  /** Who pressed the button, for the activity line. Absent for the system. */
  actorId?: string | null
  /** The courier's tracking finished this order off: the last parcel has just
   *  landed (lib/order-auto-complete.ts). A COMPLETED email then goes as
   *  ORDER_DELIVERED - "everything has been delivered" is the news, and the
   *  same moment must not send two emails. Same invoice, same instructions.
   *  A replacement keeps its own REPLACEMENT_DELIVERED. A shop can ask for
   *  every other completion to send ORDER_DELIVERED too (completedOrderEmail
   *  in lib/config.ts); without it they send STATUS_COMPLETED. */
  courierDelivered?: boolean
}): Promise<ApplyOrderStatusResult> {
  const order = await getOrderById(orderId)
  if (!order) return { ok: false, status: 404, error: 'Order not found' }

  if (byHand && order.status !== status) {
    const refusal = statusChangeRefusal(order, await getOrderItems(orderId), status)
    if (refusal) return { ok: false, status: 409, error: refusal }
  }

  const config = await getShopConfigCached()

  // HOLD_ALL is a dispatch policy, not a checkout restriction - a mixed basket
  // is always purchasable (see the note in the payment-intent route). The policy
  // bites here instead: the whole order goes out in one piece, so it cannot be
  // marked dispatched while any pre-order line is still waiting on stock.
  // PROMPT_SPLIT means the opposite by design, so it never refuses.
  if (status === 'SHIPPED' && config.preOrderMixedCartBehaviour === 'HOLD_ALL') {
    const outstanding = await outstandingPreOrderItems(await getOrderItems(orderId))
    if (outstanding.length > 0) return { ok: false, status: 409, error: holdAllMessage(outstanding) }
  }

  const changed = await updateOrderStatus(orderId, status)

  // Everything below is a once-per-transition side effect, so it hangs off
  // `changed`. Re-sending a status the order already has must be a no-op:
  // SHIPPED -> COMPLETED -> SHIPPED used to decrement the pre-order stock a
  // second time, and decrementStockOnShip clamps at zero rather than erroring,
  // so the shop silently undercounted.
  if (changed) {
    // Work starting on a paid order is a milestone the owner looks for on the
    // order's timeline, and with the customer email switched off nothing else
    // would record it. Best-effort: the move has happened either way.
    if (order.status === 'PROCESSING' && status === 'PREPARING') {
      await addOrderNote(orderId, 'Order moved from Processing to Preparing.', true, actorId ?? null).catch((err) => {
        console.error('[shop] could not note the move to Preparing on order', orderId, err)
      })
    }

    // Somebody taking a completed order back to an open status is saying it has
    // not all arrived. The parcels' "delivered" stamps go with it: left in
    // place, the hourly job's leftovers sweep (listOrdersAwaitingCompletion)
    // finds an open order whose every parcel is delivered and completes it
    // again within the hour, however often it is moved back (order DW000322).
    // A parcel still on a polled tracking link is read again on the next run,
    // so one the courier really has delivered is stamped again from its page.
    if (byHand && order.status === 'COMPLETED' && REOPENING_STATUSES.has(status)) {
      const reopened = await reopenOrderDeliveries(orderId).catch((err: unknown) => {
        console.error('[shop] could not take the delivered stamps off order', orderId, err)
        return 0
      })
      if (reopened > 0) {
        const parcels = reopened === 1 ? 'its parcel is' : `${reopened} parcels are`
        await addOrderNote(orderId, `Order moved back from Completed, so ${parcels} no longer marked delivered.`, true, actorId ?? null).catch((err) => {
          console.error('[shop] could not note the reopened delivery on order', orderId, err)
        })
      }
    }

    // Pre-order items: stock decrements on ship, not on purchase (addendum B.4).
    //
    // That decrement lives in createShipment, so it happens per parcel rather
    // than all at once. An owner who never touches the dispatch screen and simply
    // flips the order to SHIPPED still has to end up with correct stock, so this
    // records an implicit shipment covering whatever is still outstanding - which
    // routes back through the one decrement path instead of being a second one.
    //
    // Anything already dispatched is excluded by outstandingQty, so a partly
    // dispatched order that is then flipped to SHIPPED decrements only the
    // remainder. If nothing is outstanding there is no parcel to record.
    //
    // COMPLETED does the same, further down, once the customer has been told.
    if (status === 'SHIPPED') {
      await recordRemainingAsSent(orderId, 'Recorded automatically when the order was marked as dispatched.')
    }

    // Cancelling hands the pre-order allocation back, so the slot can be sold
    // again instead of being held by an order that is never going to happen.
    //
    // Stock is not touched here. It follows the money: a normal line's units
    // go back on the shelf when their refund is recorded (lib/db/order-stock.ts),
    // an unpaid order never took any, and a cancellation somebody approved while
    // its refund failed gives the units back when the refund is retried.
    if (status === 'CANCELLED') {
      await releasePreOrderAllocationForOrder(orderId)
    }

    // Invoicing, when the shop has asked for it on this particular transition.
    // Hangs off `changed` with everything else here, so an order flipped back
    // and forth cannot be invoiced twice - and the unique index behind
    // issueInvoiceForOrder makes that true even if it were called twice anyway.
    //
    // A refusal is logged and nothing more: the status change has happened, the
    // customer has been emailed, and rolling all that back because the paperwork
    // would not raise would be a worse outcome than an invoice raised by hand.
    const invoiceTrigger: InvoiceTrigger | null =
      status === 'SHIPPED' ? 'DISPATCHED' : status === 'COMPLETED' ? 'COMPLETED' : null
    // A free replacement raises no invoice. There is no money in it, and a shop
    // set to invoice on dispatch would otherwise send a customer a £0 invoice
    // for a part it sent to put its own mistake right - which reads as a bill.
    // A replacement somebody was CHARGED for is an ordinary sale of a spare and
    // is invoiced like one, which is why this tests the money and not the kind.
    const worthInvoicing = order.kind !== 'REPLACEMENT' || Number(order.total) > 0
    if (invoiceTrigger && worthInvoicing && shouldIssueOn(config, invoiceTrigger, order)) {
      const invoiced = await issueInvoiceForOrder(orderId, { trigger: invoiceTrigger, issuedBy: 'AUTO' })
      if (!invoiced.ok) console.error('[shop] could not invoice order', orderId, invoiced.error)
    }
  }

  if (sendEmail && (changed || !emailOnlyIfChanged)) {
    // Any other completion - the owner picking Completed, mostly - on a shop
    // that has asked for "Order delivered" to go then instead of "Order
    // completed" (completedOrderEmail in lib/config.ts). Same email, same
    // invoice, same instructions as the courier's own completion.
    const deliveredByHand = order.kind !== 'REPLACEMENT'
      && status === 'COMPLETED'
      && !courierDelivered
      && config.completedOrderEmail === 'delivered'
    const trigger = order.kind === 'REPLACEMENT'
      ? REPLACEMENT_STATUS_EMAIL_TRIGGER[status]
      : (courierDelivered || deliveredByHand) && status === 'COMPLETED'
        ? 'ORDER_DELIVERED'
        : STATUS_EMAIL_TRIGGER[status]
    // Never a second copy. An order lib/delivered-email.ts has already told
    // (every parcel in while it sat on hold, say) is told nothing more when it
    // is finished off. Only on the move itself: an owner re-sending the status
    // to an order already completed gets the email because they asked for it,
    // as every other re-send does.
    //
    // The courier's own completion is held to the same rule. An order moved
    // back from Completed by hand and then finished off again by the tracking
    // job is a delivery the customer has already heard about, and was sent a
    // second "has been delivered" for it (order DW000322).
    const alreadyTold = (deliveredByHand || (courierDelivered && order.kind !== 'REPLACEMENT' && status === 'COMPLETED'))
      && changed && await orderToldDelivered(orderId).catch((err: unknown) => {
      // Unreadable is treated as told: a missing email is a phone call, a
      // duplicate invoice is a complaint.
      console.error('[shop] could not read whether order', orderId, 'was told it was delivered', err)
      return true
    })
    if (trigger && !alreadyTold) {
      // The invoice travels with the completion email, which is the one message
      // in the order's life a customer files rather than reads. It is looked up
      // after the block above rather than before, so an order invoiced on this
      // very transition sends the invoice it has just been given rather than
      // the nothing it had a moment earlier.
      //
      // COMPLETED only. An invoice on the despatch note would be the same
      // document sent twice for shops that invoice on despatch and complete
      // afterwards, and the shopper reading "your order is on its way" is not
      // filing paperwork yet.
      const invoice = status === 'COMPLETED' ? await invoiceEmailAttachment(orderId, config) : null

      // Whatever other modules want to send with this one - the instructions
      // for what was bought, on the completion email - plus the merge values
      // that let the owner's wording say so. See lib/order-email-attachments.ts.
      const extra = await gatherOrderEmailAttachments(trigger, order)
      const attachments = [...(invoice ? [invoice] : []), ...extra.attachments]

      // The parcels' own numbers, read back off the order rather than taken
      // from the argument, so the email quotes everything that has gone out
      // and not merely whatever was typed into this one change. Only gathered
      // on a dispatch: no other status has anything to say about parcels.
      const shipments = status === 'SHIPPED' ? await getShipmentsForOrder(orderId).catch(() => []) : []
      const dispatch: DispatchDetails = status === 'SHIPPED'
        ? dispatchDetails(shipments)
        : { trackingNumber: '', carrier: '', trackingUrl: '', trackingLinks: '' }

      await notifyOrderCustomer(
        trigger,
        order,
        {
          ...await orderStatusEmailVars(order, config, dispatch),
          ...dispatchDeliveryVars(shipments, deliveryHoursFromConfig(config)),
          ...extra.vars,
          // Only the replacement wording asks for these, and the parent's number
          // is the one the customer actually recognises - the replacement's own
          // is one they have never seen.
          ...await parentOrderVars(order),
          // When the courier says it landed, and who took it in. Only worth the
          // read on the message that is about the delivery.
          ...(trigger === 'REPLACEMENT_DELIVERED' || trigger === 'ORDER_DELIVERED' ? await deliveryVars(order, deliveredByHand) : {}),
        },
        attachments.length ? { attachments } : undefined,
      )
    }
  }

  // Told last, after the invoice and the customer's email, and only for the move
  // that actually happened: another module's follow-up (purchasing closing off a
  // supplier's bill, say) must never be able to cost the customer either. The
  // hook catches everything itself.
  if (changed && status === 'COMPLETED') {
    // Marking an order complete says the goods have gone, so whatever no
    // parcel was recorded for is recorded now, exactly as the move to SHIPPED
    // does. Without it an order taken straight from Preparing to Completed -
    // collected, delivered by hand, sent by the supplier - kept its units on
    // the books as still to send, and a pre-order line on it never took its
    // stock off, because that only happens when a parcel goes out.
    //
    // After the customer's email rather than with the SHIPPED one above: the
    // completion email decides whether to quote a delivery day from whether
    // every parcel is in (deliveryVars), and an accounting parcel with no
    // courier is never "in". Recording it first would quietly take the day
    // out of an email that had every right to it. Before the completion hook,
    // so another module finishing the order off sees it fully sent.
    //
    // Best-effort, like everything after the move: the order is completed
    // either way, and a parcel that could not be written is a line in the log
    // and a "still to go" figure, not a reason to tell the owner it failed.
    await recordRemainingAsSent(orderId, 'Recorded automatically when the order was marked as complete.').catch((err: unknown) => {
      console.error('[shop] could not record the implicit shipment for completed order', orderId, err)
    })
    await notifyOrderCompleted({ orderId, orderNumber: order.orderNumber })
  }

  return { ok: true, changed }
}
