import { describe, expect, it } from 'vitest'
import { fulfilmentBadge } from '@/modules/shop/components/admin/order-labels'
import { completedCountsAsSent } from '@/modules/shop/lib/order-display'

// A completed order with no parcel recorded sat at "Not dispatched" beside a
// status of Complete, and on the "to dispatch" tile, for ever. The status now
// settles it - the same reading the orders list filters on in SQL.
describe('dispatch badge on a completed order', () => {
  it('reads as all dispatched when nothing was recorded as a parcel', () => {
    expect(fulfilmentBadge({ dispatchedUnits: 0, outstandingUnits: 13, orderStatus: 'COMPLETED' }).label).toBe('All dispatched')
  })

  it('reads as all dispatched when only part went by parcel', () => {
    expect(fulfilmentBadge({ dispatchedUnits: 2, outstandingUnits: 3, orderStatus: 'COMPLETED' }).label).toBe('All dispatched')
  })

  it('still reads as nothing to send when there never was anything', () => {
    expect(fulfilmentBadge({ dispatchedUnits: 0, outstandingUnits: 0, orderStatus: 'COMPLETED' }).label).toBe('Nothing to send')
  })

  it('leaves an order still in progress to its parcels', () => {
    expect(fulfilmentBadge({ dispatchedUnits: 0, outstandingUnits: 13, orderStatus: 'PREPARING' }).label).toBe('Not dispatched')
    expect(fulfilmentBadge({ dispatchedUnits: 2, outstandingUnits: 3, orderStatus: 'SHIPPED' }).label).toBe('Partly dispatched')
  })

  it('keeps the old wording for a caller that does not pass the status', () => {
    expect(fulfilmentBadge({ dispatchedUnits: 0, outstandingUnits: 13 }).label).toBe('Not dispatched')
  })

  it('only lets COMPLETED settle it', () => {
    expect(completedCountsAsSent('COMPLETED')).toBe(true)
    for (const status of ['PENDING', 'PROCESSING', 'PREPARING', 'SHIPPED', 'ON_HOLD', 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED']) {
      expect(completedCountsAsSent(status)).toBe(false)
    }
  })
})
