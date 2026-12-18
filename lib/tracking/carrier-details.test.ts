import { describe, expect, it } from 'vitest'
import { hasCarrierDetails, parseCarrierDetails, telHref, ukPhone } from '@/modules/shop/lib/tracking/carrier-details'

describe('ukPhone', () => {
  it('turns the international prefix with the trunk 0 left in into a dialable number', () => {
    expect(ukPhone('0044 01634270999')).toBe('01634 270999')
    expect(ukPhone('+44 1634 270999')).toBe('01634 270999')
    expect(ukPhone('01634270999')).toBe('01634 270999')
  })

  it('spaces London and other 02 numbers the usual way', () => {
    expect(ukPhone('0044 02081380512')).toBe('020 8138 0512')
  })

  it('leaves a number it does not recognise as printed, and refuses words', () => {
    expect(ukPhone('+33 1 23 45 67 89 00')).toBe('+33 1 23 45 67 89 00')
    expect(ukPhone('call the depot')).toBeNull()
    expect(ukPhone('')).toBeNull()
  })
})

describe('telHref', () => {
  it('links a tidied UK number, and nothing else', () => {
    expect(telHref('01634 270999')).toBe('tel:+441634270999')
    expect(telHref('+33 1 23 45 67 89 00')).toBe('')
    expect(telHref(null)).toBe('')
  })
})

describe('parseCarrierDetails', () => {
  it('reads a stored object, filling what is missing with nothing known', () => {
    expect(parseCarrierDetails({ depotName: 'Kent Pallets Ltd', units: 1 })).toEqual({
      consignmentNumber: null,
      units: 1,
      weightKg: null,
      depotName: 'Kent Pallets Ltd',
      depotPhone: null,
      etaAt: null,
    })
  })

  it('reads a wrongly typed field as unknown rather than the row as nothing', () => {
    expect(parseCarrierDetails({ depotName: 'Kent Pallets Ltd', units: 'one' })?.units).toBeNull()
  })

  it('reads null, an array or an empty object as nothing', () => {
    expect(parseCarrierDetails(null)).toBeNull()
    expect(parseCarrierDetails([])).toBeNull()
    expect(parseCarrierDetails({})).toBeNull()
    expect(hasCarrierDetails(null)).toBe(false)
  })
})
