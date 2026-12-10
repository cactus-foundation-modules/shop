import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { checkInMemoryRateLimit } from '@/modules/shop/lib/rate-limit'
import { getClientIp } from '@/lib/auth/rate-limit'
import { resolveCartLines } from '@/modules/shop/lib/checkout'
import { shopClosedResponse } from '@/modules/shop/lib/access'
import { previewOrderPaymentNotes } from '@/modules/shop/lib/order-payment-state'
import { CheckoutLinesSchema, checkoutLinesRefusal } from '@/modules/shop/lib/checkout-lines'
import { getShopConfigCached } from '@/modules/shop/lib/config'
import { manualPaymentInstructions } from '@/modules/shop/lib/payment-instructions'

const Body = z.object({
  lines: CheckoutLinesSchema,
  paymentMethod: z.string().min(1),
})

// PUBLIC, and creates nothing. Says what the chosen payment method means for
// this cart - a pay-later method's effect on delivery dates, say - at the moment
// the shopper picks it, rather than after they have filled in the whole checkout
// and ticked every box, which is when the order-creating route finally answers
// the same question. See lib/order-payment-state.ts (previewOrderPaymentNotes).
//
// Nothing here writes: no order row, no provider intent, no line restatement. An
// unavailable line is not an error either - the note is about the method, and
// the cart's own validation already tells the shopper about the line.
export async function POST(request: NextRequest) {
  // Each call prices the whole cart against the database. The browser calls it
  // on every cart change, so the ceiling is generous - it is here to stop a
  // script hammering it, not to get in a shopper's way.
  if (!checkInMemoryRateLimit(`shop_payment_note:${await getClientIp()}`, 30, 60_000)) {
    return NextResponse.json({ error: 'Too many requests - please wait a moment and try again.' }, { status: 429 })
  }
  const closed = await shopClosedResponse()
  if (closed) return closed

  const parsed = Body.safeParse(await request.json())
  if (!parsed.success) return NextResponse.json({ error: checkoutLinesRefusal(parsed.error) ?? 'Invalid request' }, { status: 400 })

  const lines = await resolveCartLines(parsed.data.lines)
  const notes = await previewOrderPaymentNotes(parsed.data.paymentMethod, lines.filter((l) => l.available))

  // Where to send the money, for bank transfer and cash. These used to arrive
  // with the order-creating route's answer, which the checkout called the moment
  // a method was picked - and so picking bank transfer, just to read the bank
  // details, wrote a real order the shopper had never placed. Orders are now
  // made only on "Place order", so the details come from here instead: they are
  // the shop's own published wording and need no order to be shown.
  const instructions = manualPaymentInstructions(parsed.data.paymentMethod, await getShopConfigCached())

  return NextResponse.json({ notes, ...(instructions ? { instructions } : {}) })
}
