import {
  deliveryBookingForShipment,
  deliveryHoursFromConfig,
  deliveryProgress,
  formatDeliveryDayRelative,
  formatClockTime,
  formatDeliveryWindowSpoken,
  nowInTimezone,
  slotTimeFromInstant,
  type DeliveryProgress,
} from '@/modules/shop/lib/delivery-slot'
import { boxesStillToCome } from '@/modules/shop/lib/consignment-parcels'
import { courierContactFor, type CourierContact } from '@/modules/shop/lib/courier-contact'
import { courierForShipment, courierWillRebook, customerMaySeeTracking, faqsForShipment, type ShpCourier } from '@/modules/shop/lib/courier-faqs'
import { courierAloneSaysArrived, failedReason, stageMeaning } from '@/modules/shop/lib/tracking/stage-meaning'
import { safeTrackingUrl } from '@/modules/shop/lib/tracking-url'
import { liveProgress, type LiveProgress } from '@/modules/shop/lib/tracking/live-line'
import type { TrackingEvent } from '@/modules/shop/lib/tracking/reading'
import { telHref, type CarrierDetails } from '@/modules/shop/lib/tracking/carrier-details'
import type { ShpConfig } from '@/modules/shop/lib/config'
import type { ShpDeliveryDelay, ShpShipmentWithItems } from '@/modules/shop/lib/types'
import { currentDelay, delayIsNewerThanStage, delayNoteForCustomer } from '@/modules/shop/lib/delivery-delay'

// What the customer's order page needs to know about the deliveries booked on
// it: which parcel is coming when, what to call the courier, whether they may
// be handed its tracking page, and what to answer about it.
//
// One place, because three surfaces ask the same questions - the parcels card,
// the progress rail and the delivery questions - and a rail that disagrees with
// the card underneath it about which day the van is coming is worse than either
// on its own.

export type ParcelDelivery = {
  shipmentId: string
  /** The booked day as the database holds it, 'YYYY-MM-DD'. Kept alongside the
   *  worded version because this is the one that SORTS: 'Tuesday 8th of
   *  September' compares as a weekday name, which would order a set of parcels
   *  alphabetically by day of the week. */
  date: string
  /** 'tomorrow', 'Thursday', or 'Tuesday 8th of September' once it is far
   *  enough out to need the date. Relative because this is only ever rendered
   *  on request - an EMAIL must use the absolute form, since "tomorrow" is
   *  wrong by breakfast. */
  day: string
  /** 'between 10am and 1pm', or '' until the courier confirms one. */
  window: string
  /** The start and end of the window, for the van on the rail. */
  slotStart: string | null
  slotEnd: string | null
  /** Where the clock has got to across the booked window. */
  progress: DeliveryProgress | null
  /** The courier's own tracking says a van is out with it. Beats the clock,
   *  which only ever knew what was BOOKED - a delivery can run early, run late,
   *  or not happen at all, and the courier is the one who knows. */
  outForDelivery: boolean
  /** The courier says it has arrived. Again, better evidence than the window
   *  having elapsed. */
  arrived: boolean
  /** The courier tried and could not deliver it. Nothing else about the day
   *  stands once this is true: not the window, not the van, not "out for
   *  delivery". Cleared by the courier moving it on again - a new day booked
   *  reads as a new stage, and this goes back to false by itself. */
  failed: boolean
  /** How to get a failed delivery booked in again, where that is the courier's
   *  job rather than the shop's. Null unless `failed`. */
  rearrange: DeliveryRearrange | null
  /** The customer has to contact the courier to arrange this delivery - staff
   *  said so on the parcel (migration 073). Null once it has arrived, while a
   *  failed attempt is being dealt with (which has its own note), and once a day
   *  is booked - the customer getting in touch is what produces one, so a day on
   *  the parcel is the instruction having been followed. */
  contact: CourierContact | null
  /** A delay the shop has reported and not yet closed with a new day. Null
   *  when there is none. While it is 'rebooking' the booking is blank - the
   *  day it names is the one that is not happening. See lib/delivery-delay.ts. */
  delay: DeliveryDelayNote | null
  /** Whether the customer is offered the courier's own tracking page. */
  showTracking: boolean
  /** What that button says, and the line under it. The courier's setting where
   *  they have one, and the wording the shop has always used where they have
   *  not - which is what every shop that never touches it keeps. */
  trackingLabel: string
  trackingHint: string
  /** Where the driver has got to, in words. Empty parts where the courier has
   *  not said, and never inferred from the clock. */
  live: LiveProgress
  /** The courier's own history for this parcel, newest first. */
  events: TrackingEvent[]
  /** What the courier's page says about the delivery itself, worded. Null
   *  when it says none of it, and once the parcel has arrived. */
  carrier: CarrierFacts | null
  faqs: ShpCourier['faqs']
}

export type CarrierFacts = {
  /** "about 10.17am" - the courier's own estimate, only while it is out today. */
  eta: string
  /** The depot bringing it. '' for none. */
  depotName: string
  /** '01634 270999', and its tel: link ('' where it is not a UK number). */
  depotPhone: string
  depotTel: string
  /** "1 pallet, 392 kg". '' for none. */
  load: string
}

/**
 * The courier's facts about the delivery, as the customer reads them.
 *
 * The estimate shows only while the parcel is out and the estimate is for
 * today: yesterday's plan for a missed attempt, or this morning's for a drop
 * that has happened, would be a time about nothing.
 */
export function carrierFacts(
  details: CarrierDetails | null | undefined,
  input: { outForDelivery: boolean; arrived: boolean; now: Date; timezone: string },
): CarrierFacts | null {
  if (!details || input.arrived) return null
  const eta = details.etaAt ? new Date(details.etaAt) : null
  const etaToday = eta && !Number.isNaN(eta.getTime()) && input.outForDelivery
    && nowInTimezone(eta, input.timezone).date === nowInTimezone(input.now, input.timezone).date
  const clock = etaToday && eta ? formatClockTime(slotTimeFromInstant(eta, input.timezone)) : ''
  const units = details.units
  const load = [
    units ? `${units} ${units === 1 ? 'pallet' : 'pallets'}` : '',
    details.weightKg ? `${details.weightKg.toLocaleString('en-GB')} kg` : '',
  ].filter(Boolean).join(', ')
  const facts: CarrierFacts = {
    eta: clock ? `about ${clock}` : '',
    depotName: details.depotName?.trim() ?? '',
    depotPhone: details.depotPhone?.trim() ?? '',
    depotTel: telHref(details.depotPhone),
    load,
  }
  return facts.eta || facts.depotName || facts.depotPhone || facts.load ? facts : null
}

export type DeliveryRearrange = {
  /** Who to ask, in the name the customer already knows them by. */
  courierName: string
  /** The courier's own chat page, checked as a link before it gets here. '' for
   *  none. */
  chatUrl: string
  /** '' for none. */
  phone: string
  /** The courier will contact the customer to rebook - their courier's
   *  setting, or staff have said so on this parcel - so the customer is told to
   *  wait for them rather than to get in touch. The chat and phone are still
   *  given, for anyone who would rather get hold of them sooner. */
  courierWillContact: boolean
  /** The courier's reason for the failed attempt, tidied for the customer.
   *  '' when the courier's settings keep it back or the stage gives none. */
  reason: string
}

export type DeliveryDelayNote = {
  /** 'today': running late, still trying today. 'rebooking': a new day to
   *  follow. */
  kind: ShpDeliveryDelay
  /** A delivery the customer was not in for (migration 082): worded as being
   *  rebooked, without an apology. */
  missed: boolean
  /** Staff's sentence for the customer, '' for none. */
  note: string
}

/** What the button out to the courier says when nobody has changed it. The
 *  wording the shop used before couriers had their own, so an install that
 *  updates into this feature sees no difference. */
export const DEFAULT_TRACKING_LABEL = 'Track your parcel'

export function parcelDelivery(
  config: Pick<ShpConfig, 'deliveryCouriers'> & Partial<Pick<ShpConfig, 'deliveryHoursStart' | 'deliveryHoursEnd'>>,
  shipment: ShpShipmentWithItems,
  now: Date,
  timezone: string,
): ParcelDelivery {
  const booked = deliveryBookingForShipment(shipment, timezone, { hours: deliveryHoursFromConfig(config) })
  const today = nowInTimezone(now, timezone).date
  const delayKind = currentDelay(shipment, booked.date, today)
  // Waiting on a new day: whatever is still on the parcel is the day that fell
  // through, and the page must not go on promising it.
  const booking = delayKind === 'rebooking' ? { date: '', slotStart: null, slotEnd: null } : booked
  const date = booking.date
  const courier = courierForShipment(config, shipment)
  const meaning = stageMeaning(courier, shipment.trackingStage)
  const progress = date
    ? deliveryProgress({
        date,
        slotStart: booking.slotStart,
        slotEnd: booking.slotEnd,
        now,
        timezone,
      })
    : null

  // A failed attempt is the courier's word and outranks the clock: the window
  // passing after one is not the parcel having arrived, whatever the fallback
  // below would make of it.
  //
  // Unless the shop has reported a delay since the courier said so: then the
  // shop's word is the newer one, and it is what the customer is told.
  const delayIsNewer = delayIsNewerThanStage(delayKind, shipment)
  const failed = meaning === 'failed'
    && !delayIsNewer
    && !shipment.deliveredAt
    && !shipment.signedAt
    && !shipment.signedBy?.trim()

  // A box still to come outranks everything below: the first drop's name and
  // photograph are real, but they are not this parcel having arrived.
  const arrived = !failed && !boxesStillToCome(shipment.consignmentParcels) && (meaning === 'delivered'
    || Boolean(shipment.deliveredAt)
    || Boolean(shipment.signedAt)
    || Boolean(shipment.signedBy?.trim())
    // Never off the clock while the shop has said it is late: the window
    // passing is exactly what a delay reported against it means.
    || (meaning === 'progress' && progress?.phase === 'passed' && !delayKind && !courierAloneSaysArrived(courier, shipment.trackingStage)))

  // The courier's own flag where they report one, and the owner's reading of
  // their stage words where they do not. Same rule as `delivered` in the
  // poller: a boolean from the carrier beats a sentence somebody matched.
  // Once it has arrived, the flag is ignored - DPD in particular keep
  // outForDelivery true after delivery, which would otherwise leave "any
  // minute now" on the page for ever.
  const outForDelivery = !arrived && !failed
    && (shipment.carrierOutForDelivery ?? meaning === 'out-for-delivery')

  return {
    shipmentId: shipment.id,
    date,
    day: formatDeliveryDayRelative(date, today),
    window: formatDeliveryWindowSpoken(booking.slotStart, booking.slotEnd),
    slotStart: booking.slotStart,
    slotEnd: booking.slotEnd,
    progress,
    outForDelivery,
    arrived,
    failed,
    rearrange: failed
      ? {
          courierName: courier?.name.trim() || shipment.carrier?.trim() || '',
          chatUrl: safeTrackingUrl(courier?.rearrangeChatUrl),
          phone: courier?.rearrangePhone.trim() ?? '',
          courierWillContact: courierWillRebook(courier, shipment),
          reason: courier?.showFailedReason ? failedReason(courier, shipment.trackingStage) : '',
        }
      : null,
    contact: failed || arrived || date ? null : courierContactFor(config, shipment),
    delay: delayKind && !failed && !arrived
      ? { kind: delayKind, missed: shipment.deliveryDelayReason === 'missed', note: delayNoteForCustomer(shipment.deliveryDelayNote) }
      : null,
    showTracking: customerMaySeeTracking(config, shipment),
    trackingLabel: courier?.trackingLinkLabel.trim() || DEFAULT_TRACKING_LABEL,
    trackingHint: courier?.trackingLinkHint.trim() ?? '',
    // Only while it is actually out with a driver. The numbers persist in the
    // row until the next poll overwrites them, and a stop number shown against
    // a parcel that arrived yesterday would be a sentence about nothing.
    live: outForDelivery
      ? liveProgress({
          driverName: shipment.driverName,
          stopNumber: shipment.stopNumber,
          stopsCompleted: shipment.stopsCompleted,
          stopsTotal: shipment.stopsTotal,
          minutesToStop: shipment.minutesToStop,
          checkedAt: shipment.trackingCheckedAt,
          now,
        })
      : { round: '', yours: '', fraction: null },
    events: shipment.trackingEvents,
    carrier: carrierFacts(shipment.carrierDetails, { outForDelivery, arrived, now, timezone }),
    faqs: faqsForShipment(config, shipment),
  }
}

/**
 * The delivery the rail should show, out of however many parcels an order has.
 *
 * The soonest one still to arrive, because that is the next thing to happen to
 * this order and the next thing somebody has to be in for. Only once every
 * booked delivery has been and gone does it show the last of them - at which
 * point the rail is reporting history rather than a plan.
 *
 * Deliberately NOT "the one that finishes the order". A second parcel arriving
 * on Friday does not stop the first one arriving on Tuesday, and a rail that
 * skipped Tuesday because Friday is the last word would have somebody out when
 * the van came.
 */
export function railDelivery(deliveries: ParcelDelivery[]): ParcelDelivery | null {
  // A parcel that has arrived counts even when nobody typed a delivery day in
  // at dispatch - the courier's own timestamp is the booking at that point.
  // A delivery waiting on a new day has no day, but it is still the next
  // thing to happen to the order - and the thing the customer is here about.
  const booked = deliveries.filter((d) => d.arrived || d.delay || (d.day && d.progress))
  if (booked.length === 0) return null

  const upcoming = booked.filter((d) => !d.arrived)
  const pool = upcoming.length > 0 ? upcoming : booked
  // Compared on the ISO day, which sorts correctly as text and is the only
  // reason that field is carried around next to the worded one. A delivery
  // waiting on a new day has none, and sorts last: a parcel that is coming
  // tomorrow is the next thing somebody has to be in for.
  const first = pool[0] as ParcelDelivery
  const sortDay = (d: ParcelDelivery): string => d.date || '9999-12-31'
  return upcoming.length > 0
    ? pool.reduce((soonest, d) => (sortDay(soonest) <= sortDay(d) ? soonest : d), first)
    : pool.reduce((latest, d) => (latest.date >= d.date ? latest : d), first)
}
