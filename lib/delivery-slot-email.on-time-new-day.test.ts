import { describe, expect, it, vi } from 'vitest'

// Pure date logic only; the module's other imports are stubbed so nothing
// reaches a database.
vi.mock('@/modules/shop/lib/db/shipments', () => ({}))
vi.mock('@/modules/shop/lib/db/orders', () => ({}))
vi.mock('@/modules/shop/lib/order-notify', () => ({}))
vi.mock('@/modules/shop/lib/config', () => ({}))
vi.mock('@/modules/shop/lib/order-line-due-date', () => ({}))

const { isOnTimeNewDay } = await import('./delivery-slot-email')

describe('isOnTimeNewDay', () => {
  it('is on time when the new day is before the due date', () => {
    expect(isOnTimeNewDay('2026-12-10', ['2026-12-12'])).toBe(true)
  })

  it('is on time on the due date itself', () => {
    expect(isOnTimeNewDay('2026-12-12', ['2026-12-12'])).toBe(true)
  })

  it('is not on time when later than the due date', () => {
    expect(isOnTimeNewDay('2026-12-13', ['2026-12-12'])).toBe(false)
  })

  it('is not on time when no due date is known', () => {
    expect(isOnTimeNewDay('2026-12-10', [])).toBe(false)
    expect(isOnTimeNewDay('2026-12-10', [undefined, null])).toBe(false)
  })

  it('is not on time without a new day', () => {
    expect(isOnTimeNewDay(null, ['2026-12-12'])).toBe(false)
  })

  it('is decided by the earliest of several due dates', () => {
    expect(isOnTimeNewDay('2026-12-10', ['2026-12-10', '2026-12-16', undefined])).toBe(true)
    expect(isOnTimeNewDay('2026-12-14', ['2026-12-10', '2026-12-15'])).toBe(false)
  })
})
