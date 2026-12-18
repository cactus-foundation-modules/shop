import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { ShpOrderStatus } from '@/modules/shop/lib/types'

// Marking an order complete records whatever no parcel was recorded for, the
// way marking it dispatched always has. Without it an order taken straight to
// Completed kept its units as "still to send" and a pre-order line on it never
// took its stock off (that only happens in createShipment). The reads, the
// parcel write and the send are mocked; what is asserted is which parcel gets
// recorded, when, and that the customer's email is not changed by it.

type Parcel = { id: string; deliveredAt: Date | null; deliveredNotifiedAt: Date | null; signedBy: string | null; items: Array<{ orderItemId: string; quantity: number }> }

const state: {
  status: ShpOrderStatus
  completedOrderEmail: 'completed' | 'delivered'
  parcels: Parcel[]
  outstanding: Array<{ orderItemId: string; outstandingQty: number }>
  shipmentFails: boolean
} = { status: 'PREPARING', completedOrderEmail: 'completed', parcels: [], outstanding: [], shipmentFails: false }

const events: string[] = []
const recorded: Array<{ orderId: string; items: Array<{ orderItemId: string; quantity: number }>; notes?: string }> = []
const sent: Array<{ trigger: string; vars: Record<string, string> }> = []

vi.mock('@/modules/shop/lib/db/orders', () => ({
  getOrderById: async (id: string) => ({
    id,
    orderNumber: 'ORD-1',
    customerName: 'Sam',
    customerEmail: 's@example.test',
    status: state.status,
    kind: 'STANDARD',
    total: '100',
    shippingAddress: { line1: '1 Road', city: 'Town', postcode: 'AB1 2CD', country: 'GB' },
    parentOrderId: null,
    askForReview: false,
  }),
  getOrderItems: async () => [],
  outstandingPreOrderItems: async () => [],
  releasePreOrderAllocationForOrder: async () => {},
  addOrderNote: async () => {},
  updateOrderStatus: async (_id: string, status: ShpOrderStatus) => {
    const changed = state.status !== status
    state.status = status
    return changed
  },
}))
vi.mock('@/modules/shop/lib/db/shipments', () => ({
  getShipmentsForOrder: async () => state.parcels,
  getOrderDispatchSummary: async () => ({
    lines: state.outstanding.map((l) => ({ ...l, productName: l.orderItemId })),
    fullyDispatched: state.outstanding.every((l) => l.outstandingQty === 0),
  }),
  allShipmentsDelivered: async () => state.parcels.length > 0 && state.parcels.every((p) => p.deliveredAt),
  // As the real one does: the parcel lands on the order, undelivered.
  createShipment: async (input: { orderId: string; items: Array<{ orderItemId: string; quantity: number }>; notes?: string }) => {
    events.push('parcel')
    if (state.shipmentFails) return { ok: false, status: 409, error: 'busy' }
    recorded.push(input)
    state.parcels.push({ id: `auto-${recorded.length}`, deliveredAt: null, deliveredNotifiedAt: null, signedBy: null, items: input.items })
    for (const line of state.outstanding) line.outstandingQty = 0
    return { ok: true }
  },
  claimDeliveredNotifications: async () => [],
}))
vi.mock('@/modules/shop/lib/config', () => ({
  getShopConfigCached: async () => ({ shopTitle: 'Shop', currencySymbol: '£', completedOrderEmail: state.completedOrderEmail }),
}))
vi.mock('@/modules/shop/lib/order-notify', () => ({
  notifyOrderCustomer: async (trigger: string, _order: unknown, vars: Record<string, string>) => {
    events.push(`email:${trigger}`)
    sent.push({ trigger, vars })
  },
}))
vi.mock('@/modules/shop/lib/order-email-attachments', () => ({ gatherOrderEmailAttachments: async () => ({ attachments: [], vars: {} }) }))
vi.mock('@/modules/shop/lib/invoice-attachment', () => ({ invoiceEmailAttachment: async () => null }))
vi.mock('@/modules/shop/lib/invoices', () => ({ issueInvoiceForOrder: async () => ({ ok: true }), shouldIssueOn: () => false }))
vi.mock('@/modules/shop/lib/order-completed-hooks', () => ({ notifyOrderCompleted: async () => { events.push('completed-hook') } }))
vi.mock('@/modules/shop/lib/order-status-money', () => ({ statusChangeRefusal: () => null }))
vi.mock('@/modules/shop/lib/order-items-email', () => ({ renderOrderItemsEmailTable: async () => '', renderOrderItemsTable: () => '' }))
vi.mock('@/modules/shop/lib/email', () => ({ customerReferenceVars: () => ({}) }))
vi.mock('@/modules/shop/lib/delivery-slot', () => ({ dispatchDeliveryVars: () => ({}), deliveryHoursFromConfig: () => null }))
vi.mock('@/modules/shop/lib/order-tracking', () => ({ orderTrackingUrl: () => '' }))
vi.mock('@/modules/shop/lib/order-display', () => ({ formatDeliveredDay: () => 'Tuesday the 8th of December' }))
vi.mock('@/lib/config/timezone.server', () => ({ getSiteTimezone: async () => 'Europe/London' }))
vi.mock('@/lib/config/env', () => ({ getSiteUrl: () => 'https://shop.test' }))
vi.mock('@/modules/shop/lib/order-item-email-media', () => ({
  orderItemEmailMedia: async () => ({ imageFor: () => null, linkFor: () => null }),
}))
vi.mock('@/lib/email/blocks', () => ({ escapeHtml: (s: string) => s }))

const { applyOrderStatusChange } = await import('@/modules/shop/lib/order-status')

const DAY = new Date('2026-12-08T11:00:00Z')
const COMPLETE_NOTE = 'Recorded automatically when the order was marked as complete.'

function move(status: ShpOrderStatus) {
  return applyOrderStatusChange({ orderId: 'o1', status, sendEmail: true, byHand: true })
}

beforeEach(() => {
  state.status = 'PREPARING'
  state.completedOrderEmail = 'completed'
  state.parcels = []
  state.outstanding = []
  state.shipmentFails = false
  events.length = 0
  recorded.length = 0
  sent.length = 0
})

describe('marking an order complete', () => {
  it('records one parcel for everything no parcel was recorded for', async () => {
    state.outstanding = [{ orderItemId: 'chair', outstandingQty: 13 }, { orderItemId: 'desk', outstandingQty: 2 }]
    const result = await move('COMPLETED')
    expect(result).toEqual({ ok: true, changed: true })
    expect(recorded).toEqual([{
      orderId: 'o1',
      items: [{ orderItemId: 'chair', quantity: 13 }, { orderItemId: 'desk', quantity: 2 }],
      notes: COMPLETE_NOTE,
    }])
  })

  it('records only what is left on a part-sent order', async () => {
    state.outstanding = [{ orderItemId: 'chair', outstandingQty: 0 }, { orderItemId: 'desk', outstandingQty: 1 }]
    await move('COMPLETED')
    expect(recorded[0]?.items).toEqual([{ orderItemId: 'desk', quantity: 1 }])
  })

  it('records nothing when everything has already gone', async () => {
    state.outstanding = [{ orderItemId: 'chair', outstandingQty: 0 }]
    await move('COMPLETED')
    expect(events).not.toContain('parcel')
  })

  it('records nothing when the order was already complete', async () => {
    state.status = 'COMPLETED'
    state.outstanding = [{ orderItemId: 'chair', outstandingQty: 13 }]
    const result = await move('COMPLETED')
    expect(result).toEqual({ ok: true, changed: false })
    expect(events).not.toContain('parcel')
  })

  it('tells the customer first, and the other modules after', async () => {
    state.outstanding = [{ orderItemId: 'chair', outstandingQty: 1 }]
    await move('COMPLETED')
    expect(events).toEqual(['email:STATUS_COMPLETED', 'parcel', 'completed-hook'])
  })

  // Every real parcel is in, one unit went without one. The email may say
  // "the last of it on Tuesday" - the accounting parcel must not take that
  // out by being recorded first.
  it('leaves the delivered day in the customer email', async () => {
    state.completedOrderEmail = 'delivered'
    state.parcels = [{ id: 'p1', deliveredAt: DAY, deliveredNotifiedAt: null, signedBy: 'Pat', items: [{ orderItemId: 'chair', quantity: 1 }] }]
    state.outstanding = [{ orderItemId: 'desk', outstandingQty: 1 }]
    await move('COMPLETED')
    expect(sent).toHaveLength(1)
    expect(sent[0]?.trigger).toBe('ORDER_DELIVERED')
    expect(sent[0]?.vars.hasDeliveredOn).toBe('true')
    expect(recorded).toHaveLength(1)
  })

  it('still completes, and still tells the other modules, when the parcel cannot be written', async () => {
    state.shipmentFails = true
    state.outstanding = [{ orderItemId: 'chair', outstandingQty: 1 }]
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await move('COMPLETED')
    expect(result).toEqual({ ok: true, changed: true })
    expect(events).toContain('completed-hook')
    expect(errors).toHaveBeenCalled()
    errors.mockRestore()
  })
})

describe('marking an order dispatched', () => {
  it('still records the rest as one parcel, before the email', async () => {
    state.outstanding = [{ orderItemId: 'chair', outstandingQty: 3 }]
    await move('SHIPPED')
    expect(recorded).toEqual([{
      orderId: 'o1',
      items: [{ orderItemId: 'chair', quantity: 3 }],
      notes: 'Recorded automatically when the order was marked as dispatched.',
    }])
    expect(events.indexOf('parcel')).toBeLessThan(events.findIndex((e) => e.startsWith('email:')))
  })
})
