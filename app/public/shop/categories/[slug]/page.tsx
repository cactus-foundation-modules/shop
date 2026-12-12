import type { Metadata } from 'next'
import { notFound, permanentRedirect } from 'next/navigation'
import Link from 'next/link'
import { getCategoryBySlug, getCategoryAncestorPath, listCategories, resolveCategoryProductFilter, listTags } from '@/modules/shop/lib/db/catalogue'
import { listProducts, getProductMediaForProducts, getProductTagIdsForProducts, HARD_MAX_PER_PAGE } from '@/modules/shop/lib/db/products'
import { ShopGridPager } from '@/modules/shop/components/public/ShopGridPager'

// What the un-designed category page shows at once. 60 is what it used to cap
// the whole list at, so a category that used to fit still looks untouched - it
// simply gains pages when it would previously have lost products.
const CATEGORY_PAGE_SIZE = 60
// Tiles and products across a row of this page's grids on a wide screen, and so
// how many make up an opening row - the ones that load their picture straight
// away. One number for both, because the eager count used to be a separate 4
// against a 3-column grid, which marked the first card of the SECOND row urgent.
const GRID_COLUMNS = 3
import { getShopConfigCached } from '@/modules/shop/lib/config'
import { resolveCategorySlugRedirect } from '@/modules/shop/lib/db/category-slug-redirects'
import { categorySearchParams, resolveCategoryCanonical } from '@/modules/shop/lib/category-canonical'
import { pageFromParams, pageTitleSuffix } from '@/modules/shop/lib/page-href'
import { getShopBreakpoints } from '@/modules/shop/lib/breakpoints'
import { getShopGate } from '@/modules/shop/lib/access'
import { ShopClosedNotice, ShopStaffPreviewBanner } from '@/modules/shop/components/public/ShopClosedNotice'
import { resolveThemeLayout } from '@/lib/layout/resolveThemeLayout'
import { getModuleLayoutPuckRscConfig } from '@/lib/puck/config.rsc'
import { injectCategoryContext } from '@/modules/shop/lib/inject-category-context'
import { resolveCardFromPrices } from '@/modules/shop/lib/card-price'
import { resolveTaxDisplay } from '@/modules/shop/lib/tax-display'
import { resolveShopCardExtras } from '@/modules/shop/lib/card-media'
import { resolveCardTemplate, buildCardContext, buildTagMaps, renderCards, MinimalCard, type CardItem } from '@/modules/shop/lib/card-template'
import { shopCardCss } from '@/modules/shop/components/puck/parts/card-parts'
import { ShopCategoryCards } from '@/modules/shop/components/public/ShopCategoryCards'
import { ShopCategoryDescriptionBody } from '@/modules/shop/components/public/ShopCategoryDescriptionBody'
import type { PuckData } from '@/modules/shop/lib/types'
import { resolveShopCommerceMode } from '@/modules/shop/lib/commerce-mode'
import { getSiteUrlOrNull } from '@/lib/config/env'
import { absoluteSocialImageUrl, resolveCategorySocialImage } from '@/modules/shop/lib/catalogue-social-image'
import { SharedStyle } from '@/components/SharedStyle'
import { CactusRender } from '@/lib/puck/CactusRender'

export async function generateMetadata({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }): Promise<Metadata> {
  const { slug } = await params
  const sp = await searchParams
  const page = pageFromParams(sp)
  if ((await getShopGate()).blocked) return {}
  const category = await getCategoryBySlug(slug)
  if (!category) return {}
  // Normally the bare category (core fills that in from the path). A module
  // that has published this exact filtered view as a page of its own names
  // that page instead - see lib/category-canonical.ts.
  const published = await resolveCategoryCanonical(category.slug, categorySearchParams(sp))
  // The short blurb before the long one: a meta description is a one-liner, and
  // the long description may now be a builder document with no plain text at all.
  const title = (category.metaTitle || category.name) + pageTitleSuffix(page)
  const description = category.metaDescription || category.shortDescription || category.description || undefined
  // A category page is a landing page like any other, so it publishes a social
  // image the same way a product page does - see lib/catalogue-social-image.ts
  // for what it settles on when nobody has chosen one.
  const siteUrl = getSiteUrlOrNull()
  const image = absoluteSocialImageUrl(await resolveCategorySocialImage(category), siteUrl)
  const canonical = siteUrl && published ? `${siteUrl}${published.canonicalPath}` : null
  return {
    title,
    description,
    ...(canonical ? { alternates: { canonical } } : {}),
    openGraph: {
      title,
      description,
      type: 'website',
      ...(siteUrl ? { url: canonical ?? `${siteUrl}/shop/categories/${category.slug}` } : {}),
      ...(image ? { images: [{ url: image, alt: category.name }] } : {}),
    },
    ...(image ? { twitter: { card: 'summary_large_image' as const } } : {}),
  }
}

export default async function ShopCategoryPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Which page of the shelf was asked for. A grid block cannot read the
  // address it is served at, so the route reads it and writes it into the
  // block's props - the same journey categorySlug already makes.
  const page = pageFromParams(await searchParams)
  const { slug } = await params
  const gate = await getShopGate()
  if (gate.blocked) return <ShopClosedNotice message={gate.message} />

  const category = await getCategoryBySlug(slug)
  if (!category) {
    // A category that was renamed, merged or deleted may have left a forwarding
    // address. Only consulted once the slug is known to be nobody's, so a live
    // category never pays for the lookup. The query string rides along, so a
    // filtered or paged link lands on the same cut of the new shelf.
    const forward = await resolveCategorySlugRedirect(slug)
    if (forward) {
      const query = new URLSearchParams()
      for (const [key, value] of Object.entries(await searchParams)) {
        if (typeof value === 'string') query.append(key, value)
        else if (Array.isArray(value)) for (const v of value) query.append(key, v)
      }
      const qs = query.toString()
      const path = forward.kind === 'path' ? forward.path : `/shop/categories/${forward.slug}`
      permanentRedirect(`${path}${qs ? `${path.includes('?') ? '&' : '?'}${qs}` : ''}`)
    }
    notFound()
  }

  // The owner can ask for a filtered view that a module publishes as its own
  // page to send the shopper there rather than only naming it as canonical.
  const published = await resolveCategoryCanonical(category.slug, categorySearchParams(await searchParams))
  if (published?.redirectTo) permanentRedirect(published.redirectTo)

  const layout = await resolveThemeLayout('shopCategory', { moduleName: 'shop', slug: category.slug })
  if (layout?.builderData) {
    const data = injectCategoryContext(layout.builderData as PuckData, { categorySlug: category.slug, page })
    return (
      <>
        {gate.staffPreview && <ShopStaffPreviewBanner />}
        <CactusRender config={getModuleLayoutPuckRscConfig('shopCategory') as any} data={data as any} />
      </>
    )
  }

  const config = await getShopConfigCached()
  const [{ products }, ancestors, allCategories, bp, tags, template] = await Promise.all([
    listProducts({
      status: 'ACTIVE',
      // The whole category, not the first 60 of it. This page had no pager, so
      // the old cap was a silent truncation: a rolled-up parent category with
      // 217 products showed 60 and offered no route to the rest. Paged below.
      perPage: HARD_MAX_PER_PAGE,
      maxPerPage: HARD_MAX_PER_PAGE,
      excludeHidden: true,
      storefront: true,
      categoryListing: true,
      ...(await resolveCategoryProductFilter(slug, config.categoryProductDisplayMode)),
    }),
    getCategoryAncestorPath(category.id),
    listCategories(),
    getShopBreakpoints(),
    listTags(),
    resolveCardTemplate(),
  ])
  // Ancestors include the category itself; the trail before it is the crumbs.
  const crumbs = ancestors.filter((a) => a.id !== category.id)
  const children = allCategories.filter((c) => c.parentId === category.id)
  const { tagById, tagsById } = buildTagMaps(tags)

  // Same card path as the Product Grid block, so this fallback page (shown when no
  // custom category layout is published) stamps the one shared Product Card
  // template - image carousel, 3D badge, hover and all - rather than a separate
  // hand-rolled tile. Editing that single layout restyles every card surface.
  const productIds = products.map((p) => p.id)
  const [mediaByProduct, tagIdsByProduct, fromPrices, cardExtras, taxDisplay] = await Promise.all([
    getProductMediaForProducts(productIds),
    getProductTagIdsForProducts(productIds),
    resolveCardFromPrices(productIds),
    resolveShopCardExtras(productIds),
    resolveTaxDisplay(),
  ])
  // What the shop prints prices as (net or gross) is a per-shop answer, not a
  // per-card one, so it is resolved once here and handed to every card.
  // Whether prices may be shown at all is a per-shop answer too - a quote-only
  // shop withholds every figure on every card, not some of them. Cached, so this
  // costs nothing per surface. See lib/commerce-mode.ts.
  const pricing = { ...config, taxDisplay, commerce: await resolveShopCommerceMode() }
  const items: CardItem[] = products.map((p) => ({
    product: p,
    ctx: buildCardContext(p, mediaByProduct.get(p.id) ?? [], tagById, tagIdsByProduct.get(p.id) ?? [], config.currencySymbol, pricing, fromPrices.get(p.id) ?? null, cardExtras.get(p.id), tagsById),
  }))
  // One opening row loads eagerly and everything else lazily - and the opening
  // row is whichever grid the page leads with. A category with sub-categories
  // prints their tiles first (a row of tall pictures, a description after them),
  // which puts the products under the fold; one without leads with the products.
  // The tiles print on every page of the list, so they lead on every one; the
  // products' row only counts on page one, as it always has.
  const tilesLead = children.length > 0
  const cards = template ? await renderCards(template, items, page === 1 && !tilesLead ? GRID_COLUMNS : 0) : items.map((i) => <MinimalCard key={i.product.id} {...i} />)

  return (
    <div style={{ maxWidth: 1200, margin: '0 auto', padding: '2rem 1.5rem' }}>
      {gate.staffPreview && <ShopStaffPreviewBanner />}
      <nav aria-label="Breadcrumb" style={{ fontSize: '0.8125rem', color: 'var(--color-text-muted)', marginBottom: '0.75rem' }}>
        <Link href="/shop" style={{ color: 'inherit', textDecoration: 'none' }}>Shop</Link>
        {crumbs.map((a) => (
          <span key={a.id}>
            <span style={{ margin: '0 0.4rem' }}>/</span>
            <Link href={`/shop/categories/${a.slug}`} style={{ color: 'inherit', textDecoration: 'none' }}>{a.name}</Link>
          </span>
        ))}
        <span style={{ margin: '0 0.4rem' }}>/</span>
        <span style={{ color: 'var(--color-text)' }}>{category.name}</span>
      </nav>

      <h1 style={{ fontSize: '1.75rem' }}>{category.name}</h1>
      {/* Only the short blurb sits with the heading. The long description -
          designed or plain - gets its own block below the sub-categories, so
          whichever form it takes it never gets printed twice. */}
      {category.shortDescription && (
        // Where the description block's "Read more" goes to live - see
        // ShopCategoryDescriptionFold.
        <p data-shop-blurb="" style={{ color: 'var(--color-text-muted)' }}>{category.shortDescription}</p>
      )}

      {/* Sub-categories first, as cards. A parent category rolling every
          descendant's products up into one list buries the structure the shop
          owner built; leading with the sub-categories puts it back. */}
      {children.length > 0 && (
        <div style={{ marginTop: '1.5rem' }}>
          <ShopCategoryCards categories={children} columns={GRID_COLUMNS} breakpoints={bp} eagerCount={GRID_COLUMNS} />
        </div>
      )}

      <ShopCategoryDescriptionBody
        category={category}
        style={{ marginTop: '1.5rem' }}
      />

      <SharedStyle id="shop-cards" css={shopCardCss(bp)} />
      <ShopGridPager
        cards={cards}
        perPage={CATEGORY_PAGE_SIZE}
        mode="pages"
        gridClassName="shop-grid"
        gridStyle={{ ['--shop-cols' as string]: String(GRID_COLUMNS), marginTop: '1.5rem' } as React.CSSProperties}
        countTemplate="Showing {shown} of {total}"
      />
      {products.length === 0 && (
        <p style={{ color: 'var(--color-text-muted)', marginTop: '1.5rem' }}>
          {children.length > 0 ? 'Pick a sub-category above to see its products.' : 'No products in this category yet.'}
        </p>
      )}
    </div>
  )
}
