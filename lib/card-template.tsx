import type { Data } from '@puckeditor/core'
import { prisma } from '@/lib/db/prisma'
import { resolveThemeLayout } from '@/lib/layout/resolveThemeLayout'
import type { LayoutRef } from '@/lib/puck/LayoutPickerField'
import type { PuckData, ShpProduct, ShpProductMedia, ShpTag, ShpTagBadge } from '@/modules/shop/lib/types'
import { injectShopProductCardEmbed } from '@/modules/shop/lib/inject-part-context'
import { formatMoney } from '@/modules/shop/lib/money'
import { TaxViewMoney, TaxViewNote } from '@/modules/shop/components/public/TaxViewText'
import { isOnSale, priceView } from '@/modules/shop/lib/pricing'
import { resolveTagBadges } from '@/modules/shop/lib/tag-badges'
import { makeDisplayAdjuster, NO_TAX_DISPLAY, productTaxView, type TaxDisplay } from '@/modules/shop/lib/tax-display'
import { SHOP_DEFAULT_COMMERCE_MODE, type ResolvedShopCommerceMode } from '@/modules/shop/lib/commerce-mode-shared'
import type { CardPartContext, CardBadge, PartImage } from '@/modules/shop/components/puck/parts/part-context'
import type { ShopCardExtra } from '@/modules/shop/lib/card-media'
import { mergeCardImages } from '@/modules/shop/lib/card-image-order'
import type { ShopCardFromPrice } from '@/modules/shop/lib/card-price'
import { productHref, type ProductUrlStyle } from '@/modules/shop/lib/product-url'
import { resolveProductAdminEditBase } from '@/modules/shop/lib/admin-edit'
import { CactusRender } from '@/lib/puck/CactusRender'

// Server-only helper shared by every product-card surface (grid, related,
// featured, single). It resolves the one Product Card template - a per-block
// override if the surface was given one, else the published `shopProductCard`
// default - and stamps it once per product with injected context. There is no
// hardcoded design fallback: the published Default starter is the source of
// truth (see SPEC_shop_block_layouts.md). The tiny MinimalCard below is only a
// safety net for the pathological case where an owner has unpublished every
// card layout, so the storefront never renders a blank grid.
//
// config.rsc is imported dynamically (as LayoutEmbedRsc does) to avoid an import
// cycle: config.rsc -> module-rsc-components -> these surfaces -> this file.

export async function resolveCardTemplate(layoutRef?: LayoutRef | null): Promise<PuckData | null> {
  let layout = null
  if (layoutRef?.id) {
    layout = await prisma.layout.findUnique({ where: { id: layoutRef.id } }).catch(() => null)
  }
  if (!layout?.builderData) {
    layout = await resolveThemeLayout('shopProductCard', { moduleName: 'shop' })
  }
  if (!layout?.builderData) return null
  return layout.builderData as PuckData
}

function isOutOfStock(product: ShpProduct): boolean {
  return (
    !!product.trackInventory &&
    (product.stockCount ?? 0) <= 0 &&
    product.outOfStockBehaviour === 'BLOCK' &&
    !product.isPreOrder
  )
}

// Every card surface needs the same two lookups off the one listTags() call it
// already makes: id -> slug, which is what the historical 'new'/'trade' badges
// and the card context read, and id -> the whole row, which is what an owner's
// own tag badge needs. Built together here so a surface cannot pass one and
// forget the other.
export function buildTagMaps(tags: ShpTag[]): { tagById: Map<string, string>; tagsById: Map<string, ShpTagBadge> } {
  return {
    tagById: new Map(tags.map((t) => [t.id, t.slug])),
    tagsById: new Map(tags.map((t) => [t.id, t])),
  }
}

// Every badge a card has earned, in the order they are printed. Stock and
// pre-order facts lead, ahead of anything an owner labelled a product with - a
// shopper needs "Out of stock" before "Bestseller" - then the owner's own
// badges, then the historical built-in ones.
//
// `owned` is the owner-defined badges this product earned, highest first (see
// lib/tag-badges.ts, shared with the product page). Empty where a surface has
// not passed its tag rows - a companion module's grid built before this existed -
// and the two historical hardcoded slugs below then carry on exactly as they
// always did. A tag whose slug is 'new' or 'trade' and which carries its own
// badge would otherwise print twice, once in the owner's colours and once in the
// built-in ones, so the hardcoded pair stand down where that has happened - the
// same rule the product page applies (ShopDetailBadgesRsc).
function badgesFor(product: ShpProduct, tagSlugs: string[], outOfStock: boolean, owned: CardBadge[]): CardBadge[] {
  const badges: CardBadge[] = []
  // Only staff are ever shown a draft on the storefront (lib/draft-visibility.ts),
  // and it says so first, so nobody mistakes it for something shoppers can see.
  if (product.status === 'DRAFT') badges.push({ label: 'Draft', variant: 'muted' })
  if (outOfStock) badges.push({ label: 'Out of stock', variant: 'muted' })
  else if (product.isPreOrder) badges.push({ label: 'Pre-order', variant: 'new' })
  badges.push(...owned)
  const ownedSlugs = new Set(owned.map((b) => b.slug))
  if (!ownedSlugs.has('new') && tagSlugs.includes('new')) badges.push({ label: 'New', variant: 'new' })
  const lowStock =
    !!product.trackInventory &&
    product.stockCount != null &&
    product.stockCount > 0 &&
    product.lowStockThreshold != null &&
    product.stockCount <= product.lowStockThreshold
  if (lowStock) badges.push({ label: 'Low stock', variant: 'low' })
  if (!ownedSlugs.has('trade') && tagSlugs.includes('trade')) badges.push({ label: 'Trade price', variant: 'trade' })
  return badges
}

// Builds the per-product context from data the surface already loaded - no
// re-query happens here (spec wrinkle 1: pass data down, don't re-fetch).
export function buildCardContext(
  product: ShpProduct,
  media: ShpProductMedia[],
  tagById: Map<string, string>,
  tagIds: string[],
  currencySymbol: string,
  // Which optional price types the shop has switched on, and whether an RRP is
  // shown to shoppers. Optional so a card surface in another module that has not
  // been rebuilt still compiles; without it a sale price set on a product shows
  // even if the shop has since switched sale prices off.
  // `taxDisplay` is how the shop prints prices as against how it stores them,
  // resolved once for the whole grid (lib/tax-display.ts) and applied here to
  // the product's own figures AND to a companion module's "from" price, so a
  // card can never show one of them net beside the other gross.
  // `commerce` is how the shop is transacted with (lib/commerce-mode.ts),
  // resolved once for the whole grid like taxDisplay. Optional for the same
  // reason: a card surface in another module that has not been rebuilt still
  // compiles, and falls back to shop's own basket behaviour.
  // `productUrlStyle` rides along the same way (callers spread the whole shop
  // config in here): it decides the card's link target via productHref().
  // Absent - a surface built before the setting existed - means the classic
  // /shop/products/<slug> form, which is also the setting's own default.
  pricing?: { enabledPriceTypes?: readonly string[]; showRetailPrice?: boolean; taxDisplay?: TaxDisplay; commerce?: ResolvedShopCommerceMode; productUrlStyle?: ProductUrlStyle },
  // The figure when a companion module prices this product itself
  // (shop-variations), resolved once for the whole grid via resolveCardFromPrices
  // and passed in per product. Null/absent leaves the card on shop's own price.
  fromPrice?: ShopCardFromPrice | null,
  // Images + overlays contributed by companion modules through `shop.card-media`,
  // resolved once for the whole grid via resolveShopCardExtras and passed in per
  // product. Absent on a shop-only site and for any product no module added to.
  extra?: ShopCardExtra,
  // The full tag rows behind `tagById`, keyed the same way, so a tag that has
  // switched its own badge on can be printed with its own label and colours.
  // Optional deliberately: filters-for-shop and product-attributes-for-shop both
  // call this, and a copy of either built before tag badges existed keeps
  // compiling and keeps rendering exactly the badges it always did.
  tagsById?: Map<string, ShpTagBadge>,
): CardPartContext {
  // The product's own pictures, primary first then the rest in position order,
  // videos-by-URL excluded (they cannot sit in an <img>) - the same filter the
  // detail gallery uses. Contributed photos are folded in below.
  const usable = media.filter((m) => m.type !== 'VIDEO_URL')
  const primary = usable.find((m) => m.isPrimary) ?? usable[0]
  const ordered = primary ? [primary, ...usable.filter((m) => m !== primary)] : usable
  // The card draws the 300px copy where the library has one, and the original
  // where it does not. Decided here rather than at each <img>, so every card
  // renderer in every module - shop's own, the discovery tool's, the attribute
  // filter grid's - gets the small picture without being rebuilt, and none of
  // them can put a full-size studio photograph in a 300px tile by accident. The
  // original travels alongside as `fullUrl` for anything that wants the big one.
  const ownImages: PartImage[] = ordered.map((m) => ({
    url: m.thumbUrl ?? m.url,
    fullUrl: m.url,
    alt: m.altText ?? product.name,
  }))
  // The product's own pictures with any a companion module folded in at the slot
  // it asked for. This is how a card ends up in the same order as the product
  // page's gallery: the owner arranges both in one grid on the Images tab, so the
  // tile a shopper hovers and the page they land on cannot disagree about which
  // picture is second. See lib/card-image-order.ts for the rule.
  const images = mergeCardImages(ownImages, extra?.images ?? [], extra?.leadImages ?? [])
  // A contributed image carries no alt of its own where the media row had none -
  // fine for a supplementary picture behind the arrows, not fine for the one the
  // card leads with, which is all a screen reader meets before the name. Only the
  // first, and only when it is blank.
  if (images[0] && !images[0].alt) images[0] = { ...images[0], alt: product.name }
  const tagSlugs = tagIds.map((id) => tagById.get(id)).filter((s): s is string => Boolean(s))
  const productTags = tagsById
    ? tagIds.map((id) => tagsById.get(id)).filter((t): t is ShpTagBadge => Boolean(t))
    : []
  // Automatic tags are never in tagIds - there is nothing in shp_product_tags to
  // put them there. A product is in the "On Sale" one while its own price is
  // reduced, or while a companion module says one of its variations is (a
  // variations listing's own price columns are not the ones that get discounted).
  const reduced = isOnSale(product, pricing?.enabledPriceTypes) || fromPrice?.onSale === true
  const allTags = tagsById ? [...tagsById.values()] : []
  if (reduced) {
    for (const tag of allTags) {
      if (tag.autoRule === 'sale' && !tagSlugs.includes(tag.slug)) tagSlugs.push(tag.slug)
    }
  }
  const ownedBadges = resolveTagBadges(productTags, allTags, reduced)
  const badges = badgesFor(product, tagSlugs, isOutOfStock(product), ownedBadges)
  const taxDisplay = pricing?.taxDisplay ?? NO_TAX_DISPLAY
  const adjust = makeDisplayAdjuster(taxDisplay, product.taxClassId)
  return {
    product,
    image: images[0] ?? null,
    images,
    overlays: extra?.overlays ?? [],
    facts: extra?.facts ?? [],
    currencySymbol,
    commerce: pricing?.commerce ?? SHOP_DEFAULT_COMMERCE_MODE,
    prices: priceView(product, pricing?.enabledPriceTypes, adjust),
    priceSuffix: taxDisplay.display.suffix,
    taxView: productTaxView(taxDisplay, product.taxClassId),
    showRetailPrice: pricing?.showRetailPrice ?? false,
    badges,
    // The first of them, kept so a card surface built before the card printed
    // more than one still compiles and still shows the top badge.
    badge: badges[0] ?? null,
    fromPrice: fromPrice ? (adjust ? adjust(Number(fromPrice.price)).toFixed(2) : fromPrice.price) : null,
    fromPriceVaries: fromPrice?.varies ?? false,
    // Converted the same way as the "from" price beside it, so a card can never
    // print one of the pair net and the other gross.
    fromPriceRrp: fromPrice?.rrp ? (adjust ? adjust(Number(fromPrice.rrp)).toFixed(2) : fromPrice.rrp) : null,
    productHref: productHref(product.slug, pricing?.productUrlStyle ?? 'SHOP'),
  }
}

export type CardItem = { product: ShpProduct; ctx: CardPartContext }

// Hands every card in a grid the shortcut back into its own editor, for the one
// person entitled to it. Who is looking is asked once for the whole grid rather
// than once per card (see lib/admin-edit.ts), and a shopper gets the items back
// untouched - object-identical - so a public page's markup is unchanged and
// nothing extra is rendered for the 99.9% of visits that are not an admin's.
// Applied by renderCards below, so shop's own surfaces get it for free; a
// companion module rendering the card anchor itself (filters-for-shop's grid)
// calls this on its items first.
export async function withCardAdminEditHrefs(items: CardItem[]): Promise<CardItem[]> {
  const base = await resolveProductAdminEditBase()
  if (!base) return items
  return items.map((item) => ({ ...item, ctx: { ...item.ctx, adminEditHref: `${base}/${item.product.id}` } }))
}

// Stamps the template for each product and returns the card anchors. The
// surface supplies the `.shop-grid` wrapper and emits shopCardCss once.
// Returns the cards as an ARRAY rather than a bare ReactNode. It always did -
// the body is one items.map - but the looser type meant a caller wanting to
// slice the list (the pager) could not, and every caller that just drops it into
// JSX is unaffected either way.
//
// `eagerCount` is how many of the cards at the front of this list are above the
// fold. Those load their picture eagerly and at high priority; everything after
// them stays lazy. It defaults to none, so a surface that has not thought about
// it - a related-products strip, an upsell row, page nine of a pager - keeps
// every card lazy, which is the safe answer for anything below the fold.
export async function renderCards(template: PuckData, items: CardItem[], eagerCount = 0): Promise<React.ReactNode[]> {
  const { getModuleLayoutPuckRscConfig } = await import('@/lib/puck/config.rsc')
  const config = getModuleLayoutPuckRscConfig('shopProductCard')
  // Every block registered for this layout type, shop's own parts and any a
  // companion module contributed. They all get the card context injected, so a
  // module's card part renders real data rather than its editor skeleton.
  const partTypes = config.categories.blocks.components
  const withEdit = await withCardAdminEditHrefs(items)
  return withEdit.map(({ product, ctx }, at) => {
    const data = injectShopProductCardEmbed(template, at < eagerCount ? { ...ctx, eager: true } : ctx, partTypes)
    return (
      <div key={product.id} className="shop-card">
        {/* Stretched link: the whole card still navigates, but the anchor is a
            sibling under the parts rather than wrapping them. That is what lets the
            image carousel's arrows and the 3D icon inside the card be real, focusable
            buttons instead of interactive content illegally nested in an <a>. The
            link sits above the picture and text (z-index) but below those controls -
            see shopCardCss. */}
        <a className="shop-card-link" href={ctx.productHref} aria-label={product.name} />
        <CactusRender config={config as any} data={data as Data} />
      </div>
    )
  })
}

// Safety-net card used only when no Product Card layout is published at all.
export function MinimalCard({ product, ctx }: CardItem) {
  const money = (amount: number) => formatMoney(amount, ctx.currencySymbol)
  return (
    <a href={ctx.productHref} className="shop-card">
      <div className="shop-card-img">
        {ctx.image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={ctx.image.url} alt={ctx.image.alt} loading="lazy" decoding="async" />
        )}
      </div>
      <h3 className="shop-card-name">{product.name}</h3>
      <div className="shop-card-pricerow">
        {/* A shop quoting by hand shows its stand-in wording once, not a "POA"
            in place of each of the three figures a priced card would carry. */}
        {ctx.commerce.hidePrices ? (
          <span className="shop-card-price">{ctx.commerce.hiddenPriceLabel}</span>
        ) : ctx.fromPrice != null ? (
          <span className="shop-card-price">{ctx.fromPriceVaries ? 'From ' : ''}<TaxViewMoney amount={Number(ctx.fromPrice)} view={ctx.taxView} format={money} /></span>
        ) : (
          <>
            <span className="shop-card-price"><TaxViewMoney amount={Number(ctx.prices.now)} view={ctx.taxView} format={money} /></span>
            {ctx.prices.was && <span className="shop-card-compare"><TaxViewMoney amount={Number(ctx.prices.was)} view={ctx.taxView} format={money} /></span>}
          </>
        )}
        {!ctx.commerce.hidePrices && <TaxViewNote view={ctx.taxView} suffix={ctx.priceSuffix} className="shop-card-taxnote" />}
      </div>
    </a>
  )
}
