import { prisma } from '@/lib/db/prisma'
import { Prisma } from '@prisma/client'
import type { MediaReferenceChange } from '@/lib/media/reference-rewriters'

// Provider for the core.media-reference-rewriters extension point.
//
// The shop keeps a product image's public url in shp_product_media.url (the
// digital-product download url in shp_digital_files.url, a category's own
// picture in shp_categories.image_url), each column holding the media item's url
// verbatim - the editor saves the picker's Media.url unchanged. When core moves a
// blob (optimise to WebP, resize, rename, replace), the item's url changes but
// these columns still name the old, now-deleted blob, so product images,
// downloads and category cards 404. Repoint them onto the new url.
//
// Equality, not substring: the column IS the whole url, so `= oldUrl` cannot
// touch an unrelated row, and the same image used on two products is repointed on
// both. Only the url pair matters - the url changes whenever the blob moves, so
// there is nothing left for the key/id pair to catch in a url-only column.
// How long one move may spend making small copies. This runs inside core's
// optimise/resize/rename, once per item moved, so a bulk optimise pays it per
// picture; anything not reached is left null for the nightly top-up.
const THUMB_BUDGET_MS = 5_000

/**
 * Give the products that use a just-moved picture the small copies a save could
 * not give them.
 *
 * A product save resolves thumbnails against the urls as they stand at that
 * moment, and a fresh upload can still be sitting under its exact-form name
 * (`orbit-2.jpeg`) when the owner presses Save, because the optimiser re-keys it
 * a few seconds later. If the folder already holds `orbit-2.webp`, both pictures
 * answer to the one copy name `orbit-2-thumb.webp`, so the resizer rightly
 * declines it for BOTH. The optimise then gives the new picture a nanoid key the
 * old one no longer clashes with - but nothing asked again, so both rows kept a
 * null thumbnail until the next save. Deskwell, 2026-11-30.
 *
 * So once the url has been repointed, every image row on those products that
 * still has no small copy is looked up again, and the missing ones made, within
 * a budget. Never throws: core aborts the whole move if a rewriter does, and a
 * thumbnail is not worth undoing an optimise over.
 */
async function fillMissingThumbsAfterMove(newUrl: string): Promise<void> {
  try {
    const rows = await prisma.$queryRaw<{ url: string }[]>`
      SELECT DISTINCT m."url" FROM "shp_product_media" m
      WHERE m."type" = 'IMAGE' AND m."thumb_url" IS NULL
        AND m."product_id" IN (SELECT "product_id" FROM "shp_product_media" WHERE "url" = ${newUrl})
    `
    if (rows.length === 0) return
    // Dynamic: the generator pulls in the image library, which has no business in
    // every function that can reach this rewriter.
    const { ensureThumbUrls } = await import('@/modules/shop/lib/thumb-renditions')
    const thumbs = await ensureThumbUrls(rows.map((r) => r.url), { budgetMs: THUMB_BUDGET_MS })
    for (const [url, thumb] of thumbs) {
      await prisma.$executeRaw`
        UPDATE "shp_product_media" SET "thumb_url" = ${thumb}
        WHERE "url" = ${url} AND "type" = 'IMAGE' AND "thumb_url" IS NULL
      `
    }
  } catch (err) {
    console.warn(`[shop] could not fill small copies after ${newUrl} moved:`, err)
  }
}

export async function shopMediaReferenceRewriter(change: MediaReferenceChange): Promise<void> {
  const { oldUrl, newUrl } = change
  if (!oldUrl || oldUrl === newUrl) return

  await prisma.$executeRaw`
    UPDATE "shp_product_media" SET "url" = ${newUrl} WHERE "url" = ${oldUrl}
  `
  // The small copy is a library item in its own right and moves for the same
  // reasons the original does - it can be optimised, renamed or refiled on its
  // own. Miss this and a card's picture 404s while the product page's is fine,
  // which is a confusing way to find out.
  await prisma.$executeRaw`
    UPDATE "shp_product_media" SET "thumb_url" = ${newUrl} WHERE "thumb_url" = ${oldUrl}
  `
  await fillMissingThumbsAfterMove(newUrl)
  await prisma.$executeRaw`
    UPDATE "shp_digital_files" SET "url" = ${newUrl} WHERE "url" = ${oldUrl}
  `
  await prisma.$executeRaw`
    UPDATE "shp_categories" SET "image_url" = ${newUrl} WHERE "image_url" = ${oldUrl}
  `

  // An order's own pictures: the courier's proof of delivery on the shipment, and
  // the photographs a customer sends with a return or a damage report. Both are
  // real library items in Orders / <order number>, so both get optimised along
  // with everything else - and before these were here, optimising a proof of
  // delivery turned the .jpeg into a .webp and left the shipment naming the file
  // that had just been deleted. Order DW000172's signature went missing exactly
  // that way. The shipment keeps the storage key beside the url, and the key
  // moves with it, so both are repointed.
  await prisma.$executeRaw`
    UPDATE "shp_shipments" SET "signature_url" = ${newUrl}, "updated_at" = CURRENT_TIMESTAMP
    WHERE "signature_url" = ${oldUrl}
  `
  if (change.oldKey && change.oldKey !== change.newKey) {
    await prisma.$executeRaw`
      UPDATE "shp_shipments" SET "signature_key" = ${change.newKey}, "updated_at" = CURRENT_TIMESTAMP
      WHERE "signature_key" = ${change.oldKey}
    `
  }
  // The courier's photograph of the same delivery, kept beside the signature
  // and moved for the same reasons.
  await prisma.$executeRaw`
    UPDATE "shp_shipments" SET "delivery_photo_url" = ${newUrl}, "updated_at" = CURRENT_TIMESTAMP
    WHERE "delivery_photo_url" = ${oldUrl}
  `
  if (change.oldKey && change.oldKey !== change.newKey) {
    await prisma.$executeRaw`
      UPDATE "shp_shipments" SET "delivery_photo_key" = ${change.newKey}, "updated_at" = CURRENT_TIMESTAMP
      WHERE "delivery_photo_key" = ${change.oldKey}
    `
  }
  await prisma.$executeRaw`
    UPDATE "shp_order_request_photos" SET "url" = ${newUrl} WHERE "url" = ${oldUrl}
  `

  // A designed description is a Puck document held here, and the feature videos
  // and photographs inside it are addressed by url. Core rewrites the builder
  // JSON it owns - pages and layouts - and cannot see these columns, so a
  // re-filed product used to keep its gallery and lose its description videos.
  // Prefiltered by a literal substring search so only the rows that mention the
  // old url are read back; the swap is done on the serialised JSON, where a url
  // is an opaque string that no escaping applies to.
  //
  // All three tables that hold one of these documents, not just products:
  // categories and collections are written in the same builder and break the
  // same way.
  for (const table of ['shp_products', 'shp_categories', 'shp_collections'] as const) {
    const described = await prisma.$queryRaw<{ id: string; descriptionPuck: string }[]>`
      SELECT "id", "description_puck"::text AS "descriptionPuck"
      FROM ${Prisma.raw(`"${table}"`)}
      WHERE position(${oldUrl} in "description_puck"::text) > 0
    `
    for (const row of described) {
      const rewritten = row.descriptionPuck.split(oldUrl).join(newUrl)
      if (rewritten === row.descriptionPuck) continue
      await prisma.$executeRaw`
        UPDATE ${Prisma.raw(`"${table}"`)} SET "description_puck" = ${rewritten}::jsonb WHERE "id" = ${row.id}
      `
    }
  }
}
