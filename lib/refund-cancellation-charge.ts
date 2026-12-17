// A cancellation charge kept back out of a refund.
//
// The worked example: a customer cancels after the order has gone to the
// courier, and the shop keeps a fixed sum for the trouble - the rest goes back.
// The refund is still a refund of the items (the stock comes back, the credit
// note names them), only for less money than they were sold at.
//
// lib/db/refunds.ts already takes a line refunded for less than its full value
// (it caps the most a line may send back, never the least), and the credit note
// works its VAT out from what each line actually sent back. So keeping a charge
// is nothing more than taking it off the lines before they are sent, and this
// is where that sum is done: share it across the lines, and the delivery where
// that is going back too, in proportion to what each was going to send back.
//
// Dependency-free, like lib/request-refund-lines.ts, because it is money and
// deserves testing on its own.

export type ChargeableRefundLine = { orderItemId: string; quantity: number; amount: number }

export type CancellationChargeOutcome =
  | { ok: true; items: ChargeableRefundLine[]; shippingAmount: number; refund: number; kept: number }
  | { ok: false; error: string }

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/**
 * Takes `charge` (tax included, as the customer sees money) off a refund made
 * of `items` and `shippingAmount`, shared in proportion to each part.
 *
 * Shared rather than taken off one line so the credit note's VAT stays honest:
 * every line keeps the same proportion of tax it was sold with, whichever rate
 * that was. Rounded to the penny part by part; the pennies that rounding gains
 * or loses go on the largest part (the first of any tie), so the parts always
 * add up to exactly the refund less the charge.
 *
 * Refuses a charge that would leave nothing to refund: keeping the whole lot is
 * not a refund, and a refund of nothing is turned down further on anyway.
 */
export function keepCancellationCharge(
  items: ChargeableRefundLine[],
  shippingAmount: number,
  charge: number,
): CancellationChargeOutcome {
  const lines = items.map((item) => ({ ...item, amount: round2(item.amount) }))
  const delivery = round2(Math.max(shippingAmount, 0))
  const gross = round2(lines.reduce((sum, line) => sum + line.amount, 0) + delivery)
  const kept = round2(charge)

  if (!Number.isFinite(kept) || kept < 0) return { ok: false, error: 'The cancellation charge must be nothing, or an amount.' }
  if (kept === 0) return { ok: true, items: lines, shippingAmount: delivery, refund: gross, kept: 0 }
  if (kept >= gross) {
    return { ok: false, error: `The cancellation charge must be less than the ${gross.toFixed(2)} being refunded.` }
  }

  // The parts in one list: each line, then the delivery as the last part.
  const parts = [...lines.map((line) => line.amount), delivery]
  const taken = parts.map((part) => round2((kept * part) / gross))
  // A penny at a time, largest part first, and never taking a part below
  // nothing or above what it was - so a sliver of a line cannot be sent
  // negative by the rounding of a big one.
  const byLargest = parts
    .map((amount, index) => ({ amount, index }))
    .sort((a, b) => b.amount - a.amount || a.index - b.index)
  let drift = Math.round((kept - taken.reduce((sum, t) => sum + t, 0)) * 100)
  while (drift !== 0) {
    const step = drift > 0 ? 1 : -1
    const target = byLargest.find(({ amount, index }) => {
      const next = round2(taken[index]! + step / 100)
      return next >= 0 && next <= amount
    })
    // Unreachable while kept < gross: there is always a penny of room somewhere.
    if (!target) return { ok: false, error: 'The cancellation charge could not be shared across this refund.' }
    taken[target.index] = round2(taken[target.index]! + step / 100)
    drift -= step
  }

  const out = lines.map((line, index) => ({ ...line, amount: round2(line.amount - taken[index]!) }))
  const deliveryOut = round2(delivery - taken[taken.length - 1]!)
  return { ok: true, items: out, shippingAmount: deliveryOut, refund: round2(gross - kept), kept }
}
