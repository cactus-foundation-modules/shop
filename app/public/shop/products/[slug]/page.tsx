import { cache } from 'react'
import { notFound } from 'next/navigation'
import { redirectIfStaleProductSlug } from '@/modules/shop/lib/product-slug-redirect'
import type { Data } from '@puckeditor/core'
import type { Metadata } from 'next'
import { getModuleLayoutPuckRscConfig } from '@/lib/puck/config.rsc'
import { resolveThemeLayout } from '@/lib/layout/resolveThemeLayout'
import { getSiteUrlOrNull } from '@/lib/config/env'
import { getProductBySlugCached } from '@/modules/shop/lib/db/products'
import { getProductMedia } from '@/modules/shop/lib/db'
import { resolveProductSocialImage } from '@/modules/shop/lib/product-social-image'
import { rememberProductPageSearchParams, type ProductPageSearchParams } from '@/modules/shop/lib/product-page-params'
import { productUrl } from '@/modules/shop/lib/product-url'
import { resolveProductCanonicalQuery } from '@/modules/shop/lib/product-canonical'
import { publishedVariationLabels, resolveSelectedVariation } from '@/modules/shop/lib/product-selected-variation'
import { variationDescription, variationTitle } from '@/modules/shop/lib/variation-seo'
import { makeGrossAdjuster, resolveTaxDisplay } from '@/modules/shop/lib/tax-display'
import { formatMoney } from '@/modules/shop/lib/money'
import { resolveShopCommerceMode } from '@/modules/shop/lib/commerce-mode'
import { stripHtmlToPlainText } from '@/modules/shop/lib/strip-html'
import { getProductUrlStyle } from '@/modules/shop/lib/product-url-server'
import { shopClaimsRootSlug } from '@/modules/shop/lib/root-slug'
import { getShopGate } from '@/modules/shop/lib/access'
import {
  ShopClosedNotice,
  ShopDraftPreviewBanner,
  ShopStaffPreviewBanner,
  ShopStockHiddenBanner,
} from '@/modules/shop/components/public/ShopClosedNotice'
import { resolveProductForProductPage } from '@/modules/shop/lib/product-page-gate'
import { supplierPreviewAvailable } from '@/modules/shop/lib/supplier-preview'
import { SupplierPreviewPasswordForm } from '@/modules/shop/components/public/SupplierPreviewPasswordForm'
import { getProductPageStockGate } from '@/modules/shop/lib/stock-visibility'
import { injectProductContext } from '@/modules/shop/lib/inject-product-context'
import { getShopConfigCached } from '@/modules/shop/lib/config'
import type { PuckData, ShpProduct } from '@/modules/shop/lib/types'
import { CactusRender } from '@/lib/puck/CactusRender'

type Props = {
  params: Promise<{ slug: string }>
  searchParams?: Promise<ProductPageSearchParams>
}

// generateMetadata and the render below both need the same row. Behind React
// cache() that is one query per request instead of two. Wrapped here rather
// than in the db layer: other callers there read back rows they have just
// written, and a request-scoped memo would hand them the pre-write row.
const getProduct = getProductBySlugCached

// The social preview block (og:image and friends) for a product page. The
// image is whatever the page itself leads with: a companion module's answer
// for this request's configuration first (a variation deep link, or option
// choices a shared URL carries - see lib/product-social-image.ts), else the
// product's own first photograph. Relative media URLs are made absolute where
// the site knows its own address - scrapers do not resolve relative paths.
async function socialMetadata(product: ShpProduct, title: string, description: string | undefined, requestSlug: string, searchParams: ProductPageSearchParams): Promise<Metadata> {
  let image = await resolveProductSocialImage(product)
  if (!image) {
    const media = await getProductMedia(product.id)
    image = media.find((m) => m.type !== 'VIDEO_URL')?.url ?? null
  }
  const siteUrl = getSiteUrlOrNull()
  if (image && image.startsWith('/') && siteUrl) image = `${siteUrl}${image}`
  // og:url keeps the query string: the whole point of a shared configured link
  // is that the configuration travels with it.
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(searchParams)) {
    if (typeof value === 'string') query.append(key, value)
    else if (Array.isArray(value)) for (const v of value) query.append(key, v)
  }
  const qs = query.toString()
  const pageUrl = siteUrl ? `${productUrl(siteUrl, requestSlug, await getProductUrlStyle())}${qs ? `?${qs}` : ''}` : undefined
  return {
    openGraph: {
      title,
      description,
      type: 'website',
      ...(pageUrl ? { url: pageUrl } : {}),
      ...(image ? { images: [{ url: image, alt: product.name }] } : {}),
    },
    twitter: { card: 'summary_large_image' },
  }
}

// The address this page asks search engines to treat as the real one.
//
// Normally the bare product URL: option choices carried in the query string
// describe the same page, so folding them onto one address is right, and on the
// ROOT style this same tag (emitted by both routes) is what folds the
// still-serving /shop/products/ address into the root one without a redirect.
//
// The exception is a configuration a companion module has published for indexing
// in its own right - a specific, buyable variation with its own picture and its
// own price, listed at its own address in the sitemap. That module answers
// shop.product-canonical-query with the address it published, and the page then
// agrees with the sitemap instead of contradicting it. Nothing to ask on a URL
// with no query string, which is most of them.
async function canonicalUrl(product: ShpProduct, siteUrl: string, searchParams: ProductPageSearchParams): Promise<string> {
  const base = productUrl(siteUrl, product.slug, await getProductUrlStyle())
  if (Object.keys(searchParams).length === 0) return base
  const query = await resolveProductCanonicalQuery(product)
  return query ? `${base}?${query}` : base
}

// The title and description of a published variation of `product`, or null
// where this request names none (lib/product-selected-variation.ts). The price
// is the one a shopper pays, on the side of tax the structured data publishes.
async function variationWords(product: ShpProduct): Promise<{ title: string; description: string } | null> {
  const selected = await resolveSelectedVariation(product)
  const labels = publishedVariationLabels(selected)
  if (!selected || !labels) return null
  const [config, taxDisplay, commerce] = await Promise.all([getShopConfigCached(), resolveTaxDisplay(), resolveShopCommerceMode()])
  const grossAdjust = makeGrossAdjuster(taxDisplay, product.taxClassId)
  const price = commerce.hidePrices ? null : formatMoney(grossAdjust ? grossAdjust(selected.price) : selected.price, config.currencySymbol)
  return {
    title: variationTitle(product.metaTitle || product.name, labels),
    description: variationDescription({
      labels,
      price,
      sku: selected.sku ?? null,
      listingText: stripHtmlToPlainText(product.metaDescription || product.shortDescription || product.description || ''),
    }),
  }
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug } = await params
  // A closed shop must not publish its product names either, so the title is
  // withheld from anyone the page itself would turn away.
  if ((await getShopGate()).blocked) return {}
  // Park the query string for companion modules before anything resolves: the
  // social image below depends on the selection a shared link carries.
  const sp = (await searchParams) ?? {}
  rememberProductPageSearchParams(sp)
  const found = await getProduct(slug)
  const resolved = await resolveProductForProductPage(slug, found)
  // Mirrors the page's visibility gate below. Next currently discards this
  // metadata once the page calls notFound(), but only while no
  // global-not-found convention exists - adding one flips metadata resolution
  // back to the page and would publish a hidden product's name.
  if (!resolved) {
    // The password form a preview-protected draft shows: no name, never indexed.
    if (found && (await supplierPreviewAvailable(found))) return { title: 'Preview', robots: { index: false, follow: false } }
    return {}
  }
  const { product: visible, draftPreview } = resolved
  if ((await getProductPageStockGate(visible.id)).notFound) return {}
  const isDirectListing = found && found.id === visible.id && found.status === 'ACTIVE' && !found.catalogueHidden
  const listingTitle =
    isDirectListing || draftPreview ? visible.metaTitle || visible.name : found?.name || visible.metaTitle || visible.name
  const listingDescription = visible.metaDescription || visible.shortDescription || undefined
  // A published variation of this listing (its own address in the sitemap, its
  // own canonical) describes itself by its choices, so it is not read as a copy
  // of the listing. Only on the listing's own address: a partial selection, the
  // bare listing and a variation's own child slug all keep the listing's words.
  const variation = isDirectListing ? await variationWords(visible) : null
  const title = variation?.title ?? listingTitle
  const description = variation?.description ?? listingDescription
  const siteUrl = getSiteUrlOrNull()
  const draftRobots = draftPreview ? { robots: { index: false, follow: false } as const } : {}
  if (isDirectListing || draftPreview) {
    return {
      title,
      description,
      ...draftRobots,
      ...(siteUrl ? { alternates: { canonical: await canonicalUrl(visible, siteUrl, sp) } } : {}),
      ...(await socialMetadata(visible, title, description, slug, sp)),
    }
  }
  return {
    title,
    description,
    ...draftRobots,
    ...(siteUrl ? { alternates: { canonical: productUrl(siteUrl, visible.slug, await getProductUrlStyle()) } } : {}),
    ...(await socialMetadata(visible, title, description, slug, sp)),
  }
}

// The page itself, address-agnostic: it renders by slug and emits a
// style-aware canonical, so it serves both /shop/products/<slug> and the bare
// /<slug> the ROOT style claims. Exported by name for the root route, which
// must NOT inherit the redirect the default export below adds - re-exporting
// that one would send the root address to itself, forever.
export async function ShopProductPageView({ params, searchParams }: Props) {
  const { slug } = await params
  const sp = (await searchParams) ?? {}
  // Same parking as generateMetadata: the layout's blocks (and companion
  // modules behind them) read the shared link's selection while they render.
  rememberProductPageSearchParams(sp)
  await redirectIfStaleProductSlug(slug, sp)
  const gate = await getShopGate()
  if (gate.blocked) return <ShopClosedNotice message={gate.message} />

  const found = await getProduct(slug)
  const resolved = await resolveProductForProductPage(slug, found)
  if (!resolved) {
    // A draft the owner has put a preview password on asks for it instead of
    // 404ing. The form names nothing about the product (lib/supplier-preview.ts).
    if (found && (await supplierPreviewAvailable(found))) return <SupplierPreviewPasswordForm slug={found.slug} />
    notFound()
  }
  const { product, draftPreview, supplierPreview } = resolved

  // A shop set to hide sold-out products everywhere turns this page away too.
  // Checked on the product that will actually render, so a variant deep link is
  // judged by the listing it opens rather than by the child row behind it.
  const stock = await getProductPageStockGate(product.id)
  if (stock.notFound) notFound()

  // From here `product` is the visible, active product to render: the one the URL
  // names, or the parent a deep link resolved to. Its own slug drives the layout
  // choice and the context shop injects into its blocks, so the parent's page
  // renders while the address bar keeps the variant's tidy link.
  const layout = await resolveThemeLayout('shopProduct', { moduleName: 'shop', slug: product.slug })
  if (!layout?.builderData) notFound()

  const inStock = !product.trackInventory || (product.stockCount ?? 0) > 0 || product.outOfStockBehaviour === 'BACKORDER' || product.isPreOrder
  // The buy area offers its own back-in-stock alert unless the owner has
  // switched that off (Shop settings > Sold-out products), in which case the
  // standalone form is the only one and keeps doing its job.
  const { soldOutSignupInBuyArea } = await getShopConfigCached()
  const data = injectProductContext(layout.builderData as PuckData, product.slug, product.id, inStock, { backInStockFormHidden: soldOutSignupInBuyArea })

  // No top padding: the layout's first block owns the space above itself. Every
  // block already carries its own top padding control (the Tabs strip has
  // "Padding above tabs"), so a fixed 2rem here was counted twice - the gap over
  // the first block came out at 2rem PLUS whatever the block was set to, which
  // is why it never matched the gap underneath. It also stopped a sticky Tabs
  // strip resting where it pins: the strip sat 2rem lower than its own sticky
  // offset and jumped up to meet it on the first scroll. The editor canvas has
  // no wrapper padding either (shopProduct declares no `editorPreview`), so
  // dropping it lines the frontend up with what the author sees while editing.
  // Sides and bottom stay: the gutter and the page's closing space are the
  // wrapper's to give.
  return (
    <div style={{ maxWidth: 1200, margin: '0 auto', padding: '0 1.5rem 2rem' }}>
      {gate.staffPreview && <ShopStaffPreviewBanner />}
      {draftPreview && (
        <ShopDraftPreviewBanner sparePart={product.partsOnly && product.status === 'ACTIVE'} supplier={supplierPreview === true} />
      )}
      {stock.staffPreview && <ShopStockHiddenBanner />}
      <CactusRender config={getModuleLayoutPuckRscConfig('shopProduct') as any} data={data as Data} />
    </div>
  )
}

// What /shop/products/<slug> serves. On the ROOT style it serves nothing: the
// product lives at the bare /<slug> and this address is simply not one of the
// shop's any more, so it 404s like any other address that names no page. No
// redirect - a shop that has moved its products to the root has one address per
// product, not one address and a forwarding note.
//
// Gated on shopClaimsRootSlug - the very predicate core asks before serving the
// bare slug - so this closes only where the root address genuinely answers.
// It matches catalogue-hidden rows too, so a variation's own deep link is
// closed here exactly as its parent is. On the default SHOP style nothing
// changes: the claim is false and this address is the product's own.
export default async function ShopProductPage({ params, searchParams }: Props) {
  const { slug } = await params
  const sp = (await searchParams) ?? {}
  await redirectIfStaleProductSlug(slug, sp)
  if (await shopClaimsRootSlug(slug)) notFound()
  return <ShopProductPageView params={params} searchParams={searchParams} />
}
