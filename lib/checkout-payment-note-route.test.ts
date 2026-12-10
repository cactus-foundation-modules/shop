import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

// Picking a payment method must create nothing. The checkout used to prepare an
// order the moment a method was picked, partly so bank transfer could show its
// bank details - which left a real, unannounced order behind for every shopper
// who only looked. The details now come from the payment-note route, which
// writes nothing, so these tests pin both halves: the details arrive, and the
// route has no way to make an order.

const createPendingOrder = vi.fn()
const createCheckoutDraft = vi.fn()

vi.mock('@/lib/auth/rate-limit', () => ({ getClientIp: async () => '1.2.3.4' }))
vi.mock('@/modules/shop/lib/rate-limit', () => ({ checkInMemoryRateLimit: () => true }))
vi.mock('@/modules/shop/lib/access', () => ({ shopClosedResponse: async () => null }))
vi.mock('@/modules/shop/lib/checkout', () => ({ resolveCartLines: async () => [] }))
vi.mock('@/modules/shop/lib/order-payment-state', () => ({ previewOrderPaymentNotes: async () => [] }))
vi.mock('@/modules/shop/lib/config', () => ({
  getShopConfigCached: async () => ({
    bankTransferInstructions: '  Sort code 00-00-00\nAccount 12345678  ',
    cashInstructions: '',
  }),
}))
vi.mock('@/modules/shop/lib/db/orders', () => ({ createPendingOrder }))
vi.mock('@/modules/shop/lib/checkout-draft', () => ({ createCheckoutDraft }))

const { POST } = await import('@/modules/shop/app/api/public/checkout/payment-note/route')

function ask(paymentMethod: string) {
  return POST(new NextRequest('http://localhost/api/m/shop/public/checkout/payment-note', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lines: [], paymentMethod }),
  }))
}

describe('payment-note route', () => {
  it('hands back the bank details for bank transfer, trimmed', async () => {
    const res = await ask('BANK_TRANSFER')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ notes: [], instructions: 'Sort code 00-00-00\nAccount 12345678' })
  })

  it('says nothing about instructions where the shop holds none', async () => {
    expect(await (await ask('CASH')).json()).toEqual({ notes: [] })
    expect(await (await ask('SQUARE')).json()).toEqual({ notes: [] })
  })

  it('never creates an order or a checkout draft', async () => {
    await ask('BANK_TRANSFER')
    await ask('SQUARE')
    expect(createPendingOrder).not.toHaveBeenCalled()
    expect(createCheckoutDraft).not.toHaveBeenCalled()
  })
})
