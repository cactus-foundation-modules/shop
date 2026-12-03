import { describe, expect, it } from 'vitest'
import { orderSizeDeductionView } from '@/modules/shop/lib/order-size-deduction-view'

// The product page's box and the figures the quantity totals multiply. The
// pedestal case: £141 today, £30 of it carried, £389 counted at offer prices.

const SUPPLIER = 'Dynamic Office Solutions'
const pedestal = { price: 141, supplier: SUPPLIER, orderSizeDeduction: 30 }
const rule = { supplier: SUPPLIER, threshold: 389 }

describe('orderSizeDeductionView', () => {
  it('sells by the count on a definite product, with the mix line and the totals figures', () => {
    const view = orderSizeDeductionView({ product: pedestal, rule, currencySymbol: '£' })!
    expect(view.lead).toBe('')
    expect(view.now).toBe('£111')
    expect(view.tail).toBe(' each when you buy 4 or more')
    expect(view.mix).toBe('Or mix and match: they all drop once your Dynamic Office Solutions offers come to £389 or more at the lower prices.')
    expect(view.quantity).toEqual({ units: 4, current: 141, reduced: 111, taxSides: null })
  })

  it('holds the totals back on a listing still waiting on a combination', () => {
    const view = orderSizeDeductionView({ product: pedestal, rule, currencySymbol: '£', someOptionsOnly: true })!
    expect(view.lead).toBe('Some options drop to ')
    expect(view.mix).not.toBeNull()
    expect(view.quantity).toBeNull()
  })

  it('keeps the count in stored terms when the shop prints converted figures', () => {
    // Printing gross at 20%: the figures move, the count does not.
    const view = orderSizeDeductionView({ product: pedestal, rule, currencySymbol: '£', adjust: (n) => Math.round(n * 1.2 * 100) / 100 })!
    expect(view.now).toBe('£133.20')
    expect(view.tail).toBe(' each when you buy 4 or more')
    expect(view.quantity).toMatchObject({ units: 4, current: 169.2, reduced: 133.2 })
  })

  it('says nothing without a rule or an amount', () => {
    expect(orderSizeDeductionView({ product: pedestal, rule: null })).toBeNull()
    expect(orderSizeDeductionView({ product: { ...pedestal, orderSizeDeduction: null }, rule })).toBeNull()
  })
})
