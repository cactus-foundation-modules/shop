import { describe, it, expect } from 'vitest'
import { variationDescription, variationDisplayName, variationTitle, VARIATION_DESCRIPTION_MAX, VARIATION_TITLE_MAX } from './variation-seo'

describe('variationTitle', () => {
  it('appends the values to the listing title', () => {
    expect(variationTitle('Prism Task Chair', ['With Headrest', 'Rivet Forge'])).toBe('Prism Task Chair, With Headrest, Rivet Forge')
  })

  it('is the listing title alone when nothing is chosen', () => {
    expect(variationTitle('Prism Task Chair', [])).toBe('Prism Task Chair')
  })

  it('trims the longest listing words first, never the first word or a value', () => {
    const out = variationTitle('Prism Ergonomic Mesh Operator Chair with Lumbar Support', ['Loop Arms', 'Tansy Purple'])
    expect(out.length).toBeLessThanOrEqual(VARIATION_TITLE_MAX)
    expect(out.startsWith('Prism ')).toBe(true)
    expect(out.endsWith(', Loop Arms, Tansy Purple')).toBe(true)
    // "Ergonomic" (9) goes before "Chair" (5).
    expect(out).not.toContain('Ergonomic')
    expect(out).toContain('Chair')
  })

  it('never cuts a value, even if the title then runs long', () => {
    const values = ['Extra Long Upholstery Fabric Name', 'Polished Aluminium Five Star Base']
    const out = variationTitle('Prism Chair', values)
    expect(out).toBe(`Prism, ${values.join(', ')}`)
  })
})

describe('variationDisplayName', () => {
  it('is the full listing name and values, untrimmed', () => {
    expect(variationDisplayName('Prism Task Chair', ['Black'])).toBe('Prism Task Chair, Black')
  })
})

describe('variationDescription', () => {
  it('leads with the options, price and code, then the listing text', () => {
    expect(variationDescription({ labels: ['Loop Arms', 'Black'], price: '£126.00', sku: 'KC-1', listingText: 'A sturdy chair.' }))
      .toBe('Loop Arms, Black: £126.00, SKU KC-1. A sturdy chair.')
  })

  it('leaves out a hidden price and a missing code', () => {
    expect(variationDescription({ labels: ['Black'], price: null, sku: null, listingText: '' })).toBe('Black.')
  })

  it('trims the listing text at a word to the length limit', () => {
    const out = variationDescription({ labels: ['Black'], price: '£1.00', sku: null, listingText: 'word '.repeat(80) })
    expect(out.length).toBeLessThanOrEqual(VARIATION_DESCRIPTION_MAX)
    expect(out.startsWith('Black: £1.00. word word')).toBe(true)
    expect(out.endsWith('word…')).toBe(true)
  })
})
