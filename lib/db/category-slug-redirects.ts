import { prisma } from '@/lib/db/prisma'

// Forwarding addresses for categories: the twin of slug-redirects.ts, which
// does the same for products. A category that is renamed, merged into another
// or deleted leaves its old slug here, and the public category page sends a
// visitor on rather than answering "not found".

export type CategoryRedirectTarget =
  | { kind: 'category'; slug: string }
  | { kind: 'path'; path: string }

/** Where an old category address should land, or null if it is not forwarded. */
export async function resolveCategorySlugRedirect(slug: string): Promise<CategoryRedirectTarget | null> {
  const rows = await prisma.$queryRaw<Array<{ target_slug: string | null; target_path: string | null }>>`
    SELECT "target_slug", "target_path" FROM "shp_category_slug_redirects" WHERE "slug" = ${slug} LIMIT 1
  `
  const row = rows[0]
  if (!row) return null
  if (row.target_path) return { kind: 'path', path: row.target_path }
  if (row.target_slug) return { kind: 'category', slug: row.target_slug }
  return null
}

/** One old address -> another category's current slug. Flattens chains (A→B then B→C leaves A→C). */
export async function recordCategorySlugRedirect(fromSlug: string, toSlug: string): Promise<void> {
  const from = fromSlug.trim()
  const to = toSlug.trim()
  if (!from || !to || from === to) return

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      UPDATE "shp_category_slug_redirects"
      SET "target_slug" = ${to}
      WHERE "target_slug" = ${from}
    `
    // A category renamed back to a slug it once left must not forward to itself.
    await tx.$executeRaw`DELETE FROM "shp_category_slug_redirects" WHERE "slug" = ${to}`
    await tx.$executeRaw`
      INSERT INTO "shp_category_slug_redirects" ("slug", "target_slug", "target_path")
      VALUES (${from}, ${to}, NULL)
      ON CONFLICT ("slug") DO UPDATE
      SET "target_slug" = EXCLUDED."target_slug", "target_path" = NULL
    `
  })
}

type CategoryTarget = { categorySlug: string } | { path: string }

// Both an interactive transaction's handle and the client itself satisfy this.
type Tx = Pick<typeof prisma, '$executeRaw'>

/** Every listed old slug -> one place, set-based, chains flattened. */
async function writeCategoryRedirectRows(tx: Tx, fromSlugs: readonly string[], target: CategoryTarget): Promise<void> {
  const unique = [...new Set(fromSlugs.map((s) => s.trim()).filter(Boolean))]
  if (unique.length === 0) return

  if ('path' in target) {
    const path = target.path.trim()
    if (!path.startsWith('/')) return
    await tx.$executeRaw`
      UPDATE "shp_category_slug_redirects"
      SET "target_slug" = NULL, "target_path" = ${path}
      WHERE "target_slug" = ANY(${unique}::text[])
    `
    await tx.$executeRaw`
      INSERT INTO "shp_category_slug_redirects" ("slug", "target_slug", "target_path")
      SELECT s, NULL, ${path} FROM unnest(${unique}::text[]) AS s
      ON CONFLICT ("slug") DO UPDATE
      SET "target_slug" = NULL, "target_path" = EXCLUDED."target_path"
    `
    return
  }

  const to = target.categorySlug.trim()
  if (!to) return
  const from = unique.filter((s) => s !== to)
  if (from.length === 0) return
  await tx.$executeRaw`
    UPDATE "shp_category_slug_redirects"
    SET "target_slug" = ${to}, "target_path" = NULL
    WHERE "target_slug" = ANY(${from}::text[])
  `
  await tx.$executeRaw`DELETE FROM "shp_category_slug_redirects" WHERE "slug" = ${to}`
  await tx.$executeRaw`
    INSERT INTO "shp_category_slug_redirects" ("slug", "target_slug", "target_path")
    SELECT s, ${to}, NULL FROM unnest(${from}::text[]) AS s
    ON CONFLICT ("slug") DO UPDATE
    SET "target_slug" = EXCLUDED."target_slug", "target_path" = NULL
  `
}

/** Send every listed old slug to the same place (delete and merge flows). */
export async function recordCategorySlugRedirectTarget(
  fromSlugs: readonly string[],
  target: CategoryTarget,
): Promise<void> {
  await prisma.$transaction(async (tx) => { await writeCategoryRedirectRows(tx, fromSlugs, target) })
}

/**
 * Delete a category and its sub-tree (parent_id ON DELETE CASCADE), forwarding
 * every old address to `target` when the owner named one. With no target the
 * delete trigger (shop migration 087) sends each to the deleted category's
 * parent page, or /shop for a top-level one.
 *
 * The rows go in first and both happen in one transaction: the explicit choice
 * is then already there when the trigger looks, and a delete that fails leaves
 * nothing behind.
 */
export async function deleteCategoryWithRedirect(categoryId: string, target: CategoryTarget | null): Promise<void> {
  const slugs = target ? await collectCategoryRedirectSlugs(categoryId) : []
  await prisma.$transaction(async (tx) => {
    if (target && slugs.length > 0) await writeCategoryRedirectRows(tx, slugs, target)
    await tx.$executeRaw`DELETE FROM "shp_categories" WHERE "id" = ${categoryId}`
  }, { timeout: 30_000 })
}

/** This category's slug and every sub-category's, since deleting one deletes the sub-tree. */
export async function collectCategoryRedirectSlugs(categoryId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ slug: string }>>`
    WITH RECURSIVE tree AS (
      SELECT "id", "slug" FROM "shp_categories" WHERE "id" = ${categoryId}
      UNION ALL
      SELECT c."id", c."slug" FROM "shp_categories" c JOIN tree t ON c."parent_id" = t."id"
    )
    SELECT "slug" FROM tree
  `
  return rows.map((r) => r.slug).filter(Boolean)
}

/** Parse the optional delete redirect: `/path` or another category's slug. */
export function parseCategoryRedirectTarget(raw: string | null | undefined): { categorySlug: string } | { path: string } | null {
  const t = raw?.trim()
  if (!t) return null
  if (t.startsWith('/')) return { path: t }
  const slug = t.replace(/^\/+|\/+$/g, '')
  if (!slug || !/^[a-z0-9-]+$/i.test(slug)) return null
  return { categorySlug: slug.toLowerCase() }
}
