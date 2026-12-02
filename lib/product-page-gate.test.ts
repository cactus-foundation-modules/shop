import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/modules/shop/lib/access', () => ({ canPreviewDraftProducts: vi.fn() }))
vi.mock('@/modules/shop/lib/product-page-resolver', () => ({ resolveAliasedProduct: vi.fn() }))
vi.mock('@/modules/shop/lib/supplier-preview', () => ({ hasSupplierPreviewAccess: vi.fn() }))

import { canPreviewDraftProducts } from '@/modules/shop/lib/access'
import { resolveAliasedProduct } from '@/modules/shop/lib/product-page-resolver'
import { hasSupplierPreviewAccess } from '@/modules/shop/lib/supplier-preview'
import { getProductStorefrontReachability, resolveProductForProductPage } from '@/modules/shop/lib/product-page-gate'
import type { ShpProduct } from '@/modules/shop/lib/types'

const product = (over: Partial<ShpProduct>): ShpProduct =>
  ({
    id: 'p1',
    name: 'Chair',
    slug: 'chair',
    type: 'PHYSICAL',
    status: 'ACTIVE',
    catalogueHidden: false,
    ...over,
  }) as ShpProduct

beforeEach(() => {
  vi.mocked(canPreviewDraftProducts).mockReset()
  vi.mocked(resolveAliasedProduct).mockReset()
  vi.mocked(hasSupplierPreviewAccess).mockReset()
  vi.mocked(hasSupplierPreviewAccess).mockResolvedValue(false)
})

describe('getProductStorefrontReachability', () => {
  it('shows active products to everyone', async () => {
    expect(await getProductStorefrontReachability(product({ status: 'ACTIVE' }))).toEqual({
      reachable: true,
      draftPreview: false,
    })
    expect(canPreviewDraftProducts).not.toHaveBeenCalled()
  })

  it('404s draft products for shoppers', async () => {
    vi.mocked(canPreviewDraftProducts).mockResolvedValue(false)
    expect(await getProductStorefrontReachability(product({ status: 'DRAFT' }))).toEqual({ reachable: false })
  })

  it('lets staff preview draft products', async () => {
    vi.mocked(canPreviewDraftProducts).mockResolvedValue(true)
    expect(await getProductStorefrontReachability(product({ status: 'DRAFT' }))).toEqual({
      reachable: true,
      draftPreview: true,
    })
  })

  it('never shows catalogue-hidden rows on their own', async () => {
    expect(await getProductStorefrontReachability(product({ catalogueHidden: true }))).toEqual({ reachable: false })
    expect(canPreviewDraftProducts).not.toHaveBeenCalled()
  })

  // "It stays out of the shop entirely" is what the switch promises, and a page
  // anyone can open by its address is in the shop.
  it('404s an active spare part for shoppers', async () => {
    vi.mocked(canPreviewDraftProducts).mockResolvedValue(false)
    expect(await getProductStorefrontReachability(product({ status: 'ACTIVE', partsOnly: true }))).toEqual({ reachable: false })
  })

  it('lets staff look at a spare part, flagged as a preview', async () => {
    vi.mocked(canPreviewDraftProducts).mockResolvedValue(true)
    expect(await getProductStorefrontReachability(product({ status: 'ACTIVE', partsOnly: true }))).toEqual({
      reachable: true,
      draftPreview: true,
    })
  })

  it('never previews an archived row, spare part or not', async () => {
    vi.mocked(canPreviewDraftProducts).mockResolvedValue(true)
    expect(await getProductStorefrontReachability(product({ status: 'ARCHIVED' }))).toEqual({ reachable: false })
    expect(await getProductStorefrontReachability(product({ status: 'ARCHIVED', partsOnly: true }))).toEqual({ reachable: false })
  })
})

describe('resolveProductForProductPage', () => {
  it('returns a draft directly when staff may preview it', async () => {
    vi.mocked(canPreviewDraftProducts).mockResolvedValue(true)
    const draft = product({ status: 'DRAFT' })
    expect(await resolveProductForProductPage('chair', draft)).toEqual({ product: draft, draftPreview: true })
    expect(resolveAliasedProduct).not.toHaveBeenCalled()
  })

  it('falls through to alias resolution when a draft is not reachable', async () => {
    vi.mocked(canPreviewDraftProducts).mockResolvedValue(false)
    const parent = product({ id: 'p2', slug: 'parent' })
    vi.mocked(resolveAliasedProduct).mockResolvedValue(parent)
    expect(await resolveProductForProductPage('variant', product({ status: 'DRAFT', catalogueHidden: true }))).toEqual({
      product: parent,
      draftPreview: false,
    })
  })
})

describe('supplier preview', () => {
  it('lets a password holder see a draft page, flagged as theirs', async () => {
    vi.mocked(canPreviewDraftProducts).mockResolvedValue(false)
    vi.mocked(hasSupplierPreviewAccess).mockResolvedValue(true)
    const draft = product({ status: 'DRAFT' })
    expect(await resolveProductForProductPage('chair', draft)).toEqual({ product: draft, draftPreview: true, supplierPreview: true })
  })

  // Questions and back-in-stock alerts ask without the option: a previewer
  // must not leave either against a product that is not on sale.
  it('is off unless the caller asks for it', async () => {
    vi.mocked(canPreviewDraftProducts).mockResolvedValue(false)
    vi.mocked(hasSupplierPreviewAccess).mockResolvedValue(true)
    expect(await getProductStorefrontReachability(product({ status: 'DRAFT' }))).toEqual({ reachable: false })
    expect(hasSupplierPreviewAccess).not.toHaveBeenCalled()
  })

  it('treats staff as staff even when they also hold the password', async () => {
    vi.mocked(canPreviewDraftProducts).mockResolvedValue(true)
    vi.mocked(hasSupplierPreviewAccess).mockResolvedValue(true)
    const draft = product({ status: 'DRAFT' })
    expect(await resolveProductForProductPage('chair', draft)).toEqual({ product: draft, draftPreview: true })
  })

  it('still 404s without the password', async () => {
    vi.mocked(canPreviewDraftProducts).mockResolvedValue(false)
    vi.mocked(resolveAliasedProduct).mockResolvedValue(null)
    expect(await resolveProductForProductPage('chair', product({ status: 'DRAFT' }))).toBeNull()
  })
})
