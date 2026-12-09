import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { ShpOrderStatus } from '@/modules/shop/lib/types'

// "Part of your order has arrived" and "everything has arrived". The reads and
// the send are mocked; what is asserted is which email goes for which delivery,
// that each parcel is told once, and that the instructions asked for on a part
// delivery are for that parcel's lines only.

type Parcel = {
  id: string
  deliveredAt: Date | null
  deliveredNotifiedAt: Date | null
  quietCustomerEmails: boolean
  signedBy: string | null
  carrier: string | null
  trackingNumber: string | null
  items: Array<{ orderItemId: string; quantity: number }>
}

const state: {
  status: ShpOrderStatus
  kind: 'STANDARD' | 'REPLACEMENT'
  parcels: Parcel[]
  outstanding: Record<string, number>
  claimable: Set<string>
} = { status: 'SHIPPED', kind: 'STANDARD', parcels: [], outstanding: {}, claimable: new Set() }

const sent: Array<{ trigger: string; vars: Record<string, string>; opts?: { attachments?: unknown[]; shipmentId?: string } }> = []
const gathered: Array<{ trigger: string; only?: string[] }> = []

vi.mock('@/modules/shop/lib/db/orders', () => ({
  getOrderById: async (id: string) => ({ id, orderNumber: 'DW1', customerName: 'Sam', customerEmail: 's@example.test', status: state.status, kind: state.kind }),
}))
vi.mock('@/modules/shop/lib/db/shipments', () => ({
  getShipmentsForOrder: async () => state.parcels,
  claimDeliveredNotifications: async (_orderId: string, ids: string[]) => {
    const won = ids.filter((id) => state.claimable.has(id))
    for (const id of won) state.claimable.delete(id)
    return won
  },
  getOrderDispatchSummary: async () => ({
    lines: [
      { orderItemId: 'chair', productName: 'Chair', outstandingQty: state.outstanding.chair ?? 0 },
      { orderItemId: 'desk', productName: 'Desk', outstandingQty: state.outstanding.desk ?? 0 },
    ],
  }),
}))
vi.mock('@/modules/shop/lib/config', () => ({ getShopConfigCached: async () => ({ shopTitle: 'Deskshop' }) }))
vi.mock('@/modules/shop/lib/order-notify', () => ({
  notifyOrderCustomer: async (trigger: string, _order: unknown, vars: Record<string, string>, opts?: { attachments?: unknown[]; shipmentId?: string }) => {
    sent.push({ trigger, vars, opts })
  },
}))
vi.mock('@/modules/shop/lib/order-email-attachments', () => ({
  gatherOrderEmailAttachments: async (trigger: string, _order: unknown, only?: string[]) => {
    gathered.push({ trigger, only })
    return { attachments: [{ filename: 'instructions.pdf' }], vars: { hasInstructions: 'true', hasNoInstructions: 'false', instructionsList: '<ul></ul>' } }
  },
}))
vi.mock('@/modules/shop/lib/order-status', () => ({ orderStatusEmailVars: async () => ({ orderNumber: 'DW1' }) }))
vi.mock('@/modules/shop/lib/replacement-emails', () => ({ replacementDeliveryVars: async () => ({ hasDeliveredOn: 'false' }) }))
vi.mock('@/modules/shop/lib/invoice-attachment', () => ({ invoiceEmailAttachment: async () => ({ filename: 'invoice.pdf' }) }))
vi.mock('@/modules/shop/lib/order-items-email', () => ({
  renderOrderItemsTable: (lines: Array<{ name: string; quantity: number }>) => lines.map((l) => `${l.quantity}x${l.name}`).join(','),
}))
vi.mock('@/modules/shop/lib/order-item-email-media', () => ({
  orderItemEmailMedia: async () => ({ imageFor: () => null, linkFor: () => null }),
}))
vi.mock('@/modules/shop/lib/order-display', () => ({ formatDeliveredDay: () => 'Tuesday the 8th of December' }))
vi.mock('@/modules/shop/lib/email', () => ({ customerReferenceVars: () => ({}) }))
vi.mock('@/lib/config/timezone.server', () => ({ getSiteTimezone: async () => 'Europe/London' }))

function first() {
  const email = sent[0]
  if (!email) throw new Error('no email was sent')
  return email
}

const { notifyDeliveredParcels, unitsStillToCome } = await import('@/modules/shop/lib/delivered-email')

function parcel(id: string, delivered: boolean, items: Parcel['items'], extra: Partial<Parcel> = {}): Parcel {
  return {
    id,
    deliveredAt: delivered ? new Date() : null,
    deliveredNotifiedAt: null,
    quietCustomerEmails: false,
    signedBy: null,
    carrier: null,
    trackingNumber: null,
    items,
    ...extra,
  }
}

describe('unitsStillToCome', () => {
  it('adds what was never dispatched to what is on an undelivered parcel', () => {
    const left = unitsStillToCome(
      [{ orderItemId: 'chair', outstandingQty: 1 }, { orderItemId: 'desk', outstandingQty: 0 }],
      [
        { deliveredAt: new Date(), items: [{ orderItemId: 'chair', quantity: 2 }] },
        { deliveredAt: null, items: [{ orderItemId: 'chair', quantity: 1 }, { orderItemId: 'desk', quantity: 1 }] },
      ],
    )
    expect(Object.fromEntries(left)).toEqual({ chair: 2, desk: 1 })
  })
})

describe('notifyDeliveredParcels', () => {
  beforeEach(() => {
    state.status = 'SHIPPED'
    state.kind = 'STANDARD'
    state.outstanding = {}
    sent.length = 0
    gathered.length = 0
  })

  it('sends a part-delivered email for the parcel that landed, with that parcel\'s instructions only', async () => {
    state.parcels = [
      parcel('p1', true, [{ orderItemId: 'chair', quantity: 2 }], { signedBy: 'J Smith' }),
      parcel('p2', false, [{ orderItemId: 'desk', quantity: 1 }]),
    ]
    state.claimable = new Set(['p1'])
    await notifyDeliveredParcels('o1', { completedNow: false })

    expect(sent).toHaveLength(1)
    expect(first().trigger).toBe('PARTIAL_DELIVERED')
    expect(first().vars.deliveredItems).toBe('2xChair')
    expect(first().vars.stillToComeItems).toBe('1xDesk')
    expect(first().vars.hasStillToCome).toBe('true')
    expect(first().vars.hasSignedBy).toBe('true')
    expect(first().vars.hasInstructions).toBe('true')
    expect(first().opts?.shipmentId).toBe('p1')
    expect(first().opts?.attachments).toHaveLength(1)
    expect(gathered).toEqual([{ trigger: 'PARTIAL_DELIVERED', only: ['chair'] }])
  })

  it('counts a line still waiting for stock as still to come', async () => {
    state.parcels = [parcel('p1', true, [{ orderItemId: 'chair', quantity: 2 }])]
    state.outstanding = { desk: 1 }
    state.claimable = new Set(['p1'])
    await notifyDeliveredParcels('o1', { completedNow: false })
    expect(sent.map((s) => s.trigger)).toEqual(['PARTIAL_DELIVERED'])
    expect(first().vars.stillToComeItems).toBe('1xDesk')
  })

  it('tells each parcel once: a second read finds nothing to claim', async () => {
    state.parcels = [
      parcel('p1', true, [{ orderItemId: 'chair', quantity: 2 }]),
      parcel('p2', false, [{ orderItemId: 'desk', quantity: 1 }]),
    ]
    state.claimable = new Set(['p1'])
    await notifyDeliveredParcels('o1', { completedNow: false })
    await notifyDeliveredParcels('o1', { completedNow: false })
    expect(sent).toHaveLength(1)
  })

  it('sends nothing when this delivery completed the order - its email was the delivered one', async () => {
    state.parcels = [parcel('p1', true, [{ orderItemId: 'chair', quantity: 2 }])]
    state.claimable = new Set(['p1'])
    await notifyDeliveredParcels('o1', { completedNow: true })
    expect(sent).toHaveLength(0)
    expect(state.claimable.size).toBe(0)
  })

  it('sends one order-delivered email, invoice and instructions attached, when everything is in but the order stayed open', async () => {
    state.status = 'ON_HOLD'
    state.parcels = [
      parcel('p1', true, [{ orderItemId: 'chair', quantity: 2 }]),
      parcel('p2', true, [{ orderItemId: 'desk', quantity: 1 }]),
    ]
    state.claimable = new Set(['p1', 'p2'])
    await notifyDeliveredParcels('o1', { completedNow: false })
    expect(sent.map((s) => s.trigger)).toEqual(['ORDER_DELIVERED'])
    expect(first().opts?.attachments).toHaveLength(2)
    expect(gathered).toEqual([{ trigger: 'ORDER_DELIVERED', only: undefined }])
  })

  it('does not tell an order already completed that it is done', async () => {
    state.status = 'COMPLETED'
    state.parcels = [parcel('p1', true, [{ orderItemId: 'chair', quantity: 2 }])]
    state.claimable = new Set(['p1'])
    await notifyDeliveredParcels('o1', { completedNow: false })
    expect(sent).toHaveLength(0)
  })

  it('claims but stays silent on a quiet parcel', async () => {
    state.parcels = [
      parcel('p1', true, [{ orderItemId: 'chair', quantity: 2 }], { quietCustomerEmails: true }),
      parcel('p2', false, [{ orderItemId: 'desk', quantity: 1 }]),
    ]
    state.claimable = new Set(['p1'])
    await notifyDeliveredParcels('o1', { completedNow: false })
    expect(sent).toHaveLength(0)
    expect(state.claimable.size).toBe(0)
  })

  it.each(['CANCELLED', 'REFUNDED'] as const)('says nothing on a %s order', async (status) => {
    state.status = status
    state.parcels = [parcel('p1', true, [{ orderItemId: 'chair', quantity: 2 }]), parcel('p2', false, [{ orderItemId: 'desk', quantity: 1 }])]
    state.claimable = new Set(['p1'])
    await notifyDeliveredParcels('o1', { completedNow: false })
    expect(sent).toHaveLength(0)
    expect(state.claimable.has('p1')).toBe(true)
  })

  it('leaves a replacement to its own delivered email', async () => {
    state.kind = 'REPLACEMENT'
    state.parcels = [parcel('p1', true, [{ orderItemId: 'chair', quantity: 1 }]), parcel('p2', false, [{ orderItemId: 'desk', quantity: 1 }])]
    state.claimable = new Set(['p1'])
    await notifyDeliveredParcels('o1', { completedNow: false })
    expect(sent).toHaveLength(0)
  })
})
