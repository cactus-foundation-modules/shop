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

/** Send every listed old slug to the same place (delete and merge flows). */
export async function recordCategorySlugRedirectTarget(
  fromSlugs: readonly string[],
  target: { categorySlug: string } | { path: string },
): Promise<void> {
  const unique = [...new Set(fromSlugs.map((s) => s.trim()).filter(Boolean))]
  if (unique.length === 0) return

  if ('path' in target) {
    const path = target.path.trim()
    if (!path.startsWith('/')) return
    for (const slug of unique) {
      await prisma.$executeRaw`
        INSERT INTO "shp_category_slug_redirects" ("slug", "target_slug", "target_path")
        VALUES (${slug}, NULL, ${path})
        ON CONFLICT ("slug") DO UPDATE
        SET "target_slug" = NULL, "target_path" = EXCLUDED."target_path"
      `
    }
    return
  }

  const toSlug = target.categorySlug.trim()
  if (!toSlug) return
  for (const from of unique) await recordCategorySlugRedirect(from, toSlug)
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
