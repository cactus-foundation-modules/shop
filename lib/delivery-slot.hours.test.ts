import { describe, it, expect } from 'vitest'
import {
  clampToDeliveryHours,
  deliveryBookingForShipment,
  deliveryHoursFromConfig,
  dispatchDeliveryVars,
} from '@/modules/shop/lib/delivery-slot'

const HOURS = { start: '08:00', end: '18:00' }

describe('deliveryHoursFromConfig', () => {
  it('reads a pair of times', () => {
    expect(deliveryHoursFromConfig({ deliveryHoursStart: '08:00', deliveryHoursEnd: '18:00' })).toEqual(HOURS)
  })

  it('is off when either end is missing, or the end is not after the start', () => {
    expect(deliveryHoursFromConfig({})).toBeNull()
    expect(deliveryHoursFromConfig({ deliveryHoursStart: '08:00', deliveryHoursEnd: '' })).toBeNull()
    expect(deliveryHoursFromConfig({ deliveryHoursStart: '18:00', deliveryHoursEnd: '08:00' })).toBeNull()
    expect(deliveryHoursFromConfig({ deliveryHoursStart: '08:00', deliveryHoursEnd: '08:00' })).toBeNull()
  })
})

describe('clampToDeliveryHours', () => {
  it('trims a window that starts before the shop does', () => {
    expect(clampToDeliveryHours('07:00', '10:00', HOURS)).toEqual({ slotStart: '08:00', slotEnd: '10:00' })
  })

  it('trims a window that runs past the shop’s last delivery', () => {
    expect(clampToDeliveryHours('17:00', '19:00', HOURS)).toEqual({ slotStart: '17:00', slotEnd: '18:00' })
  })

  it('trims both ends of a window wider than the day', () => {
    expect(clampToDeliveryHours('06:00', '20:00', HOURS)).toEqual({ slotStart: '08:00', slotEnd: '18:00' })
  })

  it('leaves a window inside the hours alone', () => {
    expect(clampToDeliveryHours('10:00', '13:00', HOURS)).toEqual({ slotStart: '10:00', slotEnd: '13:00' })
  })

  it('leaves a window wholly outside the hours as the courier gave it', () => {
    expect(clampToDeliveryHours('18:30', '20:00', HOURS)).toEqual({ slotStart: '18:30', slotEnd: '20:00' })
    expect(clampToDeliveryHours('06:00', '08:00', HOURS)).toEqual({ slotStart: '06:00', slotEnd: '08:00' })
  })

  it('trims only the end of a deadline, so it stays a deadline', () => {
    expect(clampToDeliveryHours('00:00', '19:00', HOURS)).toEqual({ slotStart: '00:00', slotEnd: '18:00' })
    expect(clampToDeliveryHours('00:00', '17:00', HOURS)).toEqual({ slotStart: '00:00', slotEnd: '17:00' })
  })

  it('leaves the whole day, missing times, and no hours alone', () => {
    expect(clampToDeliveryHours('00:00', '23:59', HOURS)).toEqual({ slotStart: '00:00', slotEnd: '23:59' })
    expect(clampToDeliveryHours(null, null, HOURS)).toEqual({ slotStart: null, slotEnd: null })
    expect(clampToDeliveryHours('07:00', '10:00', null)).toEqual({ slotStart: '07:00', slotEnd: '10:00' })
  })
})

describe('deliveryBookingForShipment with delivery hours', () => {
  const base = {
    deliveryDate: null as string | null,
    deliverySlotStart: null as string | null,
    deliverySlotEnd: null as string | null,
    deliveryWindowFrom: null as Date | null,
    deliveryWindowTo: null as Date | null,
    deliveryDelay: null,
    deliveryDelayedFrom: null,
  }

  it('trims a slot typed on the parcel', () => {
    const parcel = { ...base, deliveryDate: '2026-12-18', deliverySlotStart: '07:00', deliverySlotEnd: '10:00' }
    expect(deliveryBookingForShipment(parcel, 'Europe/London', { hours: HOURS }))
      .toEqual({ date: '2026-12-18', slotStart: '08:00', slotEnd: '10:00' })
    // Without the hours, exactly as typed.
    expect(deliveryBookingForShipment(parcel, 'Europe/London'))
      .toEqual({ date: '2026-12-18', slotStart: '07:00', slotEnd: '10:00' })
  })

  it('trims the courier’s own tracking window', () => {
    const parcel = {
      ...base,
      // 17:00 to 19:00 in London in December (GMT).
      deliveryWindowFrom: new Date('2026-12-18T17:00:00Z'),
      deliveryWindowTo: new Date('2026-12-18T19:00:00Z'),
    }
    expect(deliveryBookingForShipment(parcel, 'Europe/London', { hours: HOURS }))
      .toEqual({ date: '2026-12-18', slotStart: '17:00', slotEnd: '18:00' })
  })

  it('keeps a day with no window as a day', () => {
    const parcel = { ...base, deliveryDate: '2026-12-18' }
    expect(deliveryBookingForShipment(parcel, 'Europe/London', { hours: HOURS }))
      .toEqual({ date: '2026-12-18', slotStart: null, slotEnd: null })
  })
})

describe('dispatchDeliveryVars with delivery hours', () => {
  it('words the trimmed window', () => {
    const out = dispatchDeliveryVars(
      [{ deliveryDate: '2026-12-18', deliverySlotStart: '07:00', deliverySlotEnd: '10:00' }],
      HOURS,
    )
    expect(out.deliveryWindow).toBe('between 08:00 and 10:00')
    expect(out.deliveryWhen).toBe('Friday 18th of December, between 08:00 and 10:00')
  })
})
