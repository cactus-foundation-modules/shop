import { describe, expect, it } from 'vitest'
import { parseCategoryRedirectTarget } from '@/modules/shop/lib/db/category-slug-redirects'

describe('parseCategoryRedirectTarget', () => {
  it('accepts site paths', () => {
    expect(parseCategoryRedirectTarget('/shop/collections/cantilever-chairs')).toEqual({ path: '/shop/collections/cantilever-chairs' })
  })

  it('accepts category slugs, lower-cased and without stray slashes', () => {
    expect(parseCategoryRedirectTarget('meeting-room-chairs')).toEqual({ categorySlug: 'meeting-room-chairs' })
    expect(parseCategoryRedirectTarget('Meeting-Room-Chairs/')).toEqual({ categorySlug: 'meeting-room-chairs' })
  })

  it('rejects empty and invalid values', () => {
    expect(parseCategoryRedirectTarget('')).toBeNull()
    expect(parseCategoryRedirectTarget('  ')).toBeNull()
    expect(parseCategoryRedirectTarget(null)).toBeNull()
    expect(parseCategoryRedirectTarget('not a slug!')).toBeNull()
  })
})
