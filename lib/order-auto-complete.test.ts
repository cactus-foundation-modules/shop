import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { ApplyOrderStatusResult } from '@/modules/shop/lib/order-status'
import type { ShpOrderStatus } from '@/modules/shop/lib/types'

// Finishing an order off once its parcels have landed. The reads and the status
// change are mocked, so what is asserted is the decision: which orders get
// completed, and that the automatic path only emails when it moved the order.

const state: { status: ShpOrderStatus | null; everyParcelIn: boolean; fullyDispatched: boolean } = {
  status: 'SHIPPED',
  everyParcelIn: true,
  fullyDispatched: true,
}
const applyOrderStatusChange = vi.fn(async (_input: unknown): Promise<ApplyOrderStatusResult> => ({ ok: true, changed: true }))

vi.mock('@/modules/shop/lib/db/orders', () => ({
  getOrderById: async (id: string) => (state.status ? { id, status: state.status } : null),
}))
vi.mock('@/modules/shop/lib/db/shipments', () => ({
  allShipmentsDelivered: async () => state.everyParcelIn,
  getOrderDispatchSummary: async () => ({ fullyDispatched: state.fullyDispatched }),
  // No quiet parcels here; lib/quiet-parcel-emails.test.ts covers those.
  orderHasQuietShipment: async () => false,
}))
vi.mock('@/modules/shop/lib/order-status', () => ({
  applyOrderStatusChange: (input: unknown) => applyOrderStatusChange(input),
}))

const notifyDeliveredParcels = vi.fn(async (_orderId: string, _opts: { completedNow: boolean }) => {})
vi.mock('@/modules/shop/lib/delivered-email', () => ({
  notifyDeliveredParcels: (orderId: string, opts: { completedNow: boolean }) => notifyDeliveredParcels(orderId, opts),
}))

const { completeOrderIfEveryParcelArrived, settleOrderAfterDelivery } = await import('@/modules/shop/lib/order-auto-complete')

describe('completeOrderIfEveryParcelArrived', () => {
  beforeEach(() => {
    state.status = 'SHIPPED'
    state.everyParcelIn = true
    state.fullyDispatched = true
    applyOrderStatusChange.mockClear()
    applyOrderStatusChange.mockImplementation(async () => ({ ok: true, changed: true }))
  })

  it('completes a dispatched order whose every parcel has arrived, emailing only on the change', async () => {
    await expect(completeOrderIfEveryParcelArrived('o1')).resolves.toBe(true)
    expect(applyOrderStatusChange).toHaveBeenCalledWith({
      orderId: 'o1',
      status: 'COMPLETED',
      sendEmail: true,
      emailOnlyIfChanged: true,
      courierDelivered: true,
    })
  })

  it('leaves an order open while a parcel is still out', async () => {
    state.everyParcelIn = false
    await expect(completeOrderIfEveryParcelArrived('o1')).resolves.toBe(false)
    expect(applyOrderStatusChange).not.toHaveBeenCalled()
  })

  // The only parcel has landed, but two items are still waiting for stock.
  it('leaves an order open while something is still owed', async () => {
    state.fullyDispatched = false
    await expect(completeOrderIfEveryParcelArrived('o1')).resolves.toBe(false)
    expect(applyOrderStatusChange).not.toHaveBeenCalled()
  })

  it.each(['COMPLETED', 'CANCELLED', 'REFUNDED', 'ON_HOLD'] as const)('never touches a %s order', async (status) => {
    state.status = status
    await expect(completeOrderIfEveryParcelArrived('o1')).resolves.toBe(false)
    expect(applyOrderStatusChange).not.toHaveBeenCalled()
  })

  it('does nothing for an order that no longer exists', async () => {
    state.status = null
    await expect(completeOrderIfEveryParcelArrived('o1')).resolves.toBe(false)
    expect(applyOrderStatusChange).not.toHaveBeenCalled()
  })

  // The hourly job and a customer's open order page reaching it together: the
  // one that lost the race reports no completion.
  it('reports false when another caller had already moved it', async () => {
    applyOrderStatusChange.mockImplementation(async () => ({ ok: true, changed: false }))
    await expect(completeOrderIfEveryParcelArrived('o1')).resolves.toBe(false)
  })
})

describe('settleOrderAfterDelivery', () => {
  beforeEach(() => {
    state.status = 'SHIPPED'
    state.everyParcelIn = true
    state.fullyDispatched = true
    applyOrderStatusChange.mockImplementation(async () => ({ ok: true, changed: true }))
    notifyDeliveredParcels.mockReset()
    notifyDeliveredParcels.mockImplementation(async () => {})
  })

  it('completes first, then tells the delivered-email step it did', async () => {
    await expect(settleOrderAfterDelivery('o1')).resolves.toBe(true)
    expect(notifyDeliveredParcels).toHaveBeenCalledWith('o1', { completedNow: true })
  })

  it('still sends parcel emails when the order stays open', async () => {
    state.everyParcelIn = false
    await expect(settleOrderAfterDelivery('o1')).resolves.toBe(false)
    expect(notifyDeliveredParcels).toHaveBeenCalledWith('o1', { completedNow: false })
  })

  it('never lets a failed email undo the completion result', async () => {
    notifyDeliveredParcels.mockImplementation(async () => { throw new Error('mail down') })
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(settleOrderAfterDelivery('o1')).resolves.toBe(true)
    err.mockRestore()
  })
})
