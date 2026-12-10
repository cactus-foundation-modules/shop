import type { ReactNode } from 'react'
import type { Breakpoints } from '@/modules/shop/lib/breakpoints'
import type { ShopDetailSlot, ShopDetailSlotName } from '@/modules/shop/lib/detail-slot'
import type { ShopDetailSpecExtra } from '@/modules/shop/lib/detail-spec'
import type { ShopDetailTabExtra } from '@/modules/shop/lib/detail-tabs'
import type { ShopGalleryExtra } from '@/modules/shop/lib/gallery-media'
import type { CardFact, CardOverlay } from '@/modules/shop/lib/card-media'
import type { PriceView } from '@/modules/shop/lib/pricing'
import type { ResolvedShopCommerceMode } from '@/modules/shop/lib/commerce-mode-shared'
import type { OrderSizeDeductionLineView } from '@/modules/shop/lib/order-size-deduction'
import type { ShpFaqRendered } from '@/modules/shop/lib/faq'
import type { ShpProduct } from '@/modules/shop/lib/types'
import type { ProductTaxView } from '@/modules/shop/lib/tax-view-shared'
import type { SoldOutView } from '@/modules/shop/lib/sold-out'

// Shared context passed to the shop's part-blocks (the small draggable pieces
// that make up a Product Detail or Product Card layout). Each part reads its own
// slice; in the layout editor canvas `_ctx` is undefined and the part renders a
// labelled skeleton instead (the canvas has no product - same as the shop's
// other Puck blocks). The context is attached by the injectors
// (inject-product-detail-context.ts / inject-product-card-context.ts) onto a
// clone of the saved template just before it renders, so nothing is re-fetched
// per part.

// `sourceId` is an opaque tag a companion module may attach to an image it
// contributes through `shop.card-media` - shop-variations sets it to the variation
// (child product) the photo belongs to. Shop passes it through untouched; the card
// island hands the current image's sourceId to the overlay controls, so the 3D
// overlay can show the model for the variation currently on screen. Absent on the
// product's own photos.
//
// `promoted` says the contributing module counts this picture as belonging WITH the
// product's own rather than being a supplementary colour behind the arrows -
// shop-variations sets it on a variation ticked "Image up front", the same ones it
// puts in the product page's gallery. Shop only uses it to decide the card's
// hover-swap target: a promoted picture is a fair thing to reveal on hover, an
// arbitrary colour is not. Absent means supplementary, which is the default.
//
// `position` is where a contributed picture belongs in the FINISHED carousel -
// its index with the product's own photographs counted in, the same ordinal space
// the product editor's Images grid arranges them in. Absent means "after the
// product's own", which is where a contributed picture starts and what every
// contribution did before this existed. It is read forgivingly (see
// buildCardContext): one asking for slot 7 of a four-picture card lands at the
// end rather than being stranded past it.
//
// `url` is the picture this surface DRAWS, already chosen for the size it draws
// it at: a card context carries the 300px copy here, a product-page context
// carries the original. The choice is made once in the context builder rather
// than at each <img>, so every renderer in every module - shop's own cards, the
// discovery tool's, the attribute filter grid's - draws the right size without
// being rebuilt, and none of them can put a 646 KB studio photograph in a 300px
// tile by accident.
//
// `fullUrl` and `thumbUrl` are the two sizes themselves, both filled in from the
// media row wherever they exist, so a surface that wants the size it did NOT pick
// can have it: the product page draws `url` (the original) on the stage and
// `thumbUrl` in the strip of thumbnails beneath it. Either may be absent - an
// external host, a format not worth shrinking, a picture already small enough, a
// contributed picture from a module not rebuilt since this existed - and absent
// means "fall back to `url`", which is heavier but never wrong.
export type PartImage = {
  url: string
  fullUrl?: string
  thumbUrl?: string
  alt: string
  sourceId?: string
  promoted?: boolean
  position?: number | null
}

// The four original variants each map to a `.shop-card-badge-*` class of fixed
// token colours. 'tag' is the owner-defined one: a tag row switched its badge on
// and chose its own colours, which arrive in `colours` as already-sanitised CSS
// values and are painted inline (there is no class to write - the colours are
// per tag, not per site). Light and dark are both carried because a card is
// server-rendered once for both themes; the part emits a scoped rule rather than
// picking a side. Absent `colours` on a 'tag' badge just leaves it unstyled
// rather than blank, which cannot happen from the admin (the picker seeds both).
export type CardBadgeColours = { bg?: string; bgDark?: string; text?: string; textDark?: string }

export type CardBadge = {
  label: string
  variant: 'new' | 'low' | 'trade' | 'muted' | 'tag'
  colours?: CardBadgeColours
  // Which tag this came from, on a 'tag' badge only. Not for display: it is how
  // the product page knows that the built-in "New"/"Trade price" badges would be
  // saying the same thing twice, once in the owner's colours and once in the
  // hardcoded ones.
  slug?: string
}

// Injected onto every Product Detail part-block before the detail template
// renders. Derived values (outOfStock/lowStock/prices) are precomputed
// once by the injector so each part stays a dumb view of already-loaded data.
export type DetailPartContext = {
  product: ShpProduct
  /** The heading's chosen-values line. `choice` is what it shows ("Tansy
   *  Purple, With arms"), null on the bare listing; `base` and `pageTitle` let
   *  the variation picker rewrite it and the tab title on the client. */
  titleLine?: { slug: string; choice: string | null; base: string; pageTitle: string } | null
  images: PartImage[]
  currencySymbol: string
  tagSlugs: string[]
  // The owner-defined badges this product has earned, highest-priority first -
  // the same list the card gets, resolved by lib/tag-badges.ts, except the page
  // has room to print all of them rather than only the first. Includes the
  // automatic "On Sale" one when the product is actually reduced. Empty on a
  // shop whose tags carry no badges, which is every shop until somebody switches
  // one on.
  tagBadges: CardBadge[]
  digitalFile: { filename: string; size: number } | null
  bp: Breakpoints
  outOfStock: boolean
  lowStock: boolean
  // What the buy area says once the product has sold out (lib/sold-out.ts).
  soldOut: SoldOutView
  // Which figure is charged, which is struck through and what the saving is,
  // worked out once from the product's price types (lib/pricing.ts). Parts read
  // this rather than product.price, so a product on offer never shows one price
  // on the card and charges another at the till.
  prices: PriceView
  // How this shop is transacted with (see lib/commerce-mode.ts): what the buy
  // button says, and whether a price may be printed at all. Resolved once per
  // page with the rest of the context, because a part's render is synchronous.
  commerce: ResolvedShopCommerceMode
  // Text the shop appends to every price it prints ("inc. VAT"), or '' where it
  // has set none. The figures in `prices` are already converted to match it -
  // this is only the wording (Shop settings > Tax & shipping).
  priceSuffix: string
  // The shopper's with/without VAT switch for this product, or null where the
  // shop has it off (lib/tax-view-shared.ts). Where it is on, every figure is
  // printed on both sides - `prices` is still the side the page opens on - and
  // the wording comes from here rather than `priceSuffix`.
  taxView: ProductTaxView | null
  // Whether the shop puts its RRP in front of shoppers. The figure itself is on
  // `prices.rrp`, and is null unless it sits above what is being charged.
  showRetailPrice: boolean
  // What to call the supplier on the storefront, or null when the shop either
  // does not record one or keeps it to itself (shop settings > General >
  // Suppliers). Parts read this rather than the config, so the two switches are
  // resolved once per page rather than once per part.
  supplierLabel: string | null
  // The supplier as a BADGE - the bare name, and where its page lives when the
  // shop publishes one. Sits in the badge row above the title, where it reads as
  // a brand mark rather than as a disclosure; the labelled Specification row is
  // a separate thing and keeps its label. Null where the shop does not record a
  // supplier, keeps it to itself, or this product has none. The PARENT listing's
  // supplier, not the chosen variation's: a brand mark that flickered as options
  // changed would read as a fault.
  supplierBadge: { name: string; href: string | null } | null
  // Order-size deduction (lib/order-size-deduction.ts). Null on every shop that
  // has the feature switched off, where the part renders nothing and mounts no
  // island at all. `line` is the sentence the page OPENS with, already worked out
  // server-side and already on the shop's display side of tax; null where this
  // product carries nothing, which on a listing with variations is the usual case
  // - the island fills it in once the shopper settles on a combination.
  orderSizeDeduction: { line: OrderSizeDeductionLineView | null } | null
  // Set by the injector when a companion module claims this product through the
  // `shop.product-detail-parts` point (see lib/detail-slot.ts). Null on a
  // shop-only site and for every unclaimed product, where the parts below render
  // shop's own markup unchanged. Resolved once per page, not once per part.
  slot: ShopDetailSlot | null
  // The parts the layout already answers with a companion module's own blocks -
  // a price block dropped in beside shop's Price part, say. Unlike `slot.covered`
  // this holds whether or not the module claimed the product, because a block in
  // the layout prints on every product the layout is used for: without it, a
  // product with nothing to choose showed its price twice, shop's part and the
  // module's block one above the other. Shop renders nothing for a part named
  // here. Empty on a shop-only site.
  coveredParts: ShopDetailSlotName[]
  // Every block type in the layout being rendered, passed through to any slot
  // component so a provider can stand down a piece the author has already placed
  // as a block of its own. See SlotBase in lib/detail-slot.ts.
  layoutBlockTypes: string[]
  // Extra gallery items contributed through `shop.gallery-media` (see
  // lib/gallery-media.ts) - additive thumbnails, not a replacement for a part of
  // ours, so unlike `slot` this is a list rather than a single winner. Empty on a
  // shop-only site and for any product no module has extra media for. Resolved
  // here, with the rest of the context, because a part's render must stay
  // synchronous - see ShopDetailGalleryRsc.
  galleryExtras: ShopGalleryExtra[]
  // Extra tabs contributed through `shop.product-detail-tabs` (see
  // lib/detail-tabs.ts), already loaded and ordered. Additive like
  // `galleryExtras`, and resolved here for the same reason: ShopDetailTabsRsc
  // renders synchronously and cannot await a provider itself. Empty on a
  // shop-only site.
  detailTabs: ShopDetailTabExtra[]
  // The Specification tab body a companion module has taken over for this product
  // through `shop.product-detail-spec` (see lib/detail-spec.ts) - a set of headed
  // attribute groups, say, in place of shop's own SKU/Type/Weight/Dimensions
  // facts. A single winner, not a list, because it REPLACES the tab body rather
  // than adding to it, so unlike `detailTabs` it is one or none. Null on a
  // shop-only site and for every product no provider claimed, where the tab
  // renders shop's own facts table unchanged. Resolved once here for the same
  // reason as the rest: buildDetailSections runs synchronously.
  specOverride: ShopDetailSpecExtra | null
  // The questions this product's FAQs section prints, in order: its own, then
  // its category's (and its category's parents'), then the shop-wide ones, with
  // the nearer answer winning wherever the same question is asked twice. Merged
  // once here by lib/faq.ts because buildDetailSections runs synchronously and
  // the walk up the category tree is a query. Empty on a shop with the feature
  // switched off and on every product nobody has written a question for, where
  // no FAQs section and no nav link appear at all.
  faqs: ShpFaqRendered[]
  // The "Ask a question" form under those questions, or null on a shop that has
  // not switched it on. Carries its own wording because the strings are shop
  // settings and buildDetailSections runs nowhere near the config.
  //
  // Not gated on `faqs` being empty, and that is the point: the FAQs section
  // appears whenever asking is on, so a product nobody has written a question
  // for can still be asked about.
  askQuestion: { buttonLabel: string; intro: string; thanks: string } | null
  // What the FAQ search box says before anything is typed. A shop setting, for
  // the same reason the ask-a-question wording is one, and carried here for the
  // same reason: buildDetailSections runs nowhere near the config.
  faqSearchPlaceholder: string
  // The product's opt-in designed description, already rendered from its Puck
  // doc (shp_products.description_puck) by the RSC block. Null when the product
  // has no designed body, where the Description tab falls back to the plain-text
  // `description`. Built once here so the parts stay synchronous.
  descriptionBody?: ReactNode
  // Where this product is edited, for a signed-in admin looking at its public
  // page - the Title part turns the product name into a link to it, opened in a
  // new tab so the storefront stays put. Null for shoppers and for staff without
  // permission to edit products, so the admin URL never appears in a public
  // page's markup. Resolved once per page by lib/admin-edit.ts.
  adminEditHref: string | null
  // Whether the person looking may be shown the actual stock figure rather than
  // just "In stock" - see lib/admin-stock.ts. False for every shopper, so the
  // number is never rendered into a public page. The Badges part reads it and
  // takes the figure itself off `product`; nothing else is fetched for it.
  showAdminStock: boolean
  // Whether the person looking may be shown the shop's buying codes - the sale
  // SKU, and (through the variations module's own picker) the chosen
  // combination's SKU. See lib/admin-codes.ts. False for every shopper, so a
  // clearance code is never rendered into a public page. The SKU part reads it
  // and takes the codes themselves off `product`.
  showAdminCodes: boolean
  // Whether the person looking may be shown what the returns policy says about
  // this product - see lib/admin-returns.ts. False for every shopper, so neither
  // the answer nor the owner's wording is ever rendered into a public page. The
  // SKU part reads it and takes `returnable`/`nonReturnableNote` off `product`.
  showAdminReturns: boolean
}

// Injected onto every Product Card part-block, once per product, when a card
// template is stamped across a grid (or a single-product surface). `firstCard`
// lets the card CSS be emitted a single time per grid rather than once per card.
export type CardPartContext = {
  product: ShpProduct
  // The card's first image (primary, or first non-video media). Kept for the
  // simple single-image render path and so any not-yet-rebuilt surface still has
  // something to show. `images[0]` and this are the same picture.
  image: PartImage | null
  // Every picture the card can flick through, in order: the product's own media
  // first, then any a companion module folded in through `shop.card-media`
  // (shop-variations adds variation photos). One entry = the plain single image;
  // more than one lights up the carousel arrows. Resolved once per card.
  images: PartImage[]
  // Overlay controls a companion module pinned over the card image through
  // `shop.card-media` - today the product-3d-views "view in 3D" icon. Each carries
  // its own client component and an opaque payload. Empty on a shop-only site and
  // for every product no module has an overlay for.
  overlays: CardOverlay[]
  // Opaque payloads companion modules contributed through `shop.card-media`, each
  // tagged with the extension-point id that produced it. Shop renders none of
  // them: a module that contributes one also registers its own card part-block
  // against the `shopProductCard` layout type, and that block finds its own entry
  // here by id. Empty on a shop-only site and for any product no module had
  // anything to say about.
  facts: CardFact[]
  // Whether this card's picture is one of the handful at the very top of a grid,
  // i.e. one the shopper is looking at before they scroll. Those load eagerly and
  // at high priority; every other card on the page stays lazy, because a grid is
  // the one place a card is drawn hundreds of times over.
  //
  // Only a surface that IS a page's main grid sets it - see renderCards. A
  // related-products strip or an upsell row is below the fold by construction and
  // leaves every card lazy, whatever its position within the strip.
  eager?: boolean
  currencySymbol: string
  // As DetailPartContext.commerce, resolved once per grid rather than per card.
  commerce: ResolvedShopCommerceMode
  prices: PriceView
  // As DetailPartContext.priceSuffix - the wording only; `prices` and
  // `fromPrice` already carry the converted figures.
  priceSuffix: string
  // As DetailPartContext.taxView. Optional so a companion module building a card
  // context of its own against the older shape still compiles.
  taxView?: ProductTaxView | null
  showRetailPrice: boolean
  // Every badge this product has earned, in print order: stock and pre-order
  // facts first, then the owner's own tag badges (lib/tag-badges.ts, the same
  // list the product page gets), then the built-in "New"/"Low stock"/"Trade
  // price" ones. The Badge part prints the lot, stacked down the corner of the
  // picture, each kind still subject to its own switch on the part.
  badges: CardBadge[]
  // The first of them. Kept only so a card surface built before the card
  // printed more than one badge keeps compiling; nothing in shop reads it.
  badge: CardBadge | null
  // Set when a companion module prices this product itself (shop-variations,
  // through `shop.product-card-prices`): the cheapest figure, as a decimal-pound
  // string, shown in place of the product's own price. Null on a shop-only site
  // and for every product with no such pricing, where the card shows `prices`
  // unchanged. Resolved once per grid, not per card.
  fromPrice: string | null
  // Whether that figure is the bottom of a real range. False when every choice
  // costs the same, in which case the price part drops the "From £…" prefix:
  // there is nothing to count up from.
  fromPriceVaries: boolean
  // The RRP to sit beside `fromPrice`: the cheapest one the choices carry, so
  // the two figures on the card are both the bottom of the range. Null where
  // the module pricing this product says nothing about RRPs, where none of the
  // choices carries one worth quoting, or where the shop keeps retail prices to
  // itself - `showRetailPrice` gates this exactly as it gates `prices.rrp`.
  fromPriceRrp: string | null
  // Where the card links to, in the shop's chosen product URL style
  // (lib/product-url.ts): '/shop/products/<slug>' or, on the ROOT style,
  // '/<slug>'. Resolved by buildCardContext so every card surface - shop's own
  // grids and companion modules' - agrees without each one reading the config.
  productHref: string
  // Where this product is edited, for a signed-in admin looking at a grid of
  // cards - the Name part turns the product name into a link to it, opened in a
  // new tab so the category page stays put. The same shortcut the product page's
  // title has had (DetailPartContext.adminEditHref), and the same gate: null for
  // shoppers and for staff without permission to edit products, so the admin URL
  // never appears in a public page's markup. Resolved once per grid, not per
  // card - see lib/card-template.tsx. Optional, so a card surface built before
  // this existed (a companion module's own grid) still compiles and simply shows
  // no shortcut.
  adminEditHref?: string | null
}
