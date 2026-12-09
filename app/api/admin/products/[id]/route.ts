import { NextRequest, NextResponse, after } from 'next/server'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { requireShopUser } from '@/modules/shop/lib/access'
import {
  getProductById, updateProduct, deleteProduct, getProductMedia, getProductCategoryIds, getProductTagIds, getProductCollectionIds,
  setProductMedia, setProductCategories, setProductTags, setProductCollections,
  getManualRelatedProducts, getManualUpsellProducts, getAutoExcludedIds,
} from '@/modules/shop/lib/db'
import { slugify, ensureUniqueProductSlug } from '@/modules/shop/lib/slug'
import { maybeTriggerBackInStock } from '@/modules/shop/lib/back-in-stock-trigger'
import { finishProductMediaMove, reorganiseProductMedia } from '@/modules/shop/lib/media/product-media'
import { FaqSetBodySchema } from '@/modules/shop/lib/faq'
import {
  collectProductRedirectSlugs,
  parseDeleteRedirectTarget,
  recordProductSlugRedirectTarget,
} from '@/modules/shop/lib/db/slug-redirects'
import { getProductBySlug } from '@/modules/shop/lib/db/products'
import { kitsUsingProducts } from '@/modules/shop/lib/db/product-components'
import { PRODUCT_MAX_MEDIA, PRODUCT_MAX_TAXONOMY_IDS, formatLimit } from '@/modules/shop/lib/admin-input-limits'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireShopUser('shop.products', { allowAccess: true })
  if (gate.error) return gate.error

  const { id } = await params
  const product = await getProductById(id)
  if (!product) return NextResponse.json({ error: 'Product not found' }, { status: 404 })

  const [media, categoryIds, tagIds, collectionIds, relatedProducts, upsellProducts, excludedIds] = await Promise.all([
    getProductMedia(id), getProductCategoryIds(id), getProductTagIds(id), getProductCollectionIds(id),
    getManualRelatedProducts(id), getManualUpsellProducts(id), getAutoExcludedIds(id),
  ])
  const excludedProducts = (await Promise.all(excludedIds.map((eid) => getProductById(eid)))).filter((p): p is NonNullable<typeof p> => !!p)
  return NextResponse.json({
    product, media, categoryIds, tagIds, collectionIds,
    relatedProducts: relatedProducts.map((p) => ({ id: p.id, name: p.name })),
    upsellProducts: upsellProducts.map((p) => ({ id: p.id, name: p.name })),
    excludedProducts: excludedProducts.map((p) => ({ id: p.id, name: p.name })),
  })
}

const MediaItem = z.object({ type: z.enum(['IMAGE', 'VIDEO_FILE', 'VIDEO_URL']), url: z.string(), altText: z.string().nullable().optional(), isPrimary: z.boolean().optional() })

const Body = z.object({
  name: z.string().min(1).optional(),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).optional(),
  description: z.string().nullable().optional(),
  // Opt-in designed description: a Puck content-block document stored verbatim
  // as jsonb. Passed through unvalidated (the editor produces it, same trust as
  // Layout.builderData); null clears it back to the plain-text box.
  descriptionPuck: z.any().nullable().optional(),
  shortDescription: z.string().nullable().optional(),
  sku: z.string().nullable().optional(),
  saleSku: z.string().nullable().optional(),
  supplierSku: z.string().nullable().optional(),
  barcode: z.string().nullable().optional(),
  supplier: z.string().nullable().optional(),
  price: z.number().nonnegative().optional(),
  salePrice: z.number().nonnegative().nullable().optional(),
  retailPrice: z.number().nonnegative().nullable().optional(),
  tradePrice: z.number().nonnegative().nullable().optional(),
  costPrice: z.number().nonnegative().nullable().optional(),
  taxClassId: z.string().nullable().optional(),
  trackInventory: z.boolean().optional(),
  stockCount: z.number().int().nullable().optional(),
  lowStockThreshold: z.number().int().nullable().optional(),
  outOfStockBehaviour: z.enum(['BLOCK', 'BACKORDER']).optional(),
  weight: z.number().nonnegative().nullable().optional(),
  weightUnit: z.enum(['kg', 'lb']).nullable().optional(),
  dimensionL: z.number().nonnegative().nullable().optional(),
  dimensionW: z.number().nonnegative().nullable().optional(),
  dimensionH: z.number().nonnegative().nullable().optional(),
  dimensionUnit: z.enum(['cm', 'in']).nullable().optional(),
  digitalFileId: z.string().nullable().optional(),
  downloadLimit: z.number().int().nullable().optional(),
  downloadExpiry: z.number().int().nullable().optional(),
  metaTitle: z.string().nullable().optional(),
  metaDescription: z.string().nullable().optional(),
  ogImageId: z.string().nullable().optional(),
  // This product's own frequently asked questions, and whether the category's
  // and the shop-wide ones are shown with them. Blank rows are dropped and an
  // emptied set is stored as nothing at all - see lib/faq.ts and updateProduct.
  faqs: FaqSetBodySchema.nullable().optional(),
  isPreOrder: z.boolean().optional(),
  preOrderDispatchDate: z.coerce.date().nullable().optional(),
  preOrderNote: z.string().nullable().optional(),
  preOrderMaxQuantity: z.number().int().nullable().optional(),
  // The day it is due back while sold out, YYYY-MM-DD. Null clears it.
  restockExpectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  // The fewest the shop will sell in one go. Null clears it; 1 and below mean
  // the same thing as null and are normalised on the way in.
  minOrderQuantity: z.number().int().nullable().optional(),
  // An amount PER UNIT already inside this line's price, which comes back off
  // once the basket holds enough of its supplier's goods. Null clears it, and a
  // 0 is normalised to null on the way in - a recorded nothing and a blank
  // behave identically, so only one of them is worth storing.
  orderSizeDeduction: z.number().nonnegative().nullable().optional(),
  // Whether the shop takes this one back. Null - the usual state - is "nothing
  // said", which reads as returnable and lets a shop-variations child fall back
  // to its listing; only an explicit false refuses. See lib/returnable.ts.
  returnable: z.boolean().nullable().optional(),
  // Whether taking it back is a favour rather than a right. Null is "nothing
  // said" on the same terms, and it is only ever read where returns are allowed
  // at all - see lib/returnable.ts.
  returnsDiscretionary: z.boolean().nullable().optional(),
  nonReturnableNote: z.string().max(300).nullable().optional(),
  // "Keep this one off the featured shelves." Nothing to do with
  // catalogueHidden, which is shop-variations' own state and is not editable
  // from here at all.
  // A spare part rather than something to sell: stocked, costed and pickable on
  // a replacement, and off every storefront surface. Distinct from
  // catalogueHidden, which also hides the row from the owner.
  partsOnly: z.boolean().optional(),
  featuredHidden: z.boolean().optional(),
  regenerateSlug: z.boolean().optional(),
  // The four lists are each rewritten in full on a save - the media one making
  // each photograph's copies as it goes - so each has a ceiling well past
  // anything the editor builds (lib/admin-input-limits.ts).
  media: z.array(MediaItem)
    .max(PRODUCT_MAX_MEDIA, `A product can have at most ${PRODUCT_MAX_MEDIA} photographs and videos.`)
    .optional(),
  categoryIds: z.array(z.string())
    .max(PRODUCT_MAX_TAXONOMY_IDS, `A product can be in at most ${formatLimit(PRODUCT_MAX_TAXONOMY_IDS)} categories.`)
    .optional(),
  masterCategoryId: z.string().nullable().optional(),
  tagIds: z.array(z.string())
    .max(PRODUCT_MAX_TAXONOMY_IDS, `A product can carry at most ${formatLimit(PRODUCT_MAX_TAXONOMY_IDS)} tags.`)
    .optional(),
  collectionIds: z.array(z.string())
    .max(PRODUCT_MAX_TAXONOMY_IDS, `A product can be in at most ${formatLimit(PRODUCT_MAX_TAXONOMY_IDS)} collections.`)
    .optional(),
})

// How long after the request arrived the background copying stops starting new
// files - inside the function's 60-second ceiling, with room for the copy in flight.
const COPY_BUDGET_MS = 50_000

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const startedAt = Date.now()
  const gate = await requireShopUser('shop.products')
  if (gate.error) return gate.error

  const { id } = await params
  const before = await getProductById(id)
  if (!before) return NextResponse.json({ error: 'Product not found' }, { status: 404 })

  const parsed = Body.safeParse(await request.json())
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid product' }, { status: 400 })
  const { media, categoryIds, tagIds, collectionIds, regenerateSlug, masterCategoryId, ...fields } = parsed.data
  const masterProvided = 'masterCategoryId' in parsed.data

  // The master must be one of the product's categories - fold it in if the
  // editor sent a master that isn't in the category list.
  const finalCategoryIds = masterCategoryId && categoryIds && !categoryIds.includes(masterCategoryId)
    ? [...categoryIds, masterCategoryId]
    : categoryIds

  const slug = regenerateSlug && fields.name ? await ensureUniqueProductSlug(slugify(fields.name), id) : undefined
  try {
    await updateProduct(id, { ...fields, ...(slug ? { slug } : {}), ...(masterProvided ? { masterCategoryId: masterCategoryId ?? null } : {}) })
  } catch (err) {
    const isUniqueViolation = err instanceof Prisma.PrismaClientKnownRequestError
      && (err.code === 'P2002' || (err.code === 'P2010' && String(err.meta?.message ?? '').includes('unique constraint')))
    if (isUniqueViolation) {
      return NextResponse.json({ error: 'That SKU is already used by another product.' }, { status: 409 })
    }
    throw err
  }

  if (media) await setProductMedia(id, media)
  if (finalCategoryIds) await setProductCategories(id, finalCategoryIds)
  if (tagIds) await setProductTags(id, tagIds)
  if (collectionIds) await setProductCollections(id, collectionIds)

  // File the product's media into Shop / <master category> / <product>, keeping
  // each image's uploaded name. Runs after the media, category and name writes so
  // it sees the final state; no-op when nothing moved.
  //
  // The folder is named after the product, so a rename moves it as surely as a
  // new category does - and it is the whole folder that moves, the variations'
  // pictures, 3D models and downloads with it, not just the listing's own photos.
  // The folder rows move here, before answering, so the library and the next
  // upload see the new home at once. Copying the files onto their new storage
  // path is real work at the storage provider - hundreds of files for a big range
  // - so it carries on after the answer, until the budget runs out; every file
  // serves from its old address until its copy lands, and the next save of this
  // product (or the tidy-up on the categories screen) finishes whatever is left.
  const renamed = fields.name !== undefined && fields.name !== before.name
  if (media || finalCategoryIds || masterProvided || renamed) {
    await reorganiseProductMedia(id, { previous: { name: before.name, masterCategoryId: before.masterCategoryId } })
    after(async () => {
      try {
        await finishProductMediaMove(id, startedAt + COPY_BUDGET_MS)
      } catch (err) {
        console.warn(`[shop] could not finish moving the media files for product ${id}:`, err)
      }
    })
  }

  const saved = await getProductById(id)
  if (saved) {
    await maybeTriggerBackInStock(saved, { stockCount: before.stockCount, outOfStockBehaviour: before.outOfStockBehaviour })
  }

  return NextResponse.json({ product: saved })
}

const DeleteBody = z.object({
  /** Another product's slug, or a path on this site starting with /. */
  redirectTo: z.string().max(500).nullable().optional(),
})

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireShopUser('shop.products')
  if (gate.error) return gate.error
  const { id } = await params

  let redirectTo: string | null | undefined
  if (request.headers.get('content-type')?.includes('application/json')) {
    const parsed = DeleteBody.safeParse(await request.json().catch(() => ({})))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    }
    redirectTo = parsed.data.redirectTo
  }

  const redirectTarget = parseDeleteRedirectTarget(redirectTo ?? undefined)
  if (redirectTo?.trim() && !redirectTarget) {
    return NextResponse.json({ error: 'Redirect must be a path starting with / or another product\'s web address (letters, numbers and hyphens).' }, { status: 400 })
  }
  if (redirectTarget && 'productSlug' in redirectTarget) {
    const dest = await getProductBySlug(redirectTarget.productSlug)
    if (!dest) {
      return NextResponse.json({ error: 'No product found at that web address.' }, { status: 404 })
    }
    if (dest.id === id) {
      return NextResponse.json({ error: 'A product cannot redirect to itself.' }, { status: 400 })
    }
  }

  const slugsToForward = redirectTarget ? await collectProductRedirectSlugs(id) : []

  // A part of a kit cannot be deleted from under it: the kit would go on looking
  // available with nothing to build it from.
  const usedBy = (await kitsUsingProducts([id])).get(id)
  if (usedBy && usedBy.length > 0) {
    const names = usedBy.slice(0, 3).map((n) => `"${n}"`).join(', ')
    return NextResponse.json({ error: `This is a part of ${names}${usedBy.length > 3 ? ' and others' : ''}. Take it out of ${usedBy.length === 1 ? 'that' : 'those'} first.` }, { status: 409 })
  }

  try {
    if (redirectTarget && slugsToForward.length > 0) {
      await recordProductSlugRedirectTarget(
        slugsToForward,
        'path' in redirectTarget ? redirectTarget : { productSlug: redirectTarget.productSlug },
      )
    }
    await deleteProduct(id)
  } catch (err) {
    // A product still tied to another module's data (e.g. it backs live product
    // options) can refuse to delete. Say so plainly rather than 500-ing.
    const isFkViolation = err instanceof Prisma.PrismaClientKnownRequestError
      && (err.code === 'P2003' || (err.code === 'P2010' && String(err.meta?.message ?? '').includes('foreign key')))
    if (isFkViolation) {
      return NextResponse.json({ error: 'This product is still linked to other data and could not be deleted.' }, { status: 409 })
    }
    throw err
  }
  return NextResponse.json({ success: true })
}
