import { describe, expect, it } from 'vitest'
import { courierTimesEmailable, parcelCourierTimesEmailable } from '@/modules/shop/lib/tracking/provisional-window'

// Which couriers' tracking-page times may go in an email.

const config = {
  deliveryCouriers: [{ id: 'cou_ait', name: 'AIT Home Delivery', trackingSource: 'ait' }],
} as unknown as Parameters<typeof parcelCourierTimesEmailable>[0]

describe('courierTimesEmailable', () => {
  it('trusts an ordinary courier\'s times', () => {
    expect(courierTimesEmailable('dpd')).toBe(true)
    expect(courierTimesEmailable(null)).toBe(true)
  })

  it('holds back a provisional courier\'s times until the parcel is on the van', () => {
    expect(courierTimesEmailable('ait')).toBe(false)
    expect(courierTimesEmailable('ait', true)).toBe(true)
  })
})

describe('parcelCourierTimesEmailable', () => {
  const aitParcel = { courierId: 'cou_ait', carrier: 'AIT Home Delivery' }

  it('holds back an AIT parcel that is still waiting', () => {
    expect(parcelCourierTimesEmailable(config, { ...aitParcel, carrierOutForDelivery: false })).toBe(false)
    expect(parcelCourierTimesEmailable(config, aitParcel)).toBe(false)
  })

  it('trusts an AIT parcel out for delivery', () => {
    expect(parcelCourierTimesEmailable(config, { ...aitParcel, carrierOutForDelivery: true, deliveredAt: null })).toBe(true)
  })

  it('stops trusting it once delivered, whatever flag was left behind', () => {
    expect(parcelCourierTimesEmailable(config, { ...aitParcel, carrierOutForDelivery: true, deliveredAt: new Date() })).toBe(false)
  })
})
