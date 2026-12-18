import { describe, it, expect } from 'vitest'
import {
  formatDeliveryDayWhen,
  deliveryProgress,
  formatClockTime,
  formatDeliveryDay,
  formatDeliveryDayShort,
  formatDeliveredDayRelative,
  formatDeliveryDayRelative,
  deliveryBookingForShipment,
  dispatchDeliveryVars,
  formatDeliveryWindow,
  formatDeliveryWindowSpoken,
  slotTimeFromInstant,
  isDeliveryDate,
  isSlotTime,
  nowInTimezone,
  ordinal,
} from '@/modules/shop/lib/delivery-slot'

describe('isDeliveryDate', () => {
  it('accepts a real day', () => {
    expect(isDeliveryDate('2026-09-08')).toBe(true)
  })

  it('rejects a day that does not exist, which the pattern alone allows', () => {
    expect(isDeliveryDate('2026-02-31')).toBe(false)
    expect(isDeliveryDate('2026-13-01')).toBe(false)
    expect(isDeliveryDate('2026-00-10')).toBe(false)
  })

  it('knows which Februaries have 29 days', () => {
    expect(isDeliveryDate('2028-02-29')).toBe(true)
    expect(isDeliveryDate('2026-02-29')).toBe(false)
  })

  it('rejects anything that is not the database spelling', () => {
    expect(isDeliveryDate('08/09/2026')).toBe(false)
    expect(isDeliveryDate('2026-9-8')).toBe(false)
    expect(isDeliveryDate(null)).toBe(false)
  })
})

describe('isSlotTime', () => {
  it('takes a 24-hour clock time', () => {
    expect(isSlotTime('00:00')).toBe(true)
    expect(isSlotTime('23:59')).toBe(true)
  })

  it('refuses what is not one', () => {
    expect(isSlotTime('24:00')).toBe(false)
    expect(isSlotTime('9:00')).toBe(false)
    expect(isSlotTime('10:60')).toBe(false)
    expect(isSlotTime('10am')).toBe(false)
  })
})

describe('ordinal', () => {
  it('handles the teens, which are the ones that catch people out', () => {
    expect(ordinal(11)).toBe('11th')
    expect(ordinal(12)).toBe('12th')
    expect(ordinal(13)).toBe('13th')
  })

  it('handles the rest', () => {
    expect(ordinal(1)).toBe('1st')
    expect(ordinal(2)).toBe('2nd')
    expect(ordinal(3)).toBe('3rd')
    expect(ordinal(4)).toBe('4th')
    expect(ordinal(21)).toBe('21st')
    expect(ordinal(22)).toBe('22nd')
    expect(ordinal(23)).toBe('23rd')
    expect(ordinal(30)).toBe('30th')
  })
})

describe('formatDeliveryDay', () => {
  it('says it the way somebody says it out loud', () => {
    expect(formatDeliveryDay('2026-09-08')).toBe('Tuesday 8th of September')
  })

  it('names the same day whatever the machine thinks the time is', () => {
    // The bug this guards: turning a calendar day into an instant and reading
    // it back somewhere west of UTC prints the day before.
    const previous = process.env.TZ
    try {
      process.env.TZ = 'Pacific/Honolulu'
      expect(formatDeliveryDay('2026-09-08')).toBe('Tuesday 8th of September')
    } finally {
      process.env.TZ = previous
    }
  })

  it('prints nothing for a date that is not one', () => {
    expect(formatDeliveryDay('08/09/2026')).toBe('')
    expect(formatDeliveryDay('')).toBe('')
  })
})

describe('formatDeliveryDayShort', () => {
  it('fits the day in a table column', () => {
    expect(formatDeliveryDayShort('2026-09-08')).toBe('Tue 8 Sep')
    expect(formatDeliveryDayShort('2026-12-25')).toBe('Fri 25 Dec')
  })

  it('names the same day whatever the machine thinks the time is', () => {
    const previous = process.env.TZ
    try {
      process.env.TZ = 'Pacific/Honolulu'
      expect(formatDeliveryDayShort('2026-09-08')).toBe('Tue 8 Sep')
    } finally {
      process.env.TZ = previous
    }
  })

  it('prints nothing for a date that is not one', () => {
    expect(formatDeliveryDayShort('08/09/2026')).toBe('')
    expect(formatDeliveryDayShort('')).toBe('')
  })
})

describe('formatDeliveryWindow', () => {
  it('needs both ends', () => {
    expect(formatDeliveryWindow('10:00', '13:00')).toBe('between 10:00 and 13:00')
    expect(formatDeliveryWindow('10:00', null)).toBe('')
    expect(formatDeliveryWindow(null, '13:00')).toBe('')
    expect(formatDeliveryWindow('10:00', 'lunchtime')).toBe('')
  })

  it('words a window from midnight as the deadline it is', () => {
    expect(formatDeliveryWindow('00:00', '17:00')).toBe('by 17:00')
  })
})

describe('nowInTimezone', () => {
  it('reads the day and the time of day in the shop timezone, not the server one', () => {
    // 00:30 UTC on 9 September is still the 8th in New York, and the small
    // hours of the 9th in London.
    const instant = new Date('2026-09-09T00:30:00Z')
    expect(nowInTimezone(instant, 'America/New_York')).toEqual({ date: '2026-09-08', minutes: 20 * 60 + 30 })
    expect(nowInTimezone(instant, 'Europe/London')).toEqual({ date: '2026-09-09', minutes: 60 + 30 })
  })

  it('calls midnight 00:00 rather than 24:00', () => {
    expect(nowInTimezone(new Date('2026-09-08T23:00:00Z'), 'Europe/London').minutes).toBe(0)
  })
})

describe('deliveryProgress', () => {
  const slot = { slotStart: '10:00', slotEnd: '13:00', timezone: 'Europe/London' }

  it('keeps the van parked all day under a deadline, until it passes', () => {
    const dueBy = { slotStart: '00:00', slotEnd: '17:00', timezone: 'Europe/London', date: '2026-10-28' }
    // 11:00 and 17:30 London (GMT).
    expect(deliveryProgress({ ...dueBy, now: new Date('2026-10-28T11:00:00Z') })).toEqual({ progress: 0, phase: 'today' })
    expect(deliveryProgress({ ...dueBy, now: new Date('2026-10-28T17:30:00Z') })).toEqual({ progress: 1, phase: 'passed' })
  })

  it('parks the van before the day arrives', () => {
    expect(deliveryProgress({ ...slot, date: '2026-09-08', now: new Date('2026-09-07T15:00:00Z') }))
      .toEqual({ progress: 0, phase: 'upcoming' })
  })

  it('still parks it on the day itself until the window opens', () => {
    // 08:00 London.
    expect(deliveryProgress({ ...slot, date: '2026-09-08', now: new Date('2026-09-08T07:00:00Z') }))
      .toEqual({ progress: 0, phase: 'today' })
  })

  it('moves it across the window', () => {
    // 11:30 London is halfway through 10:00-13:00.
    const halfway = deliveryProgress({ ...slot, date: '2026-09-08', now: new Date('2026-09-08T10:30:00Z') })
    expect(halfway?.phase).toBe('during')
    expect(halfway?.progress).toBeCloseTo(0.5, 5)
  })

  it('arrives at the end of the window and stays there', () => {
    expect(deliveryProgress({ ...slot, date: '2026-09-08', now: new Date('2026-09-08T12:00:00Z') }))
      .toEqual({ progress: 1, phase: 'passed' })
    expect(deliveryProgress({ ...slot, date: '2026-09-08', now: new Date('2026-09-10T09:00:00Z') }))
      .toEqual({ progress: 1, phase: 'passed' })
  })

  it('does not interpolate across a window it has not been given', () => {
    expect(deliveryProgress({
      date: '2026-09-08', slotStart: null, slotEnd: null,
      now: new Date('2026-09-08T11:00:00Z'), timezone: 'Europe/London',
    })).toEqual({ progress: 0, phase: 'today' })
  })

  it('treats a backwards window as no window rather than a negative one', () => {
    expect(deliveryProgress({
      date: '2026-09-08', slotStart: '13:00', slotEnd: '10:00',
      now: new Date('2026-09-08T11:00:00Z'), timezone: 'Europe/London',
    })).toEqual({ progress: 0, phase: 'today' })
  })

  it('is nothing at all without a real date', () => {
    expect(deliveryProgress({ ...slot, date: '', now: new Date() })).toBeNull()
  })
})

describe('formatClockTime', () => {
  it('says it the way a person does', () => {
    expect(formatClockTime('10:00')).toBe('10am')
    expect(formatClockTime('13:00')).toBe('1pm')
    expect(formatClockTime('09:30')).toBe('9.30am')
    expect(formatClockTime('17:45')).toBe('5.45pm')
  })

  it('names midday and midnight rather than leaving somebody to guess', () => {
    // "12pm" is genuinely ambiguous to a lot of people, and a delivery window
    // is the wrong place to find that out.
    expect(formatClockTime('12:00')).toBe('midday')
    expect(formatClockTime('00:00')).toBe('midnight')
    expect(formatClockTime('12:30')).toBe('12.30pm')
    expect(formatClockTime('00:15')).toBe('12.15am')
  })

  it('prints nothing for a time that is not one', () => {
    expect(formatClockTime('25:00')).toBe('')
  })
})

describe('formatDeliveryWindowSpoken', () => {
  it('is the window a customer reads', () => {
    expect(formatDeliveryWindowSpoken('10:00', '13:00')).toBe('between 10am and 1pm')
  })

  it('needs both ends, same as the exact form', () => {
    expect(formatDeliveryWindowSpoken('10:00', null)).toBe('')
  })

  it('says "by" for a deadline, and nothing for the whole day', () => {
    expect(formatDeliveryWindowSpoken('00:00', '17:00')).toBe('by 5pm')
    expect(formatDeliveryWindowSpoken('00:00', '23:59')).toBe('')
  })
})

describe('formatDeliveredDayRelative', () => {
  it('uses the two words anybody actually says', () => {
    expect(formatDeliveredDayRelative('2026-09-08', '2026-09-08')).toBe('today')
    expect(formatDeliveredDayRelative('2026-09-07', '2026-09-08')).toBe('yesterday')
  })

  it('writes the date down small once it is older than that', () => {
    // A weekday would be ambiguous within a week and useless after it - the
    // line under a ticked step is a record, and a record has to still make
    // sense in March.
    expect(formatDeliveredDayRelative('2026-09-06', '2026-09-08')).toBe('6/9/26')
    expect(formatDeliveredDayRelative('2025-12-31', '2026-09-08')).toBe('31/12/25')
  })

  it('looks backwards, not forwards', () => {
    // A delivery that has happened cannot be tomorrow. The forward-looking
    // formatter beside it would call 2026-09-09 'tomorrow'; this one dates it.
    expect(formatDeliveredDayRelative('2026-09-09', '2026-09-08')).toBe('9/9/26')
  })

  it('says nothing about a date that is not one', () => {
    expect(formatDeliveredDayRelative('2026-02-31', '2026-09-08')).toBe('')
    expect(formatDeliveredDayRelative('', '2026-09-08')).toBe('')
  })
})

describe('formatDeliveryDayRelative', () => {
  it('prefers the plain word where there is one', () => {
    expect(formatDeliveryDayRelative('2026-09-07', '2026-09-07')).toBe('today')
    expect(formatDeliveryDayRelative('2026-09-08', '2026-09-07')).toBe('tomorrow')
  })

  it('names the weekday for the rest of the coming week', () => {
    expect(formatDeliveryDayRelative('2026-09-09', '2026-09-07')).toBe('Wednesday')
    expect(formatDeliveryDayRelative('2026-09-13', '2026-09-07')).toBe('Sunday')
  })

  it('goes back to the date once a weekday would be ambiguous', () => {
    // Seven days out there are two Mondays in play, so the bare weekday stops
    // being an answer.
    expect(formatDeliveryDayRelative('2026-09-14', '2026-09-07')).toBe('Monday 14th of September')
  })

  it('does not say "tomorrow" about a day that has been', () => {
    expect(formatDeliveryDayRelative('2026-09-06', '2026-09-07')).toBe('Sunday 6th of September')
  })

  it('crosses a month end without arithmetic trouble', () => {
    expect(formatDeliveryDayRelative('2026-10-01', '2026-09-30')).toBe('tomorrow')
  })

  it('falls back to the full date when today is not known', () => {
    expect(formatDeliveryDayRelative('2026-09-08', '')).toBe('Tuesday 8th of September')
  })
})

describe('slotTimeFromInstant', () => {
  it('reads the wall clock in the shop timezone', () => {
    const instant = new Date('2026-09-15T10:25:00.000Z')
    expect(slotTimeFromInstant(instant, 'Europe/London')).toBe('11:25')
    expect(slotTimeFromInstant(instant, 'UTC')).toBe('10:25')
  })
})

describe('deliveryBookingForShipment', () => {
  it('prefers a slot typed in at dispatch', () => {
    expect(deliveryBookingForShipment({
      deliveryDate: '2026-09-08',
      deliverySlotStart: '10:00',
      deliverySlotEnd: '13:00',
      deliveryWindowFrom: new Date('2026-09-08T09:00:00.000Z'),
      deliveryWindowTo: new Date('2026-09-08T12:00:00.000Z'),
    }, 'Europe/London')).toEqual({
      date: '2026-09-08',
      slotStart: '10:00',
      slotEnd: '13:00',
    })
  })

  it('falls back to the courier window when nothing was typed in', () => {
    expect(deliveryBookingForShipment({
      deliveryDate: null,
      deliverySlotStart: null,
      deliverySlotEnd: null,
      deliveryWindowFrom: new Date('2026-09-15T10:25:00.000Z'),
      deliveryWindowTo: new Date('2026-09-15T11:25:00.000Z'),
    }, 'Europe/London')).toEqual({
      date: '2026-09-15',
      slotStart: '11:25',
      slotEnd: '12:25',
    })
  })
  // Order bc6bb523: today typed in, Palletways still "due tomorrow, by 17:00".
  const typedToday = {
    deliveryDate: '2026-10-27',
    deliverySlotStart: null,
    deliverySlotEnd: null,
  }

  it('keeps a typed day over the courier\'s different day', () => {
    expect(deliveryBookingForShipment({
      ...typedToday,
      deliveryWindowFrom: new Date('2026-10-28T00:00:00.000Z'),
      deliveryWindowTo: new Date('2026-10-28T17:00:00.000Z'),
    }, 'Europe/London')).toEqual({ date: '2026-10-27', slotStart: null, slotEnd: null })
  })

  it('takes the courier\'s times when they are for the typed day', () => {
    expect(deliveryBookingForShipment({
      ...typedToday,
      deliveryWindowFrom: new Date('2026-10-27T10:00:00.000Z'),
      deliveryWindowTo: new Date('2026-10-27T11:00:00.000Z'),
    }, 'Europe/London')).toEqual({ date: '2026-10-27', slotStart: '10:00', slotEnd: '11:00' })
  })

  it('lets the courier\'s new day stand over a typed day a delay missed', () => {
    expect(deliveryBookingForShipment({
      ...typedToday,
      deliveryDelay: 'rebooking',
      deliveryDelayedFrom: '2026-10-27',
      deliveryWindowFrom: new Date('2026-10-29T10:00:00.000Z'),
      deliveryWindowTo: new Date('2026-10-29T11:00:00.000Z'),
    }, 'Europe/London')).toEqual({ date: '2026-10-29', slotStart: '10:00', slotEnd: '11:00' })
  })

  // Order DW000298, 2 December 2026: no day typed, AIT's page still holding the
  // window for the day the delivery failed. Reporting the delay records that
  // day as missed and the booking empties, so the new day - typed, or the
  // courier's next one - has nothing to compete with.
  it('drops a courier-only booking once a delay names its day as missed, and takes the courier\'s next one', () => {
    const courierOnly = {
      deliveryDate: null, deliverySlotStart: null, deliverySlotEnd: null,
      deliveryWindowFrom: new Date('2026-11-30T12:35:00.000Z'),
      deliveryWindowTo: new Date('2026-11-30T14:35:00.000Z'),
    }
    expect(deliveryBookingForShipment(courierOnly, 'Europe/London')).toEqual({ date: '2026-11-30', slotStart: '12:35', slotEnd: '14:35' })
    const delayed = { ...courierOnly, deliveryDelay: 'rebooking' as const, deliveryDelayedFrom: '2026-11-30' }
    expect(deliveryBookingForShipment(delayed, 'Europe/London')).toEqual({ date: '', slotStart: null, slotEnd: null })
    expect(deliveryBookingForShipment({
      ...delayed,
      deliveryWindowFrom: new Date('2026-12-04T09:00:00.000Z'),
      deliveryWindowTo: new Date('2026-12-04T11:00:00.000Z'),
    }, 'Europe/London')).toEqual({ date: '2026-12-04', slotStart: '09:00', slotEnd: '11:00' })
  })
})

describe('dispatchDeliveryVars', () => {
  const parcel = (deliveryDate: string | null, deliverySlotStart: string | null = null, deliverySlotEnd: string | null = null) =>
    ({ deliveryDate, deliverySlotStart, deliverySlotEnd })

  it('gives the day alone when no window was booked', () => {
    expect(dispatchDeliveryVars([parcel('2026-09-29')], null)).toEqual({
      deliveryDay: 'Tuesday 29th of September',
      deliveryWindow: '',
      deliveryWhen: 'Tuesday 29th of September',
      hasDeliveryDay: 'true',
      hasDeliveryWindow: 'false',
      parcelCount: '1',
      hasSeveralParcels: 'false',
    })
  })

  it('joins the window on when there is one', () => {
    const out = dispatchDeliveryVars([parcel('2026-09-29', '10:00', '13:00')], null)
    expect(out.deliveryWhen).toBe('Tuesday 29th of September, between 10:00 and 13:00')
    expect(out.hasDeliveryWindow).toBe('true')
  })

  it('says nothing when no parcel has a day', () => {
    expect(dispatchDeliveryVars([parcel(null), parcel('not a date')], null).hasDeliveryDay).toBe('false')
    expect(dispatchDeliveryVars([], null).deliveryWhen).toBe('')
  })

  it('says nothing when parcels arrive on different days', () => {
    expect(dispatchDeliveryVars([parcel('2026-09-29'), parcel('2026-10-01')], null).deliveryDay).toBe('')
  })

  it('gives the shared day but no window when the windows differ', () => {
    const out = dispatchDeliveryVars([parcel('2026-09-29', '10:00', '13:00'), parcel('2026-09-29', '13:00', '16:00')], null)
    expect(out.deliveryWhen).toBe('Tuesday 29th of September')
    expect(out.hasDeliveryWindow).toBe('false')
  })

  it('ignores an undated parcel alongside a dated one', () => {
    expect(dispatchDeliveryVars([parcel(null), parcel('2026-09-29')], null).deliveryDay).toBe('Tuesday 29th of September')
  })
})

describe('formatDeliveryDayWhen', () => {
  it('says today and tomorrow, across a month end too', () => {
    expect(formatDeliveryDayWhen('2026-11-25', '2026-11-25')).toBe('today')
    expect(formatDeliveryDayWhen('2026-11-26', '2026-11-25')).toBe('tomorrow')
    expect(formatDeliveryDayWhen('2026-12-01', '2026-11-30')).toBe('tomorrow')
  })

  it('gives the full date from the day after tomorrow, and for a day gone', () => {
    expect(formatDeliveryDayWhen('2026-11-27', '2026-11-25')).toBe('Friday 27th of November')
    expect(formatDeliveryDayWhen('2026-11-24', '2026-11-25')).toBe('Tuesday 24th of November')
  })

  it('falls back to the date with no usable today, and to nothing with no day', () => {
    expect(formatDeliveryDayWhen('2026-11-25', '')).toBe('Wednesday 25th of November')
    expect(formatDeliveryDayWhen('', '2026-11-25')).toBe('')
  })
})
