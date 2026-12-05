import { describe, expect, it, vi } from 'vitest'

// An order with a line sold on an estimated date (LineMetaBatch.estimated, set by
// a delivery service switched to "Show dates as estimates") tells its emails so,
// so they stop calling the date a "by" date.

const queryRaw = vi.hoisted(() => vi.fn())
vi.mock('@/lib/db/prisma', () => ({ prisma: { $queryRaw: queryRaw } }))

const { estimatedDateVars } = await import('@/modules/shop/lib/order-notify')

describe('estimatedDateVars', () => {

  it('is true when any line carries an estimated date', async () => {
    queryRaw.mockResolvedValueOnce([{ estimated: true }])
    expect(await estimatedDateVars('order-1')).toEqual({ hasEstimatedDates: 'true' })
  })

  it('is false when none does', async () => {
    queryRaw.mockResolvedValueOnce([{ estimated: false }])
    expect(await estimatedDateVars('order-1')).toEqual({ hasEstimatedDates: 'false' })
  })

  it('falls back to the plain wording when the read fails', async () => {
    queryRaw.mockImplementationOnce(async () => { throw new Error('down') })
    expect(await estimatedDateVars('order-1')).toEqual({ hasEstimatedDates: 'false' })
  })
})
