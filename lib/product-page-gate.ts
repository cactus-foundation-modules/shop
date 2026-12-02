import { canPreviewDraftProducts } from '@/modules/shop/lib/access'
import { resolveAliasedProduct } from '@/modules/shop/lib/product-page-resolver'
import { hasSupplierPreviewAccess } from '@/modules/shop/lib/supplier-preview'
import type { ShpProduct } from '@/modules/shop/lib/types'

export type ProductPageGateResult = {
  product: ShpProduct
  /** Someone other than a shopper viewing a draft nobody else can reach: staff, or a password holder. */
  draftPreview: boolean
  /** The draft is open to this visitor only because they typed its preview password. */
  supplierPreview?: boolean
}

export type ReachabilityOptions = {
  /**
   * Let a visitor who has typed a draft's preview password through. On for
   * reads of the page (the page itself, its details page, the public product
   * payload); left off for anything that writes on a shopper's behalf - a
   * question or a back-in-stock alert against a draft is not something an
   * outside previewer should be leaving.
   */
  allowSupplierPreview?: boolean
}

type Reachability = { reachable: true; draftPreview: boolean; supplierPreview?: boolean } | { reachable: false }

/** Whether this row may be shown on the storefront at all, before alias logic. */
export async function getProductStorefrontReachability(
  product: ShpProduct,
  opts: ReachabilityOptions = {},
): Promise<Reachability> {
  if (product.catalogueHidden) return { reachable: false }
  // A spare part is kept off every storefront surface, and its own page is one
  // of them: left reachable, anyone holding the address could open it and buy
  // the part. Staff still see it, flagged and unindexed the same way as a
  // draft, since checking what a part looks like is a fair thing to want.
  if (product.status === 'ACTIVE' && !product.partsOnly) return { reachable: true, draftPreview: false }
  if ((product.status === 'DRAFT' || product.status === 'ACTIVE') && (await canPreviewDraftProducts())) {
    return { reachable: true, draftPreview: true }
  }
  if (opts.allowSupplierPreview && (await hasSupplierPreviewAccess(product))) {
    return { reachable: true, draftPreview: true, supplierPreview: true }
  }
  return { reachable: false }
}

/** The product a product-page URL should render, or null when it should 404. */
export async function resolveProductForProductPage(
  slug: string,
  found: ShpProduct | null,
): Promise<ProductPageGateResult | null> {
  if (!found) {
    const aliased = await resolveAliasedProduct(slug, null)
    return aliased ? { product: aliased, draftPreview: false } : null
  }

  const reach = await getProductStorefrontReachability(found, { allowSupplierPreview: true })
  if (reach.reachable) {
    return reach.supplierPreview
      ? { product: found, draftPreview: true, supplierPreview: true }
      : { product: found, draftPreview: reach.draftPreview }
  }

  const aliased = await resolveAliasedProduct(slug, found)
  return aliased ? { product: aliased, draftPreview: false } : null
}
