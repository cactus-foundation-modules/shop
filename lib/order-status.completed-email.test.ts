import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { ShpOrderStatus } from '@/modules/shop/lib/types'

// Which email a completion sends, and with what (completedOrderEmail in
// lib/config.ts). The reads and the send are mocked; the once-only check
// (lib/delivered-told.ts) and the delivery merge values
// (lib/replacement-emails.ts) are the real ones, so what is asserted is what a
// customer would actually be sent.

type Parcel = {
  id: string
  deliveredAt: Date | null
  deliveredNotifiedAt: Date | null
  signedBy: string | null
  items: Array<{ orderItemId: string; quantity: number }>
}

const state: {
  status: ShpOrderStatus
  kind: 'STANDARD' | 'REPLACEMENT'
  completedOrderEmail: 'completed' | 'delivered'
  parcels: Parcel[]
  outstanding: number
} = { status: 'SHIPPED', kind: 'STANDARD', completedOrderEmail: 'completed', parcels: [], outstanding: 0 }

const sent: Array<{ trigger: string; vars: Record<string, string>; opts?: { attachments?: Array<{ filename: string }> } }> = []
const gathered: string[] = []
const reopened: number[] = []

vi.mock('@/modules/shop/lib/db/orders', () => ({
  getOrderById: async (id: string) => ({
    id,
    orderNumber: 'ORD-1',
    customerName: 'Sam',
    customerEmail: 's@example.test',
    status: state.status,
    kind: state.kind,
    total: state.kind === 'REPLACEMENT' ? '0' : '100',
    shippingAddress: { line1: '1 Road', city: 'Town', postcode: 'AB1 2CD', country: 'GB' },
    parentOrderId: null,
    askForReview: true,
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
    lines: [{ orderItemId: 'chair', productName: 'Chair', outstandingQty: state.outstanding }],
    fullyDispatched: state.outstanding === 0,
  }),
  allShipmentsDelivered: async () => state.parcels.length > 0 && state.parcels.every((p) => p.deliveredAt),
  createShipment: async () => ({ ok: true }),
  // As the SQL does it: the delivered stamp comes off, the told stamp stays.
  reopenOrderDeliveries: async () => {
    let n = 0
    for (const p of state.parcels) {
      if (p.deliveredAt || p.signedBy) {
        p.deliveredAt = null
        p.signedBy = null
        n += 1
      }
    }
    reopened.push(n)
    return n
  },
  // As the SQL does it: stamps every delivered, untold parcel and hands back
  // the ones it stamped.
  claimDeliveredNotifications: async (_orderId: string, ids: string[]) => {
    const won: string[] = []
    for (const p of state.parcels) {
      if (ids.includes(p.id) && p.deliveredAt && !p.deliveredNotifiedAt) {
        p.deliveredNotifiedAt = new Date()
        won.push(p.id)
      }
    }
    return won
  },
}))
vi.mock('@/modules/shop/lib/config', () => ({
  getShopConfigCached: async () => ({ shopTitle: 'Shop', currencySymbol: '£', completedOrderEmail: state.completedOrderEmail }),
}))
vi.mock('@/modules/shop/lib/order-notify', () => ({
  notifyOrderCustomer: async (trigger: string, _order: unknown, vars: Record<string, string>, opts?: { attachments?: Array<{ filename: string }> }) => {
    sent.push({ trigger, vars, opts })
  },
}))
vi.mock('@/modules/shop/lib/order-email-attachments', () => ({
  gatherOrderEmailAttachments: async (trigger: string) => {
    gathered.push(trigger)
    return trigger === 'ORDER_DELIVERED' || trigger === 'STATUS_COMPLETED'
      ? { attachments: [{ filename: 'instructions.pdf' }], vars: { hasInstructions: 'true' } }
      : { attachments: [], vars: {} }
  },
}))
vi.mock('@/modules/shop/lib/invoice-attachment', () => ({ invoiceEmailAttachment: async () => ({ filename: 'invoice.pdf' }) }))
vi.mock('@/modules/shop/lib/invoices', () => ({ issueInvoiceForOrder: async () => ({ ok: true }), shouldIssueOn: () => false }))
vi.mock('@/modules/shop/lib/order-completed-hooks', () => ({ notifyOrderCompleted: async () => {} }))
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
const { notifyDeliveredParcels } = await import('@/modules/shop/lib/delivered-email')

const DAY = new Date('2026-12-08T11:00:00Z')

function parcel(over: Partial<Parcel> = {}): Parcel {
  return { id: 'p1', deliveredAt: null, deliveredNotifiedAt: null, signedBy: null, items: [{ orderItemId: 'chair', quantity: 1 }], ...over }
}

function completeByHand() {
  return applyOrderStatusChange({ orderId: 'o1', status: 'COMPLETED', sendEmail: true, byHand: true })
}

function completeByCourier() {
  return applyOrderStatusChange({ orderId: 'o1', status: 'COMPLETED', sendEmail: true, emailOnlyIfChanged: true, courierDelivered: true })
}

function only() {
  expect(sent).toHaveLength(1)
  return sent[0]!
}

function filenames(email: { opts?: { attachments?: Array<{ filename: string }> } }) {
  return (email.opts?.attachments ?? []).map((a) => a.filename)
}

beforeEach(() => {
  state.status = 'SHIPPED'
  state.kind = 'STANDARD'
  state.completedOrderEmail = 'completed'
  state.parcels = [parcel()]
  state.outstanding = 0
  sent.length = 0
  gathered.length = 0
  reopened.length = 0
})

describe('completing an order by hand', () => {
  it('sends "Order completed" when the setting is left alone', async () => {
    await completeByHand()
    expect(only().trigger).toBe('STATUS_COMPLETED')
  })

  it('sends "Order delivered" with the invoice and the instructions when asked to', async () => {
    state.completedOrderEmail = 'delivered'
    await completeByHand()
    const email = only()
    expect(email.trigger).toBe('ORDER_DELIVERED')
    expect(gathered).toEqual(['ORDER_DELIVERED'])
    expect(filenames(email)).toEqual(['invoice.pdf', 'instructions.pdf'])
    expect(email.vars.hasInstructions).toBe('true')
  })

  // The wording is "has now been delivered, the last of it on {{deliveredOn}}".
  // Nothing landed yet means no date, not a stray one or "undefined".
  it('leaves the delivery date out when nothing has been delivered', async () => {
    state.completedOrderEmail = 'delivered'
    await completeByHand()
    const { vars } = only()
    expect(vars.hasDeliveredOn).toBe('false')
    expect(vars.deliveredOn).toBe('')
    expect(vars.hasSignedBy).toBe('false')
    expect(vars.signedBy).toBe('')
  })

  // One parcel of two in: its day is not "the last of it".
  it('leaves the delivery date out while a parcel is still on its way', async () => {
    state.completedOrderEmail = 'delivered'
    state.parcels = [parcel({ deliveredAt: DAY, signedBy: 'Pat' }), parcel({ id: 'p2' })]
    await completeByHand()
    const { vars } = only()
    expect(vars.hasDeliveredOn).toBe('false')
    expect(vars.deliveredOn).toBe('')
    expect(vars.signedBy).toBe('')
  })

  it('quotes the day once every parcel is in', async () => {
    state.completedOrderEmail = 'delivered'
    state.parcels = [parcel({ deliveredAt: DAY, signedBy: 'Pat' })]
    await completeByHand()
    const { vars } = only()
    expect(vars.hasDeliveredOn).toBe('true')
    expect(vars.deliveredOn).toBe('Tuesday the 8th of December')
    expect(vars.signedBy).toBe('Pat')
  })

  // Every parcel landed while the order sat on hold, and delivered-email.ts
  // sent "Order delivered" from there. Finishing it off must not send it again.
  it('sends nothing when the delivered email has already gone', async () => {
    state.completedOrderEmail = 'delivered'
    state.status = 'ON_HOLD'
    state.parcels = [parcel({ deliveredAt: DAY })]
    // The parcel is claimed and the order told, exactly as the hourly run does.
    await notifyDeliveredParcels('o1', { completedNow: false })
    expect(only().trigger).toBe('ORDER_DELIVERED')
    sent.length = 0

    const result = await completeByHand()
    expect(result).toEqual({ ok: true, changed: true })
    expect(sent).toHaveLength(0)
  })

  // A parcel delivered but not yet told is still the hourly run's - and once
  // the order is completed that run says nothing more, so this is the one.
  it('still sends when a delivered parcel has not been told about yet', async () => {
    state.completedOrderEmail = 'delivered'
    state.parcels = [parcel({ deliveredAt: DAY })]
    await completeByHand()
    expect(only().trigger).toBe('ORDER_DELIVERED')
  })

  it('still sends when only some parcels have been told about', async () => {
    state.completedOrderEmail = 'delivered'
    state.parcels = [parcel({ deliveredAt: DAY, deliveredNotifiedAt: DAY }), parcel({ id: 'p2' })]
    await completeByHand()
    expect(only().trigger).toBe('ORDER_DELIVERED')
  })

  // An owner re-sending the status gets the email because they asked for it.
  it('re-sends on an order already completed', async () => {
    state.completedOrderEmail = 'delivered'
    state.status = 'COMPLETED'
    state.parcels = [parcel({ deliveredAt: DAY, deliveredNotifiedAt: DAY })]
    await completeByHand()
    expect(only().trigger).toBe('ORDER_DELIVERED')
  })
})

describe('after a completion by hand', () => {
  // Hand completion sent "Order delivered"; then the courier's tracking catches
  // up. The hourly run must not send it a second time.
  it('the hourly run tells the customer nothing more', async () => {
    state.completedOrderEmail = 'delivered'
    await completeByHand()
    expect(only().trigger).toBe('ORDER_DELIVERED')
    sent.length = 0

    state.parcels = [parcel({ deliveredAt: DAY })]
    // The courier's completion finds the order already completed and moves nothing.
    const courier = await completeByCourier()
    expect(courier).toEqual({ ok: true, changed: false })
    await notifyDeliveredParcels('o1', { completedNow: false })
    expect(sent).toHaveLength(0)
  })
})

describe('the courier finishing an order off', () => {
  for (const setting of ['completed', 'delivered'] as const) {
    it(`sends "Order delivered" with the invoice and instructions (${setting})`, async () => {
      state.completedOrderEmail = setting
      state.parcels = [parcel({ deliveredAt: DAY })]
      await completeByCourier()
      const email = only()
      expect(email.trigger).toBe('ORDER_DELIVERED')
      expect(filenames(email)).toEqual(['invoice.pdf', 'instructions.pdf'])
      expect(email.vars.deliveredOn).toBe('Tuesday the 8th of December')
    })
  }
})

// DW000322: delivered and told, moved back by hand, then completed again by
// the tracking job - and the customer was sent "has been delivered" twice.
describe('an order moved back from Completed', () => {
  function moveBack(status: ShpOrderStatus = 'PREPARING') {
    return applyOrderStatusChange({ orderId: 'o1', status, sendEmail: false, byHand: true })
  }

  it('takes the delivered stamps off its parcels', async () => {
    state.status = 'COMPLETED'
    state.parcels = [parcel({ deliveredAt: DAY, deliveredNotifiedAt: DAY, signedBy: 'Pat' })]
    await moveBack()
    expect(reopened).toEqual([1])
    expect(state.parcels[0]!.deliveredAt).toBeNull()
    expect(state.parcels[0]!.signedBy).toBeNull()
    // Told stays told.
    expect(state.parcels[0]!.deliveredNotifiedAt).toEqual(DAY)
  })

  it('leaves them alone for a move that is not back to an open status', async () => {
    state.status = 'COMPLETED'
    state.parcels = [parcel({ deliveredAt: DAY })]
    await moveBack('ON_HOLD')
    expect(reopened).toEqual([])
    expect(state.parcels[0]!.deliveredAt).toEqual(DAY)
  })

  it('leaves them alone when the system moves it', async () => {
    state.status = 'COMPLETED'
    state.parcels = [parcel({ deliveredAt: DAY })]
    await applyOrderStatusChange({ orderId: 'o1', status: 'SHIPPED' })
    expect(reopened).toEqual([])
  })

  it('is not told "delivered" again when the courier completes it a second time', async () => {
    state.status = 'COMPLETED'
    state.parcels = [parcel({ deliveredAt: DAY, deliveredNotifiedAt: DAY })]
    await moveBack()
    // The courier's page still says delivered: the next run stamps it again.
    state.parcels[0]!.deliveredAt = DAY
    const result = await completeByCourier()
    expect(result).toEqual({ ok: true, changed: true })
    expect(sent).toHaveLength(0)
  })
})

describe('a replacement', () => {
  for (const setting of ['completed', 'delivered'] as const) {
    it(`completed by hand sends "Replacement delivered" (${setting})`, async () => {
      state.completedOrderEmail = setting
      state.kind = 'REPLACEMENT'
      await completeByHand()
      expect(only().trigger).toBe('REPLACEMENT_DELIVERED')
    })

    it(`completed by the courier sends "Replacement delivered" (${setting})`, async () => {
      state.completedOrderEmail = setting
      state.kind = 'REPLACEMENT'
      state.parcels = [parcel({ deliveredAt: DAY })]
      await completeByCourier()
      expect(only().trigger).toBe('REPLACEMENT_DELIVERED')
    })
  }
})
