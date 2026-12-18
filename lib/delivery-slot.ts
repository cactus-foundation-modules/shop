// The delivery day and its time window: validating them, wording them, and
// working out how far through the window the day has got.
//
// Pure, and it takes the clock as an argument, because every one of these is
// something two different surfaces have to agree on to the letter - the email
// that names the day, the order page that names it again, and the van on the
// progress rail that has to be in the same place on the server's first render
// as it is on the client's next tick.
//
// TIMEZONES ARE THE WHOLE JOB HERE.
//
// A delivery day is a day in the customer's world. It is never an instant, and
// the moment it is turned into one - a Date, a UTC midnight, an ISO string with
// a Z on the end - it starts printing as the day before for anybody west of
// UTC, and "your delivery is Monday" becomes a lie told confidently. So the day
// stays 'YYYY-MM-DD' and the window stays 'HH:MM' from the database all the way
// to the page, and the only thing ever converted is NOW: the current instant is
// read in the shop's timezone and compared like for like.

import { calendarDateIn } from '@/lib/config/timezone'
import { isStaleCarrierWindow, type DelayedParcel } from '@/modules/shop/lib/delivery-delay'
import { parcelCountVars, type ConsignmentParcel, type ParcelCountVars } from '@/modules/shop/lib/consignment-parcels'

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

/** The three numbers in a 'YYYY-MM-DD' string. Indexed rather than
 *  destructured because every element of a split is possibly-undefined to the
 *  compiler, and the pattern above has already settled that they are not. */
function dateParts(value: string): { year: number; month: number; day: number } {
  const parts = value.split('-')
  return { year: Number(parts[0]), month: Number(parts[1]), day: Number(parts[2]) }
}

/** A real calendar day, written 'YYYY-MM-DD'. Rejects 2026-02-31, which the
 *  pattern alone is happy with. */
export function isDeliveryDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false
  const { year, month, day } = dateParts(value)
  if (month < 1 || month > 12 || day < 1) return false
  // Day 0 of the following month is the last day of this one, and Date's UTC
  // constructor is safe here precisely because nothing about this is a moment -
  // it is arithmetic on a calendar, thrown away immediately.
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** A 24-hour clock time, written 'HH:MM'. */
export function isSlotTime(value: unknown): value is string {
  return typeof value === 'string' && TIME_PATTERN.test(value)
}

/** 'HH:MM' for an instant, in the shop's timezone. */
export function slotTimeFromInstant(instant: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant)
  const get = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? '00'
  const hour = get('hour').padStart(2, '0')
  const minute = get('minute').padStart(2, '0')
  return `${hour}:${minute}`
}

export type DeliveryBooking = {
  date: string
  slotStart: string | null
  slotEnd: string | null
}

/** A booking with a window, in the one shape the window email's record keeps
 *  (migration 072): 'YYYY-MM-DD HH:MM-HH:MM'. Empty when there is no window. */
export function toldWindowKey(booking: DeliveryBooking): string {
  if (!booking.date || !booking.slotStart || !booking.slotEnd) return ''
  return `${booking.date} ${booking.slotStart}-${booking.slotEnd}`
}

/**
 * Whether the day on the parcel row - typed by staff, or announced by the
 * supplier or the courier's own email - is the one to show, with or without
 * times. It outranks the day the courier's tracking page reports: couriers
 * leave a day standing long after it stopped being true (Palletways keep
 * "due tomorrow" beside OUT FOR DELIVERY), and staff who typed a day have
 * usually just been told it on the phone. The one exception is the day a
 * reported delay missed, which is the booking that fell through.
 */
export function bookedDayStands(shipment: { deliveryDate: string | null } & DelayedParcel): boolean {
  const date = shipment.deliveryDate ?? ''
  return isDeliveryDate(date) && !isStaleCarrierWindow(shipment, date)
}

/** The hours the shop delivers in, as set in its settings. */
export type DeliveryHours = { start: string; end: string }

/**
 * The shop's delivery hours from its settings, or null when it has none: an
 * end missing, or not after the start, means no trimming rather than a guess.
 */
export function deliveryHoursFromConfig(config: { deliveryHoursStart?: string; deliveryHoursEnd?: string }): DeliveryHours | null {
  const start = config.deliveryHoursStart ?? ''
  const end = config.deliveryHoursEnd ?? ''
  if (!isSlotTime(start) || !isSlotTime(end) || slotMinutes(end) <= slotMinutes(start)) return null
  return { start, end }
}

/**
 * A window trimmed to the hours the shop delivers in: a courier's 07:00 to
 * 10:00 is passed on as 08:00 to 10:00 when the shop starts at 08:00, and
 * 17:00 to 19:00 as 17:00 to 18:00 when it stops at 18:00.
 *
 * Left exactly as it is when:
 *   - there are no hours set, or either end is not a time;
 *   - it is the whole day, which is a day and not a window (isWholeDayWindow);
 *   - it lies wholly outside the hours. Trimming 19:00 to 21:00 to fit 08:00
 *     to 18:00 leaves nothing, and the courier's own time is the truth about
 *     when they will knock - better passed on than swallowed.
 *
 * A deadline ("by 19:00", carried as 00:00 to 19:00 - see isDueByWindow) has
 * only its end trimmed: "by 18:00". Moving its start would turn a deadline
 * into a window the courier never gave.
 */
export function clampToDeliveryHours(
  start: string | null,
  end: string | null,
  hours: DeliveryHours | null | undefined,
): { slotStart: string | null; slotEnd: string | null } {
  const unchanged = { slotStart: start, slotEnd: end }
  if (!hours || !isSlotTime(start) || !isSlotTime(end) || isWholeDayWindow(start, end)) return unchanged
  if (isDueByWindow(start, end)) {
    return slotMinutes(end) > slotMinutes(hours.end) ? { slotStart: start, slotEnd: hours.end } : unchanged
  }
  const from = slotMinutes(start) < slotMinutes(hours.start) ? hours.start : start
  const to = slotMinutes(end) > slotMinutes(hours.end) ? hours.end : end
  if (slotMinutes(to) <= slotMinutes(from)) return unchanged
  return { slotStart: from, slotEnd: to }
}

/** The day and window to show - the slot the shop booked; the day the shop
 *  booked, with the courier's times when they are for that day; or the
 *  courier's own day and window when no day stands on the parcel.
 *
 *  `courierTimes: false` keeps the courier's DAY but not their times: what an
 *  email may say about a courier whose tracking page shows a holding window
 *  (lib/tracking/provisional-window.ts).
 *
 *  `hours` trims whatever window comes out to the shop's delivery hours
 *  (clampToDeliveryHours) - typed on the parcel or the courier's own alike,
 *  since a window typed in is usually one read off the courier's email. Pass
 *  it everywhere the times are shown or compared with what a customer was
 *  told; only callers that read the day alone may leave it out. */
export function deliveryBookingForShipment(
  shipment: {
    deliveryDate: string | null
    deliverySlotStart: string | null
    deliverySlotEnd: string | null
    deliveryWindowFrom: Date | null
    deliveryWindowTo: Date | null
  } & DelayedParcel,
  timezone: string,
  options: { courierTimes?: boolean; hours?: DeliveryHours | null } = {},
): DeliveryBooking {
  const booking = untrimmedBooking(shipment, timezone, options)
  if (!booking.slotStart || !booking.slotEnd) return booking
  return { date: booking.date, ...clampToDeliveryHours(booking.slotStart, booking.slotEnd, options.hours) }
}

function untrimmedBooking(
  shipment: {
    deliveryDate: string | null
    deliverySlotStart: string | null
    deliverySlotEnd: string | null
    deliveryWindowFrom: Date | null
    deliveryWindowTo: Date | null
  } & DelayedParcel,
  timezone: string,
  options: { courierTimes?: boolean },
): DeliveryBooking {
  if (isDeliveryDate(shipment.deliveryDate ?? '')
    && isSlotTime(shipment.deliverySlotStart)
    && isSlotTime(shipment.deliverySlotEnd)) {
    return {
      date: shipment.deliveryDate as string,
      slotStart: shipment.deliverySlotStart,
      slotEnd: shipment.deliverySlotEnd,
    }
  }

  const bookedDay = bookedDayStands(shipment) ? shipment.deliveryDate as string : ''

  if (shipment.deliveryWindowFrom && shipment.deliveryWindowTo) {
    const date = calendarDateIn(shipment.deliveryWindowFrom, timezone)
    const slotStart = slotTimeFromInstant(shipment.deliveryWindowFrom, timezone)
    const slotEnd = slotTimeFromInstant(shipment.deliveryWindowTo, timezone)
    // A window on the day a reported delay missed is the booking that fell
    // through, still sitting in the courier's feed. See lib/delivery-delay.ts.
    // A window for any day but the one booked on the parcel is not shown at
    // all: the booked day outranks it (bookedDayStands).
    if (isDeliveryDate(date) && isSlotTime(slotStart) && isSlotTime(slotEnd)
      && !isStaleCarrierWindow(shipment, date)
      && (!bookedDay || date === bookedDay)) {
      // The courier has booked the day and not the time - or the time they
      // gave is not one to repeat.
      if (isWholeDayWindow(slotStart, slotEnd) || options.courierTimes === false) {
        return { date, slotStart: null, slotEnd: null }
      }
      return { date, slotStart, slotEnd }
    }
  }

  return {
    date: shipment.deliveryDate ?? '',
    slotStart: shipment.deliverySlotStart,
    slotEnd: shipment.deliverySlotEnd,
  }
}

/**
 * A "window" that is really the whole day: 00:00 to 23:59, or anything within
 * an hour of it. AIT send exactly that once they have booked a day and not yet
 * given a time - and "between midnight and 11.59pm" is not a time somebody can
 * plan around, it is the day. Read as a day with no window, everywhere.
 */
export function isWholeDayWindow(start: string | null, end: string | null): boolean {
  if (!isSlotTime(start) || !isSlotTime(end)) return false
  return slotMinutes(end) - slotMinutes(start) >= 23 * 60
}

/**
 * The day a courier's whole-day window stands for, or null when the window is
 * missing or is a real time.
 *
 * Fieldly, DPD and AIT all pass on a booked day with no time yet as the whole
 * day. It is a booking all the same, and the customer needs telling the day
 * (maybeSendCourierDayEmail) - the window email will never go for it, because
 * there is no window. Order DW000284, 19 November 2026: Fieldly booked the
 * 26th, the order page showed it, and the customer heard nothing.
 */
export function wholeDayWindowDate(
  windowFrom: Date | null,
  windowTo: Date | null,
  timezone: string,
): string | null {
  if (!windowFrom || !windowTo) return null
  const day = calendarDateIn(windowFrom, timezone)
  if (calendarDateIn(windowTo, timezone) !== day) return null
  if (!isWholeDayWindow(slotTimeFromInstant(windowFrom, timezone), slotTimeFromInstant(windowTo, timezone))) return null
  return isDeliveryDate(day) ? day : null
}

/** Minutes since midnight, for comparing times of day without dates. */
export function slotMinutes(time: string): number {
  const parts = time.split(':')
  return Number(parts[0]) * 60 + Number(parts[1])
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th, 21st. */
export function ordinal(day: number): string {
  const tens = day % 100
  if (tens >= 11 && tens <= 13) return `${day}th`
  switch (day % 10) {
    case 1: return `${day}st`
    case 2: return `${day}nd`
    case 3: return `${day}rd`
    default: return `${day}th`
  }
}

/**
 * "Tuesday 8th of September" - the day as somebody says it out loud.
 *
 * Deliberately no year: a delivery is days away, not months, and "Tuesday 8th
 * of September 2026" reads like a solicitor's letter. Deliberately no
 * Intl.DateTimeFormat either - the input is a calendar day with no timezone,
 * and handing it to a formatter means inventing an instant first.
 *
 * Empty string for anything that is not a real date, so a bad row cannot put
 * "Invalid Date" in front of a customer.
 */
export function formatDeliveryDay(date: string): string {
  if (!isDeliveryDate(date)) return ''
  const { year, month, day } = dateParts(date)
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? ''
  return `${weekday} ${ordinal(day)} of ${MONTHS[month - 1] ?? ''}`
}

/**
 * "Tue 8 Sep" - the same day, small enough for a column in a table.
 *
 * For the owner's order list, where there are fifty of these stacked up and
 * "Tuesday 8th of September" would wrap every row in two. Built by hand for
 * the same reason as formatDeliveryDay: no instant is ever invented, so no
 * timezone gets the chance to print the day before.
 */
export function formatDeliveryDayShort(date: string): string {
  if (!isDeliveryDate(date)) return ''
  const { year, month, day } = dateParts(date)
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? ''
  return `${weekday.slice(0, 3)} ${day} ${(MONTHS[month - 1] ?? '').slice(0, 3)}`
}

/**
 * A window that opens at midnight is a deadline, not a window: Palletways'
 * "due by 17:00" is carried as 00:00 to 17:00, because no courier delivers
 * from midnight and the slot has no other way to say "by". Worded "by 17:00".
 */
export function isDueByWindow(start: string | null, end: string | null): boolean {
  return start === '00:00' && isSlotTime(end) && !isWholeDayWindow(start, end) && end !== '00:00'
}

/** "between 10:00 and 13:00", "by 17:00", or '' unless both ends are real
 *  times. The exact form, for anywhere the 24-hour clock is what is wanted. */
export function formatDeliveryWindow(start: string | null, end: string | null): string {
  if (!isSlotTime(start) || !isSlotTime(end) || isWholeDayWindow(start, end)) return ''
  if (isDueByWindow(start, end)) return `by ${end}`
  return `between ${start} and ${end}`
}

export type DispatchDeliveryVars = {
  deliveryDay: string
  deliveryWindow: string
  /** The two together - "Tuesday 29th of September, between 10:00 and 13:00",
   *  or the day alone. Core's {{#if}} does not nest, so wording that wants the
   *  window only when there is one cannot be written from the two parts. */
  deliveryWhen: string
  hasDeliveryDay: 'true' | 'false'
  hasDeliveryWindow: 'true' | 'false'
} & ParcelCountVars

/**
 * The delivery day, and the window on it where there is one, for the dispatch
 * note - the parcel's booked day as typed onto it when it went out.
 *
 * Only the day the shop booked, never the courier's own reported window: that
 * turns up later, and has its own email (lib/delivery-slot-email.ts).
 *
 * Several parcels are only given a day when they all share it. "Arriving
 * Tuesday" on an order whose second box comes Thursday is worse than saying
 * nothing, and the order page names each parcel's day separately anyway. The
 * window follows the same rule, and is blank unless the day is filled.
 */
export function dispatchDeliveryVars(
  shipments: Array<{
    deliveryDate: string | null
    deliverySlotStart: string | null
    deliverySlotEnd: string | null
    /** The boxes the courier carries each parcel as - see
     *  lib/consignment-parcels.ts. Rides along here so every email that names
     *  the day also says how many boxes to expect. */
    consignmentParcels?: ConsignmentParcel[] | null
  }>,
  /** The shop's delivery hours, which every window is trimmed to
   *  (clampToDeliveryHours). */
  hours: DeliveryHours | null,
): DispatchDeliveryVars {
  const dated = shipments.filter((s) => isDeliveryDate(s.deliveryDate))
  const days = new Set(dated.map((s) => s.deliveryDate))
  const deliveryDay = dated.length > 0 && days.size === 1 ? formatDeliveryDay(dated[0]?.deliveryDate ?? '') : ''
  const windows = new Set(dated.map((s) => {
    const { slotStart, slotEnd } = clampToDeliveryHours(s.deliverySlotStart, s.deliverySlotEnd, hours)
    return formatDeliveryWindow(slotStart, slotEnd)
  }))
  const deliveryWindow = deliveryDay && windows.size === 1 ? ([...windows][0] ?? '') : ''
  return {
    deliveryDay,
    deliveryWindow,
    deliveryWhen: deliveryWindow ? `${deliveryDay}, ${deliveryWindow}` : deliveryDay,
    hasDeliveryDay: deliveryDay ? 'true' : 'false',
    hasDeliveryWindow: deliveryWindow ? 'true' : 'false',
    ...parcelCountVars(shipments),
  }
}

/**
 * "10am", "1pm", "10.30am" - the time as somebody says it rather than as a
 * railway timetable prints it.
 *
 * Minutes are dropped when there are none, because "10:00am" is how a machine
 * writes it. Midday and midnight get their names: "12pm" is genuinely ambiguous
 * to a lot of people and a delivery window is the wrong place to find out.
 */
export function formatClockTime(time: string): string {
  if (!isSlotTime(time)) return ''
  const minutes = slotMinutes(time)
  if (minutes === 0) return 'midnight'
  if (minutes === 12 * 60) return 'midday'

  const hour24 = Math.floor(minutes / 60)
  const minute = minutes % 60
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  const suffix = hour24 < 12 ? 'am' : 'pm'
  return minute === 0 ? `${hour12}${suffix}` : `${hour12}.${String(minute).padStart(2, '0')}${suffix}`
}

/** "between 10am and 1pm", or "by 5pm" - the window for a customer to read. */
export function formatDeliveryWindowSpoken(start: string | null, end: string | null): string {
  if (!isSlotTime(start) || !isSlotTime(end) || isWholeDayWindow(start, end)) return ''
  if (isDueByWindow(start, end)) return `by ${formatClockTime(end)}`
  return `between ${formatClockTime(start)} and ${formatClockTime(end)}`
}

/**
 * "today", "tomorrow", or the full date: the {{deliveryDayWhen}} merge tag, for
 * an email SUBJECT. "Booked in for delivery Wednesday 25th of November" on the
 * morning of the 25th reads as though the shop has lost track of the calendar.
 *
 * The one place an email says a relative day, and only because the inbox
 * prints the date it arrived right beside the subject, so "today" still means
 * something the week after. The body keeps {{deliveryDay}}, the full date, for
 * anybody who opens it later. No bare weekday for the days after tomorrow, as
 * formatDeliveryDayRelative has: "booked in for Monday" sent on a Friday and
 * read on the Monday is a puzzle.
 *
 * `today` is the site's calendar date at the moment of sending
 * (calendarDateIn(new Date(), timezone)).
 */
export function formatDeliveryDayWhen(date: string, today: string): string {
  if (!isDeliveryDate(date)) return ''
  if (isDeliveryDate(today)) {
    const days = daysBetween(today, date)
    if (days === 0) return 'today'
    if (days === 1) return 'tomorrow'
  }
  return formatDeliveryDay(date)
}

/**
 * The day, relative to today where that is the plainer thing to say: "today",
 * "tomorrow", then the bare weekday for the rest of this coming week, and the
 * full date beyond that.
 *
 * ONLY for a surface that is rendered when it is read - the order page, which
 * is built on request. Never for an email. "Booked in for tomorrow" is true
 * when it is sent and wrong by breakfast, and the person reading it has no way
 * of telling which day the sender meant. Emails get formatDeliveryDay.
 *
 * Lower case for the relative words, so they sit inside a sentence - "Arranged
 * for tomorrow" - while a weekday or a date keeps the capital it is entitled to.
 *
 * (An email subject is the one exception, and it gets formatDeliveryDayWhen.)
 */
export function formatDeliveryDayRelative(date: string, today: string): string {
  if (!isDeliveryDate(date)) return ''
  if (!isDeliveryDate(today)) return formatDeliveryDay(date)
  if (date === today) return 'today'

  const days = daysBetween(today, date)
  if (days === 1) return 'tomorrow'
  // Two to six days out, the weekday alone is unambiguous: there is only one
  // Thursday between here and next week. At seven it stops being so, which is
  // exactly where this stops using it.
  if (days >= 2 && days <= 6) {
    const { year, month, day } = dateParts(date)
    return WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? formatDeliveryDay(date)
  }
  return formatDeliveryDay(date)
}

/**
 * The day a delivery ACTUALLY happened, for the line under a ticked step.
 *
 * Relative for the two days anybody is reading it on - "today" and "yesterday"
 * are how people talk about a delivery that has just been - and a plain short
 * date after that, because "Thursday" stops meaning last Thursday within a
 * week and a record has to keep making sense in March.
 *
 * Deliberately NOT formatDeliveryDayRelative: that one looks forwards, where a
 * booked delivery lives, and would answer "yesterday" with a bare weekday.
 */
export function formatDeliveredDayRelative(date: string, today: string): string {
  if (!isDeliveryDate(date)) return ''
  if (!isDeliveryDate(today)) return shortNumericDate(date)
  if (date === today) return 'today'
  if (daysBetween(date, today) === 1) return 'yesterday'
  return shortNumericDate(date)
}

/** '2026-09-08' as '8/9/26'. Day first and the century dropped, which is how a
 *  date is written down in this country when it is written down small. */
function shortNumericDate(date: string): string {
  const { year, month, day } = dateParts(date)
  return `${day}/${month}/${String(year).slice(-2)}`
}

/** Whole days from one calendar day to another. Both are days rather than
 *  moments, so this is arithmetic on the calendar and no timezone comes into
 *  it - the caller has already decided what "today" means. */
function daysBetween(from: string, to: string): number {
  const a = dateParts(from)
  const b = dateParts(to)
  const MS_PER_DAY = 24 * 60 * 60 * 1000
  return Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / MS_PER_DAY,
  )
}

/** Today's date and time of day, in the shop's timezone rather than the
 *  server's. 'en-CA' because it is the locale that spells a date the way the
 *  database does; h23 because midnight is 00, not 24. */
export function nowInTimezone(now: Date, timezone: string): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now)

  const get = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? '00'
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  }
}

export type DeliveryProgress = {
  /** Where the van sits between "dispatched" and "delivered", 0 to 1. */
  progress: number
  /** Before the day, waiting on the day, inside the window, or past it. */
  phase: 'upcoming' | 'today' | 'during' | 'passed'
}

/**
 * How far through the delivery the clock has got.
 *
 * The van only moves during the window itself. Before it, it is parked at the
 * dispatched end; after it, it has arrived - which is not the same as the order
 * being complete, and the rail says so by leaving Complete unticked until
 * somebody or something confirms it.
 *
 * A delivery with a day but no window can only ever be 'upcoming' or 'today':
 * there is nothing to interpolate across, and guessing a window would put a van
 * halfway along a rail on no evidence at all.
 */
export function deliveryProgress(input: {
  date: string
  slotStart: string | null
  slotEnd: string | null
  now: Date
  timezone: string
}): DeliveryProgress | null {
  if (!isDeliveryDate(input.date)) return null

  const local = nowInTimezone(input.now, input.timezone)
  if (local.date < input.date) return { progress: 0, phase: 'upcoming' }
  if (local.date > input.date) return { progress: 1, phase: 'passed' }

  const start = isSlotTime(input.slotStart) ? slotMinutes(input.slotStart) : null
  const end = isSlotTime(input.slotEnd) ? slotMinutes(input.slotEnd) : null
  // A window that ends before it starts is a typo the route should have caught.
  // Treated as no window rather than as a negative one, which would put the van
  // through the back of the rail.
  if (start === null || end === null || end <= start) return { progress: 0, phase: 'today' }
  // A deadline ("by 17:00") says nothing about when the van sets off, so the
  // van waits at the start until the deadline passes, as a day with no window does.
  if (isDueByWindow(input.slotStart, input.slotEnd) && local.minutes < end) return { progress: 0, phase: 'today' }

  if (local.minutes <= start) return { progress: 0, phase: 'today' }
  if (local.minutes >= end) return { progress: 1, phase: 'passed' }
  return { progress: (local.minutes - start) / (end - start), phase: 'during' }
}
