// Server-side resolver for the `shop.product-variant-group` extension point:
// every buyable combination a listing comes in, so the product page's
// structured data can publish a schema.org ProductGroup instead of a lone
// Product.
//
// Why shop asks at all. A listing with options used to publish one Product with
// an AggregateOffer spanning the cheapest and dearest choice - which tells a
// crawler there is a range and nothing about what is IN it. An assistant asked
// "does this chair come with arms?" reads that block and cannot say, because the
// arms were never written down anywhere it looks. A ProductGroup with `hasVariant`
// entries is how schema.org (and Google's product-variant rules) say "this one
// listing, in these combinations, at these prices".
//
// Sister to `shop.product-selected-variation` (lib/product-selected-variation.ts):
// that one answers "which single combination does THIS URL name", and when it
// answers the page describes that one chair. This one answers "what does the
// bare listing come in", and is only asked about the listing's own address.
//
// What comes back is shop's vocabulary, not a schema.org document: option names,
// value labels, money, stock, pictures and an address. Turning that into
// ProductGroup markup (which option is a `color`, how many variants a page can
// carry, which side of tax the figures go out on) is shop's job and lives in
// lib/product-jsonld.ts, so a provider can never publish something shop's own
// rules would not.
//
// Prices are in the shop's STORED terms - the same side of tax as shp_products -
// because the caller is the one that knows which side it must publish. Same rule
// as the selected-variation point, for the same reason.
//
// Identifiers (brand, GTIN, MPN) are NOT here. They come back through
// `shop.product-merchant-facts` keyed on each member's `productId`, so the rule
// that decides them lives in one place whether the asker is a product page or a
// feed.
//
// Pattern-copy of lib/product-selected-variation.ts: providers are discovered
// through the active modules' manifests and the generated
// moduleExtensionPointComponents map, and `resolve` MUST be server-safe.
//
// A provider does NOT need to import anything from this file. The types below
// are the contract, and a provider may declare a structurally identical copy of
// its own - which is what lets the provider ship before or after this file
// without either build breaking.
import { getInstalledManifests } from '@/lib/modules/live-status'
import type { ShpProduct } from '@/modules/shop/lib/types'

/** One option a combination answers, in the listing's display order. */
export type ShopVariantGroupChoice = {
  /** The option's name as the shopper sees it - "Upholstery Colour". */
  option: string
  /** The value's label as the shopper sees it - "Black". */
  value: string
}

export type ShopVariantGroupMember = {
  /** The child product row this combination is. The id to ask every other seam
   *  about - identifiers above all. */
  productId: string
  /** What this combination answers, one entry per option it carries, in the
   *  listing's display order. Never empty: a combination answering nothing is
   *  not one a shopper can pick. */
  choices: ShopVariantGroupChoice[]
  /** Its own product code, where it has one. */
  sku: string | null
  /** The canonical query string for it ('a=b&c=d', no leading '?'): the same
   *  string the sitemap lists and the canonical tag names. Members without an
   *  address of their own are left out by the provider, never sent with null. */
  canonicalQuery: string
  /** What it is actually charged, sale price included where the shop has sale
   *  prices switched on. Stored terms. */
  price: number
  /** Its own normal price, where it is currently reduced. Null otherwise.
   *  Stored terms. */
  compareAtPrice: number | null
  /** Its recommended retail price, where the shop shows one. Null otherwise.
   *  Stored terms. */
  retailPrice: number | null
  /** Whether it can be bought right now (back-orders and pre-orders count). */
  inStock: boolean
  /** Its own photographs, primary first. Possibly relative - absolutising is the
   *  caller's job, as it is everywhere else media travels. */
  imageUrls: string[]
}

export type ShopVariantGroup = {
  /** Every option the listing asks about, in display order. */
  options: string[]
  /** Every enabled combination with an address of its own, in the listing's own
   *  order. Uncapped: how many a page can carry is the caller's decision. */
  members: ShopVariantGroupMember[]
}

export type ShopVariantGroupProvider = {
  /** The listing's combinations, or null to decline - a product with no
   *  options declines, and shop then publishes the plain Product it always has. */
  resolve: (product: ShpProduct) => Promise<ShopVariantGroup | null> | ShopVariantGroup | null
}

type ExtensionPointEntry = { point: string; id: string }

const POINT = 'shop.product-variant-group'

/**
 * The listing's combinations, or null.
 *
 * First answer wins, the rule every other multi-provider point here follows: two
 * modules describing one listing's variants two ways would publish a document
 * that changes depending on install order.
 *
 * A provider that throws is skipped. A product page with the plain Product
 * markup it had before this point existed beats a 500.
 */
export async function resolveVariantGroup(product: ShpProduct): Promise<ShopVariantGroup | null> {
  // Dynamic on purpose, as everywhere else in this module that reads the
  // registry: a static edge from here closes an import cycle through the
  // registry's own contributed components. See scripts/check-import-cycles.mjs.
  const { modulePublicExtensionPointComponents: moduleExtensionPointComponents } =
    await import('@/lib/modules/extension-points.public')
  const providers = moduleExtensionPointComponents[POINT] ?? {}
  if (Object.keys(providers).length === 0) return null

  const modules = await getInstalledManifests()

  for (const mod of modules) {
    const manifest = mod.manifest as { extensionPoints?: ExtensionPointEntry[] } | null
    if (!manifest?.extensionPoints) continue
    for (const entry of manifest.extensionPoints) {
      if (entry.point !== POINT) continue
      const provider = providers[entry.id] as ShopVariantGroupProvider | undefined
      if (!provider) continue
      try {
        const resolved = await provider.resolve(product)
        if (resolved && resolved.members.length > 0) return resolved
      } catch (error) {
        console.error(`[shop] variant-group provider "${entry.id}" failed:`, error)
      }
    }
  }
  return null
}
