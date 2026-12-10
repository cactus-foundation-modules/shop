import { prisma } from '@/lib/db/prisma'
import { Prisma } from '@prisma/client'
import { getProductById } from '@/modules/shop/lib/db/products'

export type SlugRedirectTarget =
  | { kind: 'product'; slug: string }
  | { kind: 'path'; path: string }

/** Whether a bare slug is held by a forwarding rule (for root-slug claims). */
export async function hasProductSlugRedirect(slug: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ slug: string }>>`
    SELECT "slug" FROM "shp_product_slug_redirects" WHERE "slug" = ${slug} LIMIT 1
  `
  return rows.length > 0
}

/** Where an old product address should land, or null if it is not forwarded. */
export async function resolveProductSlugRedirect(slug: string): Promise<SlugRedirectTarget | null> {
  const rows = await prisma.$queryRaw<Array<{ target_slug: string | null; target_path: string | null }>>`
    SELECT "target_slug", "target_path" FROM "shp_product_slug_redirects" WHERE "slug" = ${slug} LIMIT 1
  `
  const row = rows[0]
  if (!row) return null
  if (row.target_path) return { kind: 'path', path: row.target_path }
  if (row.target_slug) return { kind: 'product', slug: row.target_slug }
  return null
}

/** One old address -> another product's current slug. Flattens chains (A→B then B→C leaves A→C). */
export async function recordProductSlugRedirect(fromSlug: string, toSlug: string): Promise<void> {
  const from = fromSlug.trim()
  const to = toSlug.trim()
  if (!from || !to || from === to) return

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      UPDATE "shp_product_slug_redirects"
      SET "target_slug" = ${to}
      WHERE "target_slug" = ${from}
    `
    await tx.$executeRaw`
      INSERT INTO "shp_product_slug_redirects" ("slug", "target_slug", "target_path")
      VALUES (${from}, ${to}, NULL)
      ON CONFLICT ("slug") DO UPDATE
      SET "target_slug" = EXCLUDED."target_slug", "target_path" = NULL
    `
  })
}

export async function recordProductSlugRedirects(pairs: ReadonlyArray<{ from: string; to: string }>): Promise<void> {
  for (const { from, to } of pairs) {
    if (from !== to) await recordProductSlugRedirect(from, to)
  }
}

type RedirectTarget = { productSlug: string } | { path: string }

// Both an interactive transaction's handle and the client itself satisfy this.
type Tx = Pick<typeof prisma, '$executeRaw'>

/**
 * Every listed old slug -> one place, set-based so a bulk delete's hundreds of
 * variation addresses are two statements, not two each. Rows that pointed at
 * one of these slugs are repointed too (chain flattening); the delete trigger
 * would do that anyway, but a rename-free caller should not depend on it.
 */
async function writeRedirectRows(tx: Tx, fromSlugs: readonly string[], target: RedirectTarget): Promise<void> {
  const unique = [...new Set(fromSlugs.map((s) => s.trim()).filter(Boolean))]
  if (unique.length === 0) return

  if ('path' in target) {
    const path = target.path.trim()
    if (!path.startsWith('/')) return
    await tx.$executeRaw`
      UPDATE "shp_product_slug_redirects"
      SET "target_slug" = NULL, "target_path" = ${path}
      WHERE "target_slug" = ANY(${unique}::text[])
    `
    await tx.$executeRaw`
      INSERT INTO "shp_product_slug_redirects" ("slug", "target_slug", "target_path")
      SELECT s, NULL, ${path} FROM unnest(${unique}::text[]) AS s
      ON CONFLICT ("slug") DO UPDATE
      SET "target_slug" = NULL, "target_path" = EXCLUDED."target_path"
    `
    return
  }

  const to = target.productSlug.trim()
  if (!to) return
  const from = unique.filter((s) => s !== to)
  if (from.length === 0) return
  await tx.$executeRaw`
    UPDATE "shp_product_slug_redirects"
    SET "target_slug" = ${to}, "target_path" = NULL
    WHERE "target_slug" = ANY(${from}::text[])
  `
  await tx.$executeRaw`
    INSERT INTO "shp_product_slug_redirects" ("slug", "target_slug", "target_path")
    SELECT s, ${to}, NULL FROM unnest(${from}::text[]) AS s
    ON CONFLICT ("slug") DO UPDATE
    SET "target_slug" = EXCLUDED."target_slug", "target_path" = NULL
  `
}

/** Send every listed old slug to the same place (delete flow). */
export async function recordProductSlugRedirectTarget(
  fromSlugs: readonly string[],
  target: RedirectTarget,
): Promise<void> {
  await prisma.$transaction(async (tx) => { await writeRedirectRows(tx, fromSlugs, target) })
}

/**
 * Delete products, forwarding their addresses (and their variation children's)
 * to `target` when the owner named one. With no target the delete trigger
 * (migration 087) gives each address its own default instead.
 *
 * One transaction: rows written ahead of a delete that then fails (a product
 * still tied to other data) would sit on a LIVE product's slug, and the product
 * page checks redirects before products, so that product would forward its own
 * visitors away. Rolled back together, nothing is left behind.
 */
export async function deleteProductsWithRedirect(
  ids: readonly string[],
  target: RedirectTarget | null,
): Promise<number> {
  if (ids.length === 0) return 0
  const slugs = target ? (await Promise.all(ids.map((id) => collectProductRedirectSlugs(id)))).flat() : []
  return prisma.$transaction(async (tx) => {
    if (target && slugs.length > 0) await writeRedirectRows(tx, slugs, target)
    return tx.$executeRaw`DELETE FROM "shp_products" WHERE "id" IN (${Prisma.join([...ids])})`
  }, { timeout: 30_000 })
}

/** This product's slug and every variation child's slug, for delete forwarding. */
export async function collectProductRedirectSlugs(productId: string): Promise<string[]> {
  const product = await getProductById(productId)
  if (!product?.slug) return []

  const slugs = new Set<string>([product.slug])
  try {
    const children = await prisma.$queryRaw<Array<{ slug: string }>>`
      SELECT c."slug"
      FROM "svr_variants" v
      JOIN "shp_products" c ON c."id" = v."child_product_id"
      WHERE v."product_id" = ${productId}
    `
    for (const c of children) {
      if (c.slug) slugs.add(c.slug)
    }
  } catch (err) {
    if (!isMissingRelation(err)) throw err
  }
  return [...slugs]
}

function isMissingRelation(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false
  // The TABLE missing (no variations module), and only that. Matching any
  // "does not exist" also swallowed a misspelt column, which is how this query
  // quietly found no variation children for its whole first life.
  if (err.code === 'P2010' && /relation "[^"]+" does not exist/.test(String(err.meta?.message ?? ''))) return true
  return err.code === 'P2021'
}

export type DeleteRedirectDefault = {
  /** What goes in the redirect box: another product's slug, or a path. */
  target: string
  /** The same place in words, for "Visitors to the old address will go to …". */
  label: string
}

/**
 * Where a deleted product's old address goes when the owner names nowhere.
 * Asks shp_product_default_redirect (migration 087), the same function the
 * delete trigger uses, so the dialog can never promise one place while the
 * database sends visitors to another. Null when the product does not exist.
 */
export async function getDefaultProductRedirect(productId: string): Promise<DeleteRedirectDefault | null> {
  const rows = await prisma.$queryRaw<Array<{
    target_slug: string | null
    target_path: string | null
    product_name: string | null
    category_name: string | null
  }>>`
    SELECT d."target_slug", d."target_path",
      (SELECT p2."name" FROM "shp_products" p2 WHERE p2."slug" = d."target_slug" LIMIT 1) AS "product_name",
      (SELECT c."name" FROM "shp_categories" c WHERE '/shop/categories/' || c."slug" = d."target_path" LIMIT 1) AS "category_name"
    FROM "shp_products" p
    CROSS JOIN LATERAL shp_product_default_redirect(p."id") d
    WHERE p."id" = ${productId}
  `
  const row = rows[0]
  if (!row) return null
  return describeDeleteRedirectDefault(row)
}

/** Words for a default target. Pure, so the wording is testable without a database. */
export function describeDeleteRedirectDefault(row: {
  target_slug: string | null
  target_path: string | null
  product_name: string | null
  category_name: string | null
}): DeleteRedirectDefault {
  if (row.target_slug) {
    return { target: row.target_slug, label: row.product_name ? `"${row.product_name}"` : row.target_slug }
  }
  const path = row.target_path ?? '/shop'
  if (row.category_name) return { target: path, label: `the ${row.category_name} category page` }
  if (path === '/shop') return { target: path, label: 'the shop\'s front page' }
  return { target: path, label: path }
}

export type CheckedDeleteRedirect =
  | { ok: true; target: { productSlug: string } | { path: string } | null }
  | { ok: false; status: number; error: string }

/**
 * The owner's redirect box on a delete, checked. Blank is fine: the database
 * then forwards each address to its own default. A product target has to exist
 * and must not be one of the products going, or a variation going with one.
 */
export async function checkDeleteRedirect(
  raw: string | null | undefined,
  deletingIds: readonly string[],
): Promise<CheckedDeleteRedirect> {
  const target = parseDeleteRedirectTarget(raw ?? undefined)
  if (raw?.trim() && !target) {
    return { ok: false, status: 400, error: 'Redirect must be a path starting with / or another product\'s web address (letters, numbers and hyphens).' }
  }
  if (target && 'productSlug' in target) {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "shp_products" WHERE "slug" = ${target.productSlug} LIMIT 1
    `
    if (!rows[0]) return { ok: false, status: 404, error: 'No product found at that web address.' }
    // Not one of the products going, nor a variation that goes with its parent.
    const doomed = new Set((await Promise.all(deletingIds.map((id) => collectProductRedirectSlugs(id)))).flat())
    if (doomed.has(target.productSlug)) {
      return {
        ok: false,
        status: 400,
        error: deletingIds.length === 1 ? 'A product cannot redirect to itself or its own variations.' : 'The redirect points at one of the products being deleted.',
      }
    }
  }
  return { ok: true, target }
}

/** Parse optional delete redirect: `/path` or another product's slug. */
export function parseDeleteRedirectTarget(raw: string | null | undefined): { productSlug: string } | { path: string } | null {
  const t = raw?.trim()
  if (!t) return null
  if (t.startsWith('/')) return { path: t }
  const slug = t.replace(/^\/+|\/+$/g, '')
  if (!slug || !/^[a-z0-9-]+$/i.test(slug)) return null
  return { productSlug: slug.toLowerCase() }
}
