import { describe, expect, it } from 'vitest'
import { keepCancellationCharge } from '@/modules/shop/lib/refund-cancellation-charge'

const sum = (lines: { amount: number }[]) => Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100

describe('keepCancellationCharge', () => {
  it('takes a flat charge off a two-line order in proportion, to the penny', () => {
    // Two lines on an EXCLUSIVE shop: 200 + 40 VAT, and 187 + 37.40 VAT.
    const outcome = keepCancellationCharge(
      [{ orderItemId: 'a', quantity: 1, amount: 240 }, { orderItemId: 'b', quantity: 1, amount: 224.4 }],
      0,
      80,
    )
    if (!outcome.ok) throw new Error(outcome.error)
    expect(outcome.refund).toBe(384.4)
    expect(outcome.kept).toBe(80)
    expect(sum(outcome.items) + outcome.shippingAmount).toBe(384.4)
    // 80 * 240 / 464.40 = 41.34; 80 * 224.40 / 464.40 = 38.66
    expect(outcome.items.map((l) => l.amount)).toEqual([198.66, 185.74])
    // Quantities are untouched: the items are still the items being refunded.
    expect(outcome.items.map((l) => l.quantity)).toEqual([1, 1])
  })

  it('shares the charge with delivery that is going back too', () => {
    const outcome = keepCancellationCharge([{ orderItemId: 'a', quantity: 2, amount: 90 }], 10, 20)
    if (!outcome.ok) throw new Error(outcome.error)
    expect(outcome.items[0]!.amount).toBe(72)
    expect(outcome.shippingAmount).toBe(8)
    expect(outcome.refund).toBe(80)
  })

  it('leaves the refund alone when there is no charge', () => {
    const outcome = keepCancellationCharge([{ orderItemId: 'a', quantity: 1, amount: 12.34 }], 0, 0)
    expect(outcome).toEqual({ ok: true, items: [{ orderItemId: 'a', quantity: 1, amount: 12.34 }], shippingAmount: 0, refund: 12.34, kept: 0 })
  })

  it('refuses a charge that would keep the whole refund, or more', () => {
    expect(keepCancellationCharge([{ orderItemId: 'a', quantity: 1, amount: 50 }], 0, 50).ok).toBe(false)
    expect(keepCancellationCharge([{ orderItemId: 'a', quantity: 1, amount: 50 }], 0, 60).ok).toBe(false)
    expect(keepCancellationCharge([{ orderItemId: 'a', quantity: 1, amount: 50 }], 0, -1).ok).toBe(false)
    expect(keepCancellationCharge([{ orderItemId: 'a', quantity: 1, amount: 50 }], 0, Number.NaN).ok).toBe(false)
  })

  it('always adds up exactly and never sends a part negative, whatever the pennies do', () => {
    const lines = [
      { orderItemId: 'a', quantity: 1, amount: 0.01 },
      { orderItemId: 'b', quantity: 1, amount: 0.01 },
      { orderItemId: 'c', quantity: 3, amount: 99.99 },
      { orderItemId: 'd', quantity: 1, amount: 33.33 },
    ]
    for (const charge of [0.01, 0.02, 0.03, 1, 33.33, 66.67, 100, 133.33]) {
      const outcome = keepCancellationCharge(lines, 0.01, charge)
      if (!outcome.ok) throw new Error(`${charge}: ${outcome.error}`)
      const back = Math.round((sum(outcome.items) + outcome.shippingAmount) * 100) / 100
      expect(back).toBe(Math.round((133.35 - charge) * 100) / 100)
      for (const line of outcome.items) expect(line.amount).toBeGreaterThanOrEqual(0)
      expect(outcome.shippingAmount).toBeGreaterThanOrEqual(0)
      outcome.items.forEach((line, i) => expect(line.amount).toBeLessThanOrEqual(lines[i]!.amount))
    }
  })
})
