import { describe, expect, it } from 'vitest'
import { describeDeleteRedirectDefault, parseDeleteRedirectTarget } from '@/modules/shop/lib/db/slug-redirects'

describe('parseDeleteRedirectTarget', () => {
  it('accepts site paths', () => {
    expect(parseDeleteRedirectTarget('/shop/categories/chairs')).toEqual({ path: '/shop/categories/chairs' })
  })

  it('accepts product slugs', () => {
    expect(parseDeleteRedirectTarget('green-office-chair')).toEqual({ productSlug: 'green-office-chair' })
  })

  it('rejects empty and invalid values', () => {
    expect(parseDeleteRedirectTarget('')).toBeNull()
    expect(parseDeleteRedirectTarget('  ')).toBeNull()
    expect(parseDeleteRedirectTarget('not a slug!')).toBeNull()
  })
})

describe('describeDeleteRedirectDefault', () => {
  const none = { target_slug: null, target_path: null, product_name: null, category_name: null }

  it('names the parent listing for a variation', () => {
    expect(describeDeleteRedirectDefault({ ...none, target_slug: 'volta', product_name: 'Volta Chair' }))
      .toEqual({ target: 'volta', label: '"Volta Chair"' })
  })

  it('names the category page', () => {
    expect(describeDeleteRedirectDefault({ ...none, target_path: '/shop/categories/chairs', category_name: 'Chairs' }))
      .toEqual({ target: '/shop/categories/chairs', label: 'the Chairs category page' })
  })

  it('falls back to the shop front page', () => {
    expect(describeDeleteRedirectDefault({ ...none, target_path: '/shop' })).toEqual({ target: '/shop', label: 'the shop\'s front page' })
    expect(describeDeleteRedirectDefault(none)).toEqual({ target: '/shop', label: 'the shop\'s front page' })
  })
})
