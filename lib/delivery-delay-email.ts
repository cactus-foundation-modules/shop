import { claimDelayAnsweredByCourier, getShipmentsForOrder, recordToldWindow, setSlotNotification } from '@/modules/shop/lib/db/shipments'
import { getOrderById } from '@/modules/shop/lib/db/orders'
import { notifyOrderCustomer } from '@/modules/shop/lib/order-notify'
import { parcelEmailVars } from '@/modules/shop/lib/delivery-slot-email'
import { deliveryBookingForShipment, deliveryHoursFromConfig, formatDeliveryDay, formatDeliveryDayWhen, formatDeliveryWindow, isWholeDayWindow, slotTimeFromInstant, toldWindowKey } from '@/modules/shop/lib/delivery-slot'
import { delayNoteForCustomer, isStaleCarrierWindow, type DelayKind } from '@/modules/shop/lib/delivery-delay'
import { calendarDateIn } from '@/lib/config/timezone'
import { getSiteTimezone } from '@/lib/config/timezone.server'
import { getShopConfigCached } from '@/modules/shop/lib/config'
import { parcelCourierTimesEmailable } from '@/modules/shop/lib/tracking/provisional-window'
import type { ShpShipment } from '@/modules/shop/lib/types'

// The delay emails, sent from the order screen's "Report a delay" and from
// giving a delayed parcel its new day. See lib/delivery-delay.ts for the three
// kinds and migrations/070_delivery_delays.sql for what is stored.
//
//   today      'Delivery running late today'
//   rebooking  'Delivery delayed', with no new day (noNewDay)
//   new-date   'Delivery delayed', with the new day (hasNewDay)
//   later      'Delayed delivery: new date' - the day a rebooking promised
//
// A delay reported as a missed delivery (migration 082, the customer was not
// in) goes as 'Missed delivery rebooked' and 'Missed delivery: new date'
// instead - the same news, without the apology. Which is read from the parcel,
// so the new day the courier's own tracking books later is worded to match.
//
// No once-only stamps. Each is sent because a member of staff pressed a button
// asking for it to be, and a delay reported twice is two pieces of news.
//
// Silent no-op when anything it needs has gone, and for a quiet parcel (068).
// An email is never worth failing a delay that is already recorded.

/** The new day and its window, as the delayed and new-date emails word them:
 *  the booking as the customer's page shows it - the times typed with the
 *  day, or the courier's own window for it. A window the courier's feed still
 *  holds for the missed day is the one that fell through, and the booking
 *  leaves it out (see isStaleCarrierWindow). */
async function newDayVars(shipment: ShpShipment): Promise<Record<string, string>> {
  const booking = await emailBooking(shipment)
  const day = formatDeliveryDay(booking.date)
  const window = day ? formatDeliveryWindow(booking.slotStart, booking.slotEnd) : ''
  return {
    deliveryDay: day,
    // "today" / "tomorrow" for the subject; the body keeps the date.
    deliveryDayWhen: formatDeliveryDayWhen(booking.date, calendarDateIn(new Date(), await getSiteTimezone())),
    deliveryWindow: window,
    hasNewDay: day ? 'true' : 'false',
    hasNewDayOnly: day && !window ? 'true' : 'false',
    hasNewDayWindow: day && window ? 'true' : 'false',
    noNewDay: day ? 'false' : 'true',
  }
}

/**
 * An email that names the new window has told it, whichever the window came
 * from - typed with the day, or already in the courier's feed for it. Taking
 * the window email's stamp here is what stops the next tracking check sending
 * "your delivery time is confirmed" with the same news a minute later. Before
 * the send, as every once-only stamp in this module is.
 */
async function stampWhenItCarriesTheWindow(shipment: ShpShipment, vars: Record<string, string>): Promise<void> {
  if (vars.hasNewDayWindow !== 'true') return
  if (!shipment.slotNotifiedAt) await setSlotNotification(shipment.id, shipment.orderId, true)
  // Which window it carried (migration 072), so a later save is judged
  // against what the customer read.
  const told = toldWindowKey(await emailBooking(shipment))
  if (told) await recordToldWindow(shipment.id, shipment.orderId, told)
}

/** The booking as an email may word it: without the courier's own times when
 *  their tracking page shows a holding window (lib/tracking/provisional-window.ts). */
async function emailBooking(shipment: ShpShipment) {
  const config = await getShopConfigCached()
  const courierTimes = parcelCourierTimesEmailable(config, shipment)
  return deliveryBookingForShipment(shipment, await getSiteTimezone(), { courierTimes, hours: deliveryHoursFromConfig(config) })
}

async function loadParcel(orderId: string, shipmentId: string) {
  const order = await getOrderById(orderId)
  if (!order) return null
  const shipment = (await getShipmentsForOrder(orderId)).find((s) => s.id === shipmentId)
  if (!shipment || shipment.quietCustomerEmails) return null
  return { order, shipment }
}

/** Tell the customer about a delay just recorded. Reads the parcel back, so
 *  the day it names is the one now stored. */
export async function sendDeliveryDelayEmail(params: {
  orderId: string
  shipmentId: string
  kind: DelayKind
}): Promise<boolean> {
  const loaded = await loadParcel(params.orderId, params.shipmentId)
  if (!loaded) return false
  const { order, shipment } = loaded

  const note = delayNoteForCustomer(shipment.deliveryDelayNote)
  const base: Record<string, string> = {
    ...await parcelEmailVars(order, shipment),
    delayNote: note,
    hasDelayNote: note ? 'true' : 'false',
  }

  if (params.kind === 'today') {
    await notifyOrderCustomer('DELIVERY_RUNNING_LATE', order, base, { shipmentId: shipment.id })
    return true
  }

  // 'rebooking' cleared the day, so newDayVars gives the no-new-day version.
  const vars: Record<string, string> = { ...base, ...await newDayVars(shipment) }
  if (params.kind === 'new-date' && vars.hasNewDay !== 'true') return false
  await stampWhenItCarriesTheWindow(shipment, vars)
  const trigger = shipment.deliveryDelayReason === 'missed' ? 'DELIVERY_MISSED' : 'DELIVERY_DELAYED'
  await notifyOrderCustomer(trigger, order, vars, { shipmentId: shipment.id })
  return true
}

/** Tell the customer the new day a delayed parcel has been given. */
export async function sendDeliveryNewDateEmail(params: { orderId: string; shipmentId: string }): Promise<boolean> {
  const loaded = await loadParcel(params.orderId, params.shipmentId)
  if (!loaded) return false
  const { order, shipment } = loaded

  const day = await newDayVars(shipment)
  if (day.hasNewDay !== 'true') return false
  await stampWhenItCarriesTheWindow(shipment, day)
  const trigger = shipment.deliveryDelayReason === 'missed' ? 'DELIVERY_MISSED_NEW_DATE' : 'DELIVERY_NEW_DATE'
  await notifyOrderCustomer(trigger, order, { ...await parcelEmailVars(order, shipment), ...day }, { shipmentId: shipment.id })
  return true
}

/**
 * The courier's own tracking has booked a day after the one a reported delay
 * missed - the new day the customer was told would follow. Tell them, with the
 * 'new date' email, and close the delay (claimDelayAnsweredByCourier).
 *
 * Runs before the ordinary window email (lib/tracking/store-reading.ts) and
 * in place of it: a running-late parcel still holds the stamp from the window
 * that fell through, so that email would never have gone. True when this
 * reading was that answer, whether or not anybody could be emailed.
 */
export async function maybeAnswerDelayFromCourier(
  parcel: Pick<ShpShipment, 'id' | 'orderId' | 'deliveryDelay' | 'deliveryDelayedFrom' | 'deliveredAt' | 'quietCustomerEmails'>,
  reading: { windowFrom: Date | null; windowTo: Date | null; scheduledDate?: string | null },
  timezone: string,
  courierTimes = true,
): Promise<boolean> {
  if (!parcel.deliveryDelay || !parcel.deliveryDelayedFrom || parcel.deliveredAt) return false
  const { windowFrom: from, windowTo: to } = reading
  // The window's day, or - from a courier that books a day before it has
  // times (Multidrop's "Date Scheduled") - the day on its own.
  const windowDate = from && to ? calendarDateIn(from, timezone) : reading.scheduledDate ?? null
  if (!windowDate) return false
  if (isStaleCarrierWindow(parcel, windowDate) || windowDate <= parcel.deliveryDelayedFrom) return false
  // A holding window (courierTimes false) is not told, so it takes no stamp;
  // nor does a day with no window at all.
  const withWindow = Boolean(
    from && to && courierTimes && !isWholeDayWindow(slotTimeFromInstant(from, timezone), slotTimeFromInstant(to, timezone)),
  )
  if (!(await claimDelayAnsweredByCourier(parcel.id, windowDate, withWindow))) return false
  if (parcel.quietCustomerEmails) return true

  try {
    await sendDeliveryNewDateEmail({ orderId: parcel.orderId, shipmentId: parcel.id })
  } catch (error) {
    console.error('[shop] courier new-date email failed', error)
  }
  return true
}
