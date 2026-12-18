import { getShopConfigCached, type ShpConfig } from '@/modules/shop/lib/config'
import { claimSlotNotification, claimTrackingNotification, getOrderDispatchSummary, recordConsignment, recordPendingParcelLinks, setSlotNotification } from '@/modules/shop/lib/db/shipments'
import { courierForShipment } from '@/modules/shop/lib/courier-faqs'
import { resolveDpdConsignmentLinks } from '@/modules/shop/lib/tracking/dpd-consignment'
import { applyOrderStatusChange } from '@/modules/shop/lib/order-status'
import { hasFollowableTracking, sendTrackingAddedEmail } from '@/modules/shop/lib/tracking-added-email'
import { sendDeliveryDayEmail, sendDeliverySlotEmail } from '@/modules/shop/lib/delivery-slot-email'
import { deliveryBookingForShipment, deliveryHoursFromConfig, isDeliveryDate, nowInTimezone, toldWindowKey, type DeliveryHours } from '@/modules/shop/lib/delivery-slot'
import { currentDelay } from '@/modules/shop/lib/delivery-delay'
import { sendDeliveryNewDateEmail } from '@/modules/shop/lib/delivery-delay-email'
import { getSiteTimezone } from '@/lib/config/timezone.server'
import { DPD_FOLLOW_LINK_EXAMPLE, dpdFollowLink, dpdFollowLinkCode } from '@/modules/shop/lib/tracking/dpd-follow-link'
import { LINK_ONLY, isLinkOnlySource, type LinkOnlySource } from '@/modules/shop/lib/tracking/link-only'
import { parcelCourierTimesEmailable } from '@/modules/shop/lib/tracking/provisional-window'
import type { ShpOrderStatus, ShpShipment, ShpShipmentWithItems } from '@/modules/shop/lib/types'

// What happens around recording a parcel, shared by the two things that record
// one: the order screen's dispatch route, and a despatch announced by another
// module from the supplier's own tracking (lib/despatch-observer.ts). Moved
// here from the route unchanged, so the two can never disagree about which
// link a DPD parcel keeps, when the customer is told about a window or about
// tracking that arrived late, or when the order's status follows its parcels.
//
// The three emails below say nothing for a quiet parcel (migration 068: one
// recorded from a supplier's tracking while the shop was set to "record
// only"), and take no once-only stamp for it either.

/** The courier's tracking is read from DPD, which is what makes its one
 *  tracking link the follow-my-parcel link and nothing else. */
export function courierTakesDpdLink(config: Pick<ShpConfig, 'deliveryCouriers'>, courierId: string | null): boolean {
  return config.deliveryCouriers.find((c) => c.id === courierId)?.trackingSource === 'dpd'
}

/** The courier's tracking is read from AIT Home Delivery, whose one link is
 *  the short aithd.com address - the code in it is the whole parcel to them. */
export function courierTakesAitLink(config: Pick<ShpConfig, 'deliveryCouriers'>, courierId: string | null): boolean {
  return courierLinkOnly(config, courierId) === 'ait'
}

/** The courier's tracking is read from a link-only source (AIT, Fieldly):
 *  their one link is the parcel, and there is no tracking number to keep. */
export function courierLinkOnly(config: Pick<ShpConfig, 'deliveryCouriers'>, courierId: string | null): LinkOnlySource | null {
  const source = config.deliveryCouriers.find((c) => c.id === courierId)?.trackingSource
  return isLinkOnlySource(source) ? source : null
}

export const WRONG_AIT_LINK = LINK_ONLY.ait.wrongLink

export const WRONG_DPD_LINK = `For DPD the tracking link has to be the follow-my-parcel link from their email, like ${DPD_FOLLOW_LINK_EXAMPLE}.`

export type TrackingLink = {
  trackingUrl: string | null
  trackingShortCode: string | null
  /** Present, and null, only on a link-only courier (AIT, Fieldly): they take
   *  no tracking number, so one sent anyway (by an older form, a script, a
   *  supplier's announcement) is cleared rather than stored where the edit form can no longer show it. */
  trackingNumber?: null
}

/**
 * The one tracking link, checked against the courier it went with.
 *
 * On a DPD courier it must be the follow-my-parcel link: that is the link whose
 * code opens their full feed, and it is the only DPD link a customer can follow
 * without a parcel number to hand. Anything else is refused here rather than
 * saved and quietly never read. It is stored in one canonical shape, with its
 * code alongside for the tracking check.
 *
 * Any other courier takes any web address, as it always has, and carries no
 * code - a code left over from when the parcel was down as DPD would have the
 * tracking check asking DPD about somebody else's van.
 */
export function trackingLinkFor(
  config: Pick<ShpConfig, 'deliveryCouriers'>,
  courierId: string | null,
  trackingUrl: string | null,
): { ok: true; link: TrackingLink } | { ok: false; error: string } {
  // AIT and Fieldly: their link and nothing else, kept in one canonical shape,
  // and no tracking number. No code is stored beside the link - the reader
  // takes it back out, and a code column holding something that is not a DPD
  // code would be read as one.
  const linkOnly = courierLinkOnly(config, courierId)
  if (linkOnly) {
    if (!trackingUrl) return { ok: true, link: { trackingUrl: null, trackingShortCode: null, trackingNumber: null } }
    const canonical = LINK_ONLY[linkOnly].canonical(trackingUrl)
    if (!canonical) return { ok: false, error: LINK_ONLY[linkOnly].wrongLink }
    return { ok: true, link: { trackingUrl: canonical, trackingShortCode: null, trackingNumber: null } }
  }
  if (!trackingUrl) return { ok: true, link: { trackingUrl: null, trackingShortCode: null } }
  if (!courierTakesDpdLink(config, courierId)) return { ok: true, link: { trackingUrl, trackingShortCode: null } }
  const code = dpdFollowLinkCode(trackingUrl)
  if (!code) return { ok: false, error: WRONG_DPD_LINK }
  return { ok: true, link: { trackingUrl: dpdFollowLink(code), trackingShortCode: code } }
}

/** What a follow-up email came to: true it went, false there was nothing to
 *  send, 'failed' it was tried and the email service refused it - the order's
 *  activity then carries the failed email, still trying on its own
 *  (lib/order-email-retry.ts). Never reported as told. */
export type FollowUpEmail = boolean | 'failed'

/**
 * Tell the customer their delivery window, if this save is the moment it became
 * knowable and nobody has been told yet - or if it CHANGED the window they
 * were told.
 *
 * A day on its own is not enough: "your delivery is confirmed" with no window
 * in it is the dispatch note again, and the second email is only worth sending
 * because it carries something the first one could not.
 *
 * The claim is taken BEFORE the send and never given back. A mail server that
 * refuses the message has not made the parcel undelivered, and retrying it on
 * the owner's next save would land a second copy in front of a customer who
 * already had the first.
 *
 * A window that has moved is different news. A customer told Monday 08:15 to
 * 10:15 whose courier has rebooked them for the afternoon has to hear it. The
 * window being saved is judged against the one the email actually carried
 * (slotNotifiedWindow, migration 072) - not against the parcel a moment ago,
 * which the courier's own tracking may have moved since the email went, making
 * a rebooked window look like no news. A parcel told before that record
 * existed falls back to `before`. A save that leaves the day and times as the
 * customer was told them - a note, a tracking link - sends nothing.
 */
export async function maybeSendSlotEmail(
  orderId: string,
  shipment: ShpShipmentWithItems,
  wanted: boolean,
  before?: ShpShipmentWithItems,
): Promise<FollowUpEmail> {
  if (!wanted || shipment.quietCustomerEmails) return false
  if (!shipment.deliveryDate) return false
  const timezone = await getSiteTimezone()
  const typed = Boolean(shipment.deliverySlotStart && shipment.deliverySlotEnd)
  // A courier whose tracking page shows a holding window (AIT) has only typed
  // times emailed - by hand, or read out of their own email - never the
  // page's (lib/tracking/provisional-window.ts).
  const config = await getShopConfigCached()
  const courierTimes = parcelCourierTimesEmailable(config, shipment)
  const hours = deliveryHoursFromConfig(config)
  // A window the courier's own tracking moved after the email went - nothing
  // typed by hand, the courier's times for the parcel's own day - is news too
  // (order DW000219, a live ETA that shifted overnight). Only once told: the
  // first courier window is maybeSendCarrierWindowEmail's to send, and a
  // courier window for any other day is not this parcel's booking.
  if (!typed && (!courierTimes || !shipment.slotNotifiedAt
    || deliveryBookingForShipment(shipment, timezone).date !== shipment.deliveryDate)) return false
  if (shipment.slotNotifiedAt) {
    if (!windowMovedSinceTold(shipment, before, timezone, { courierTimes, hours })) return false
    await setSlotNotification(shipment.id, orderId, true)
  } else if (!(await claimSlotNotification(shipment.id, orderId))) {
    return false
  }

  try {
    await sendDeliverySlotEmail({ orderId, shipmentId: shipment.id, timezone })
  } catch (error) {
    console.error('[shop] delivery slot email failed', error)
    return 'failed'
  }
  return true
}

/** How a window is read for comparing with what the customer was told: with
 *  or without the courier's own times, and trimmed to the shop's delivery
 *  hours - the hours are required, because the record of what went
 *  (toldWindowKey) is the trimmed window, and an untrimmed reading would
 *  "move" on every save. */
export type WindowReading = { courierTimes: boolean; hours: DeliveryHours | null }

/** Whether the window on the parcel now is not the one the customer was last
 *  emailed. Judged against the record of what went (migration 072); for a
 *  parcel told before that record, against `before`, and with neither, no. */
export function windowMovedSinceTold(
  after: ShpShipmentWithItems,
  before: ShpShipmentWithItems | undefined,
  timezone: string,
  options: WindowReading,
): boolean {
  if (after.slotNotifiedWindow) {
    const now = toldWindowKey(deliveryBookingForShipment(after, timezone, options))
    return Boolean(now) && now !== after.slotNotifiedWindow
  }
  return before ? bookingMoved(before, after, timezone, options) : false
}

/** Whether the day or window the customer would read off the parcel differs
 *  between two versions of it. Read through deliveryBookingForShipment, so a
 *  window typed over the courier's own counts as a change only when the times
 *  actually differ from the ones the courier gave. */
export function bookingMoved(
  before: ShpShipmentWithItems,
  after: ShpShipmentWithItems,
  timezone: string,
  options: WindowReading,
): boolean {
  const was = deliveryBookingForShipment(before, timezone, options)
  const now = deliveryBookingForShipment(after, timezone, options)
  return was.date !== now.date || was.slotStart !== now.slotStart || was.slotEnd !== now.slotEnd
}

/**
 * Tell the customer the day, when this save booked one and there is no window
 * on it yet.
 *
 * The window email above is the one that matters, and once it has gone this
 * stays quiet: that email already named the day, and moving a day after a
 * window was confirmed is a rebooking, not a booking. Before then the day is
 * news whenever it is new or has moved, so there is no once-only stamp here -
 * a customer told Tuesday who is now getting Thursday has to hear it. The
 * price is that correcting a day typed wrong sends the right one, which is the
 * correction the customer needed anyway.
 *
 * A day recorded at dispatch is not sent from here: the dispatch note carries
 * it (see dispatchDeliveryVars).
 *
 * `rebooking` is staff saving a new day by hand, with the box ticked, on a
 * parcel whose window was already told. That email named a day that no longer
 * stands, and waiting for the courier's new window left the customer holding
 * the wrong day (order DW000285, 19 November 2026: told Friday by 17:00,
 * rebooked for the following Thursday with no times, no way to email). The day
 * email goes; the told window is left as it was, so the courier's window for
 * the new day still counts as a moved day and is emailed when it comes
 * (maybeSendMovedDayEmail). Automatic paths do not pass it.
 */
export async function maybeSendDayEmail(
  orderId: string,
  before: ShpShipmentWithItems,
  after: ShpShipmentWithItems,
  wanted: boolean,
  options: { rebooking?: boolean } = {},
): Promise<FollowUpEmail> {
  if (!wanted || after.quietCustomerEmails) return false
  if (!isDeliveryDate(after.deliveryDate)) return false
  if (after.deliveryDate === before.deliveryDate) return false
  if (after.deliverySlotStart && after.deliverySlotEnd) return false
  if (after.slotNotifiedAt && !(options.rebooking && toldDay(after) !== after.deliveryDate)) return false

  try {
    await sendDeliveryDayEmail({ orderId, shipmentId: after.id })
  } catch (error) {
    console.error('[shop] delivery day email failed', error)
    return 'failed'
  }
  return true
}

/** The day the customer was last emailed for this parcel: the told window's
 *  day where recorded (migration 072), otherwise null - an older parcel whose
 *  day just changed was told a different one, since the save moved it. */
function toldDay(parcel: ShpShipmentWithItems): string | null {
  return parcel.slotNotifiedWindow ? parcel.slotNotifiedWindow.slice(0, 10) : null
}

/**
 * A save that gave a delayed parcel its new day (migration 070), from the
 * order screen or from a supplier's own tracking.
 *
 * "Delayed" is judged as the customer was being told it BEFORE the save
 * (currentDelay), not off the stored column: a delay the courier's later
 * booking already answered has already been told, by the window email, and
 * treating it as open here would tell them again.
 *
 * When it is one, the window email's stamp is let go - it belonged to the
 * window that fell through - and the 'new date' email goes in place of the
 * plain day and window ones, which would read as though nothing had gone
 * wrong. Where the new window came with the day, the email carries it and the
 * stamp is taken back, so the window email does not follow with the same news.
 *
 * Null when this save was not that, and the caller's usual emails apply;
 * otherwise whether the email went.
 */
export async function newDayAfterDelay(
  orderId: string,
  before: ShpShipmentWithItems,
  after: ShpShipmentWithItems,
  wanted: boolean,
): Promise<boolean | null> {
  if (!after.deliveryDate || after.deliveryDate === before.deliveryDate) return null
  // Still open after the save: the day was not after the missed one, so it
  // answered nothing (see updateShipmentDetails).
  if (after.deliveryDelay) return null
  const timezone = await getSiteTimezone()
  const today = nowInTimezone(new Date(), timezone).date
  if (!currentDelay(before, deliveryBookingForShipment(before, timezone).date, today)) return null

  const telling = wanted && !after.quietCustomerEmails
  await setSlotNotification(after.id, orderId, telling && Boolean(after.deliverySlotStart && after.deliverySlotEnd))
  if (!telling) return false
  try {
    return await sendDeliveryNewDateEmail({ orderId, shipmentId: after.id })
  } catch (error) {
    console.error('[shop] delivery new-date email failed', error)
    return false
  }
}

/**
 * Tell the customer the tracking, if this save is the moment it appeared.
 *
 * The test is that the parcel GAINED something followable. A parcel dispatched
 * with its number already on it carried that number in its dispatch note, and a
 * second email repeating it is noise; a parcel that went out with nothing had a
 * dispatch note saying the goods had left and giving no way of following them,
 * which is the gap this closes.
 *
 * A courier name alone is not tracking - it is who has the box - so changing
 * "DPD" to "DPD Local" sends nothing. See hasFollowableTracking.
 *
 * The claim is taken BEFORE the send and never given back, exactly as the
 * window email's is: a mail server refusing the message has not un-tracked the
 * parcel, and retrying on the owner's next save - usually a typo correction -
 * would land a second copy in front of somebody who already had the first.
 */
export async function maybeSendTrackingEmail(
  orderId: string,
  before: ShpShipmentWithItems,
  after: ShpShipmentWithItems,
  wanted: boolean,
): Promise<FollowUpEmail> {
  if (!wanted || after.quietCustomerEmails) return false
  if (hasFollowableTracking(before)) return false
  if (!hasFollowableTracking(after)) return false
  if (after.trackingNotifiedAt) return false
  if (!(await claimTrackingNotification(after.id, orderId))) return false

  try {
    await sendTrackingAddedEmail({ orderId, shipmentId: after.id })
  } catch (error) {
    console.error('[shop] tracking email failed', error)
    return 'failed'
  }
  return true
}

/**
 * Keep the order's status in step with its parcels.
 *
 * The status and the dispatch record are two separate things an owner sets, and
 * the customer's order page reads its headline off the status. Recording every
 * parcel without also changing the dropdown left a replacement whose customer
 * had been emailed "on its way" looking at a page that said "Being prepared".
 * So the last parcel moves a PROCESSING order on to SHIPPED, and undoing a
 * parcel moves a SHIPPED order that is no longer fully dispatched back again.
 *
 * Only PROCESSING, PREPARING and SHIPPED are touched. PENDING has not been paid for, ON_HOLD
 * was put there by somebody on purpose, and COMPLETED and the refunded and
 * cancelled states say something a parcel record has no business overruling.
 *
 * It goes through applyOrderStatusChange so invoicing on dispatch and the
 * pre-order rules behave exactly as they do from the dropdown. No email: the
 * dispatch note is this route's to send, and an undo is not news to a customer.
 * A refusal is logged and stepped over - the parcel is recorded either way, and
 * the dropdown is still there.
 */
export async function followDispatchWithStatus(
  orderId: string,
  statusBefore: ShpOrderStatus,
  change: 'recorded' | 'undone',
): Promise<void> {
  const wanted: { from: ShpOrderStatus; to: ShpOrderStatus } = change === 'recorded'
    ? { from: 'PROCESSING', to: 'SHIPPED' }
    : { from: 'SHIPPED', to: 'PROCESSING' }
  // An order the supplier has been sent a purchase order for is PREPARING and
  // goes out the same way a PROCESSING one does.
  const fromStatus = change === 'recorded' && statusBefore === 'PREPARING' ? 'PREPARING' : wanted.from
  if (statusBefore !== fromStatus) return

  try {
    const { fullyDispatched } = await getOrderDispatchSummary(orderId)
    if (fullyDispatched !== (change === 'recorded')) return

    const result = await applyOrderStatusChange({ orderId, status: wanted.to, sendEmail: false })
    if (!result.ok) console.warn(`[shop] dispatch could not move order ${orderId} to ${wanted.to}: ${result.error}`)
  } catch (error) {
    console.error('[shop] dispatch status follow-up failed', orderId, error)
  }
}

/** How long a supplier's announcement waits on DPD to count the boxes before
 *  the dispatch note goes without the count. It runs inside the inbox's few
 *  seconds for the email, and the tracking check counts them later anyway. */
const COUNT_BOXES_BUDGET_MS = 2500

/**
 * Count the boxes of a DPD parcel just recorded from a supplier's announcement,
 * so the dispatch note can say "it is coming in 4 parcels" (migration 074).
 *
 * The order screen's dispatch does this itself, before saving. Here the parcel
 * is already saved and the clock is somebody else's, so it is given a couple of
 * seconds and no more; a miss costs the count in this one email, and the
 * tracking check finds the boxes on its first look.
 */
export async function countDpdBoxes(orderId: string, shipment: ShpShipment): Promise<void> {
  if (shipment.consignmentParcels !== null) return
  if (!shipment.trackingShortCode && !shipment.trackingUrl && !shipment.trackingNumber) return
  const config = await getShopConfigCached()
  if (courierForShipment(config, shipment)?.trackingSource !== 'dpd') return

  const counted = resolveDpdConsignmentLinks({
    mainCode: shipment.trackingShortCode,
    trackingUrl: shipment.trackingUrl,
    parcelNumber: shipment.trackingNumber,
    labelDate: shipment.shippedAt,
    existing: { number: null, parcels: null },
    restart: true,
    extraLinks: [],
  }).then(async (resolved) => {
    if (resolved.ok && resolved.consignment) await recordConsignment(shipment.id, resolved.consignment, orderId)
    if (resolved.ok && resolved.pending.length > 0) await recordPendingParcelLinks(shipment.id, resolved.pending)
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const outOfTime = new Promise<void>((resolve) => { timer = setTimeout(resolve, COUNT_BOXES_BUDGET_MS) })
  try {
    await Promise.race([counted, outOfTime])
  } catch (error) {
    console.error('[shop] counting DPD parcels failed', orderId, error)
  } finally {
    clearTimeout(timer)
  }
}
