import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Client } from 'pg'
import {
  connectionUri,
  createTestDatabase,
  createTestRole,
  dropStaleTestObjects,
  dropTestDatabase,
  dropTestRole,
  testServerFromEnv,
  type TestRole,
  type TestServer,
} from '@/lib/backup/test-database'

// A product's web address never goes dead (migration 087), against a real
// Postgres. Every path that renames or deletes a product - the admin's own
// code and raw SQL that bypasses it - must leave a forwarding row behind, an
// explicit choice must win over the default, and a live product must never sit
// behind a redirect of its own slug.
//
// Triggers and plpgsql are invisible to tsc, eslint and a build, so this is the
// only thing that runs them. Gated like the other live suites: it needs the
// OVH server, makes cactus_rt_* databases, and drops them afterwards.
const ENABLED = process.env.RUN_LEDGER_GUARDS === '1' || process.env.RUN_SHOP_SQL === '1'
if (ENABLED) {
  try {
    ;(process as unknown as { loadEnvFile: (path: string) => void }).loadEnvFile('.env')
  } catch {
    // No .env - testServerFromEnv below fails the suite loudly rather than here.
  }
}
const suite = ENABLED ? describe : describe.skip

type Row = { target_slug: string | null; target_path: string | null }

suite('product slug redirect safety net, against a real database', () => {
  let server: TestServer
  let role: TestRole
  let client: Client
  const databaseName = `cactus_rt_shpslug_${process.pid}`
  const roleName = `cactus_rt_role_shpslug_${process.pid}`

  let redirects: typeof import('./slug-redirects')
  let products: typeof import('./products')
  let categoryRedirects: typeof import('./category-slug-redirects')
  let catalogue: typeof import('./catalogue')

  const shopMigrations = join(process.cwd(), 'modules', 'shop', 'migrations')
  const variationMigrations = join(process.cwd(), 'modules', 'shop-variations', 'migrations')

  beforeAll(async () => {
    server = testServerFromEnv()
    await dropStaleTestObjects(server)
    role = await createTestRole(server, roleName)
    await createTestDatabase(server, databaseName, role)

    const uri = connectionUri(server, databaseName, role)
    client = new Client({ connectionString: `${uri}&uselibpqcompat=true` })
    await client.connect()
    await client.query('CREATE EXTENSION IF NOT EXISTS pgcrypto')

    await client.query(readFileSync(join(process.cwd(), 'prisma', 'migrations', '20260626000000_init', 'migration.sql'), 'utf8'))
    // Shop first, exactly as an install runs them: 087 is created while
    // svr_variants does not exist yet, which its dynamic SQL has to survive.
    for (const dir of [shopMigrations, variationMigrations]) {
      for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
        await client.query(readFileSync(join(dir, file), 'utf8'))
      }
    }
    // 087 a second time, as an install that already has it would.
    await client.query(readFileSync(join(shopMigrations, '087_slug_redirect_safety_net.sql'), 'utf8'))

    process.env.DATABASE_URL = uri
    redirects = await import('./slug-redirects')
    products = await import('./products')
    categoryRedirects = await import('./category-slug-redirects')
    catalogue = await import('./catalogue')
  }, 300_000)

  afterAll(async () => {
    await import('@/lib/db/prisma')
      .then((module) => module.prisma.$disconnect())
      .catch(() => undefined)
    await client?.end().catch(() => undefined)
    if (server) {
      await dropTestDatabase(server, databaseName).catch(() => undefined)
      await dropTestRole(server, roleName).catch(() => undefined)
    }
  }, 120_000)

  beforeEach(async () => {
    await client.query('DELETE FROM "svr_variants"')
    await client.query('DELETE FROM "shp_products"')
    await client.query('DELETE FROM "shp_categories"')
    await client.query('DELETE FROM "shp_product_slug_redirects"')
    await client.query('DELETE FROM "shp_category_slug_redirects"')
    await client.query(`INSERT INTO "shp_categories" ("id","name","slug","position") VALUES
      ('cat-chairs','Office Chairs','office-chairs',1),
      ('cat-desks','Desks','desks',2)`)
  })

  async function product(id: string, slug: string, opts: { master?: string; categories?: string[] } = {}): Promise<void> {
    await client.query(
      `INSERT INTO "shp_products" ("id","name","slug","type","price","status","master_category_id")
       VALUES ($1,$2,$3,'PHYSICAL','100.00','ACTIVE',$4)`,
      [id, `Product ${slug}`, slug, opts.master ?? null],
    )
    for (const c of opts.categories ?? []) {
      await client.query(`INSERT INTO "shp_product_categories" ("product_id","category_id") VALUES ($1,$2)`, [id, c])
    }
  }

  async function variation(parentId: string, childId: string, childSlug: string): Promise<void> {
    await client.query(
      `INSERT INTO "shp_products" ("id","name","slug","type","price","status","catalogue_hidden")
       VALUES ($1,$2,$3,'PHYSICAL','100.00','ACTIVE',true)`,
      [childId, `Child ${childSlug}`, childSlug],
    )
    await client.query(`INSERT INTO "svr_variants" ("product_id","child_product_id") VALUES ($1,$2)`, [parentId, childId])
  }

  async function redirectFor(slug: string): Promise<Row | undefined> {
    const res = await client.query<Row>(
      'SELECT "target_slug","target_path" FROM "shp_product_slug_redirects" WHERE "slug" = $1',
      [slug],
    )
    return res.rows[0]
  }

  async function allRedirects(): Promise<Record<string, string>> {
    const res = await client.query<Row & { slug: string }>('SELECT "slug","target_slug","target_path" FROM "shp_product_slug_redirects"')
    return Object.fromEntries(res.rows.map((r) => [r.slug, r.target_slug ?? r.target_path ?? '']))
  }

  // --- Renames ---------------------------------------------------------------

  it('rename through the admin forwards the old slug', async () => {
    await product('p1', 'old-chair')
    await products.updateProduct('p1', { slug: 'new-chair' })
    expect(await redirectFor('old-chair')).toEqual({ target_slug: 'new-chair', target_path: null })
    expect(await redirects.resolveProductSlugRedirect('old-chair')).toEqual({ kind: 'product', slug: 'new-chair' })
    expect(await redirects.resolveProductSlugRedirect('new-chair')).toBeNull()
  })

  it('a raw SQL slug UPDATE forwards the old slug', async () => {
    await product('p1', 'hand-edited')
    await client.query(`UPDATE "shp_products" SET "slug" = 'hand-edited-2' WHERE "id" = 'p1'`)
    expect(await redirectFor('hand-edited')).toEqual({ target_slug: 'hand-edited-2', target_path: null })
  })

  it('an UPDATE that leaves the slug alone writes nothing', async () => {
    await product('p1', 'steady')
    await client.query(`UPDATE "shp_products" SET "slug" = "slug", "name" = 'Renamed' WHERE "id" = 'p1'`)
    expect(await allRedirects()).toEqual({})
  })

  it('a chain A -> B -> C ends with both old slugs pointing at C', async () => {
    await product('p1', 'slug-a')
    await client.query(`UPDATE "shp_products" SET "slug" = 'slug-b' WHERE "id" = 'p1'`)
    await client.query(`UPDATE "shp_products" SET "slug" = 'slug-c' WHERE "id" = 'p1'`)
    expect(await allRedirects()).toEqual({ 'slug-a': 'slug-c', 'slug-b': 'slug-c' })
  })

  it('renaming back to an old slug leaves no loop and no redirect on the live product', async () => {
    await product('p1', 'slug-a')
    await products.updateProduct('p1', { slug: 'slug-b' })
    await products.updateProduct('p1', { slug: 'slug-a' })
    expect(await allRedirects()).toEqual({ 'slug-b': 'slug-a' })
    expect(await redirects.resolveProductSlugRedirect('slug-a')).toBeNull()
  })

  it('the variations placeholder shuffle leaves no placeholder rows', async () => {
    await product('parent', 'volta')
    await variation('parent', 'c1', 'volta-oak')
    await variation('parent', 'c2', 'volta-ash')
    // child-identity.ts: park, then swap the two addresses round.
    await client.query(`UPDATE "shp_products" SET "slug" = 'tmpslug-' || "id" WHERE "id" IN ('c1','c2')`)
    await client.query(`UPDATE "shp_products" AS c SET "slug" = v.slug FROM (VALUES ('c1','volta-ash'),('c2','volta-oak')) AS v(id, slug) WHERE c."id" = v.id`)
    // Both old addresses are live again (each held by the other child), so
    // nothing forwards and nothing is left over.
    expect(await allRedirects()).toEqual({})
  })

  // --- Creating on a redirected slug -----------------------------------------

  it('recreating a product on a redirected slug drops the redirect', async () => {
    await product('p1', 'gone-chair', { master: 'cat-chairs' })
    await client.query(`DELETE FROM "shp_products" WHERE "id" = 'p1'`)
    expect(await redirectFor('gone-chair')).toBeDefined()
    expect(await redirects.hasProductSlugRedirect('gone-chair')).toBe(true)

    await products.createProduct({ name: 'Gone Chair', slug: 'gone-chair', type: 'PHYSICAL', price: 50 } as Parameters<typeof products.createProduct>[0])
    expect(await redirectFor('gone-chair')).toBeUndefined()
    expect(await redirects.resolveProductSlugRedirect('gone-chair')).toBeNull()
    expect((await products.getProductBySlug('gone-chair'))?.name).toBe('Gone Chair')
  })

  // --- Single delete ---------------------------------------------------------

  it('single delete with no target goes to the master category page', async () => {
    await product('p1', 'lone-chair', { master: 'cat-chairs', categories: ['cat-desks'] })
    expect(await redirects.getDefaultProductRedirect('p1')).toEqual({ target: '/shop/categories/office-chairs', label: 'the Office Chairs category page' })
    const checked = await redirects.checkDeleteRedirect(null, ['p1'])
    expect(checked).toEqual({ ok: true, target: null })
    expect(await redirects.deleteProductsWithRedirect(['p1'], null)).toBe(1)
    expect(await redirectFor('lone-chair')).toEqual({ target_slug: null, target_path: '/shop/categories/office-chairs' })
  })

  it('with no master category, the first category; with none at all, the shop', async () => {
    await product('p1', 'filed-chair', { categories: ['cat-desks', 'cat-chairs'] })
    await product('p2', 'stray-chair')
    expect(await redirects.getDefaultProductRedirect('p2')).toEqual({ target: '/shop', label: 'the shop\'s front page' })
    await redirects.deleteProductsWithRedirect(['p1'], null)
    await redirects.deleteProductsWithRedirect(['p2'], null)
    expect(await redirectFor('filed-chair')).toEqual({ target_slug: null, target_path: '/shop/categories/office-chairs' })
    expect(await redirectFor('stray-chair')).toEqual({ target_slug: null, target_path: '/shop' })
  })

  it('single delete with a product target forwards the product and its variations there', async () => {
    await product('keep', 'survivor')
    await product('parent', 'absorbed', { master: 'cat-chairs' })
    await variation('parent', 'c1', 'absorbed-oak')
    const checked = await redirects.checkDeleteRedirect('survivor', ['parent'])
    expect(checked).toEqual({ ok: true, target: { productSlug: 'survivor' } })
    if (!checked.ok) throw new Error('unreachable')
    await redirects.deleteProductsWithRedirect(['parent'], checked.target)
    expect(await allRedirects()).toEqual({ absorbed: 'survivor', 'absorbed-oak': 'survivor' })
    // The cascade took the child with it.
    expect(await products.getProductBySlug('absorbed-oak')).toBeNull()
  })

  it('single delete with a path target', async () => {
    await product('p1', 'pathed-chair', { master: 'cat-chairs' })
    await redirects.deleteProductsWithRedirect(['p1'], { path: '/shop/categories/desks' })
    expect(await redirectFor('pathed-chair')).toEqual({ target_slug: null, target_path: '/shop/categories/desks' })
  })

  it('refuses a target that is going too', async () => {
    await product('parent', 'volta')
    await variation('parent', 'c1', 'volta-oak')
    expect(await redirects.checkDeleteRedirect('volta', ['parent'])).toMatchObject({ ok: false, status: 400 })
    expect(await redirects.checkDeleteRedirect('volta-oak', ['parent'])).toMatchObject({ ok: false, status: 400 })
    expect(await redirects.checkDeleteRedirect('nowhere', ['parent'])).toMatchObject({ ok: false, status: 404 })
  })

  it('a delete that fails leaves no redirect on the still-live product', async () => {
    await product('p1', 'held-chair')
    // A product that refuses to go: a RESTRICT reference from another table.
    await client.query(`CREATE TABLE IF NOT EXISTS "test_holder" ("product_id" TEXT REFERENCES "shp_products"("id") ON DELETE RESTRICT)`)
    await client.query(`INSERT INTO "test_holder" VALUES ('p1')`)
    await expect(redirects.deleteProductsWithRedirect(['p1'], { path: '/shop' })).rejects.toThrow()
    await client.query(`DROP TABLE "test_holder"`)
    expect(await allRedirects()).toEqual({})
    expect(await products.getProductBySlug('held-chair')).not.toBeNull()
  })

  // --- Bulk delete -----------------------------------------------------------

  it('bulk delete with no target gives each product its own default', async () => {
    await product('p1', 'bulk-chair', { master: 'cat-chairs' })
    await product('p2', 'bulk-desk', { master: 'cat-desks' })
    await product('p3', 'bulk-stray')
    expect(await products.bulkDeleteProducts(['p1', 'p2', 'p3'])).toBe(3)
    expect(await allRedirects()).toEqual({
      'bulk-chair': '/shop/categories/office-chairs',
      'bulk-desk': '/shop/categories/desks',
      'bulk-stray': '/shop',
    })
  })

  it('bulk delete with one target sends the whole batch there', async () => {
    await product('keep', 'survivor')
    await product('p1', 'bulk-chair', { master: 'cat-chairs' })
    await product('p2', 'bulk-desk', { master: 'cat-desks' })
    await variation('p2', 'c1', 'bulk-desk-oak')
    const checked = await redirects.checkDeleteRedirect('/shop/categories/desks', ['p1', 'p2'])
    if (!checked.ok) throw new Error(checked.error)
    expect(await redirects.deleteProductsWithRedirect(['p1', 'p2'], checked.target)).toBe(2)
    expect(await allRedirects()).toEqual({
      'bulk-chair': '/shop/categories/desks',
      'bulk-desk': '/shop/categories/desks',
      'bulk-desk-oak': '/shop/categories/desks',
    })
  })

  // --- Raw SQL deletes and cascades ------------------------------------------

  it('a raw DELETE of a parent forwards the parent and every cascaded child to the parent\'s default', async () => {
    await product('parent', 'boardroom-table', { master: 'cat-desks' })
    await variation('parent', 'c1', 'boardroom-table-oak')
    await variation('parent', 'c2', 'boardroom-table-ash')
    await client.query(`DELETE FROM "shp_products" WHERE "id" = 'parent'`)
    expect(await client.query('SELECT 1 FROM "shp_products"')).toMatchObject({ rowCount: 0 })
    expect(await allRedirects()).toEqual({
      'boardroom-table': '/shop/categories/desks',
      'boardroom-table-oak': '/shop/categories/desks',
      'boardroom-table-ash': '/shop/categories/desks',
    })
  })

  it('a raw DELETE of one variation forwards it to its live parent', async () => {
    await product('parent', 'volta', { master: 'cat-chairs' })
    await variation('parent', 'c1', 'volta-oak')
    await client.query(`DELETE FROM "shp_products" WHERE "id" = 'c1'`)
    expect(await redirectFor('volta-oak')).toEqual({ target_slug: 'volta', target_path: null })
  })

  it.each([
    ['child first', `'c1','parent'`],
    ['parent first', `'parent','c1'`],
  ])('parent and child in one statement (%s) both land on the parent\'s default', async (_label, idList) => {
    await product('parent', 'volta', { master: 'cat-chairs' })
    await variation('parent', 'c1', 'volta-oak')
    await client.query(`DELETE FROM "shp_products" WHERE "id" IN (${idList})`)
    expect(await allRedirects()).toEqual({
      volta: '/shop/categories/office-chairs',
      'volta-oak': '/shop/categories/office-chairs',
    })
  })

  it('a merge script\'s explicit redirect wins over the default, and its children follow it', async () => {
    await product('keep', 'survivor')
    await product('gone', 'absorbed', { master: 'cat-chairs' })
    await variation('gone', 'c1', 'absorbed-oak')
    await client.query(`INSERT INTO "shp_product_slug_redirects" ("slug","target_slug") VALUES ('absorbed','survivor')`)
    await client.query(`DELETE FROM "shp_products" WHERE "id" = 'gone'`)
    expect(await allRedirects()).toEqual({ absorbed: 'survivor', 'absorbed-oak': 'survivor' })
  })

  it('deleting a product that others forward to repoints them, so no chain ends on a dead address', async () => {
    await product('p1', 'slug-a', { master: 'cat-chairs' })
    await client.query(`UPDATE "shp_products" SET "slug" = 'slug-b' WHERE "id" = 'p1'`)
    await client.query(`DELETE FROM "shp_products" WHERE "id" = 'p1'`)
    expect(await allRedirects()).toEqual({
      'slug-a': '/shop/categories/office-chairs',
      'slug-b': '/shop/categories/office-chairs',
    })
  })

  it('the migration clears redirects already shadowing a live product', async () => {
    await product('p1', 'shadowed')
    // Written straight to the table, as an older shop could have left them.
    await client.query(`INSERT INTO "shp_product_slug_redirects" ("slug","target_slug") VALUES ('shadowed','elsewhere'),('loop','loop')`)
    await client.query(readFileSync(join(shopMigrations, '087_slug_redirect_safety_net.sql'), 'utf8'))
    expect(await allRedirects()).toEqual({})
  })

  // === Categories ============================================================
  // The same net over shp_category_slug_redirects. There is no bulk category
  // delete, so the single delete with and without a target covers the admin.

  async function category(id: string, slug: string, parentId: string | null = null): Promise<void> {
    await client.query(
      `INSERT INTO "shp_categories" ("id","name","slug","parent_id","position") VALUES ($1,$2,$3,$4,0)`,
      [id, `Category ${slug}`, slug, parentId],
    )
  }

  async function categoryRedirects_(): Promise<Record<string, string>> {
    const res = await client.query<Row & { slug: string }>('SELECT "slug","target_slug","target_path" FROM "shp_category_slug_redirects"')
    return Object.fromEntries(res.rows.map((r) => [r.slug, r.target_slug ?? r.target_path ?? '']))
  }

  it('category: rename through the admin forwards the old slug', async () => {
    await category('k1', 'old-seating')
    // What PUT /admin/categories/[id] does.
    await catalogue.updateCategory('k1', { slug: 'seating' })
    await categoryRedirects.recordCategorySlugRedirect('old-seating', 'seating')
    expect(await categoryRedirects_()).toEqual({ 'old-seating': 'seating' })
    expect(await categoryRedirects.resolveCategorySlugRedirect('old-seating')).toEqual({ kind: 'category', slug: 'seating' })
  })

  it('category: a raw SQL slug UPDATE forwards the old slug', async () => {
    await category('k1', 'hand-edited')
    await client.query(`UPDATE "shp_categories" SET "slug" = 'hand-edited-2' WHERE "id" = 'k1'`)
    expect(await categoryRedirects_()).toEqual({ 'hand-edited': 'hand-edited-2' })
  })

  it('category: a chain A -> B -> C ends with both old slugs pointing at C, and renaming back leaves no loop', async () => {
    await category('k1', 'cat-a')
    await client.query(`UPDATE "shp_categories" SET "slug" = 'cat-b' WHERE "id" = 'k1'`)
    await client.query(`UPDATE "shp_categories" SET "slug" = 'cat-c' WHERE "id" = 'k1'`)
    expect(await categoryRedirects_()).toEqual({ 'cat-a': 'cat-c', 'cat-b': 'cat-c' })
    await client.query(`UPDATE "shp_categories" SET "slug" = 'cat-a' WHERE "id" = 'k1'`)
    expect(await categoryRedirects_()).toEqual({ 'cat-b': 'cat-a', 'cat-c': 'cat-a' })
  })

  it('category: delete with no target goes to the parent page, a top-level one to /shop', async () => {
    await category('top', 'seating')
    await category('sub', 'task-chairs', 'top')
    await categoryRedirects.deleteCategoryWithRedirect('sub', null)
    expect(await categoryRedirects_()).toEqual({ 'task-chairs': 'seating' })
    await categoryRedirects.deleteCategoryWithRedirect('top', null)
    expect(await categoryRedirects_()).toEqual({ 'task-chairs': '/shop', seating: '/shop' })
  })

  it('category: delete with a target forwards the category and its whole sub-tree there', async () => {
    await category('keep', 'meeting-chairs')
    await category('top', 'boardroom')
    await category('sub', 'boardroom-chairs', 'top')
    await category('subsub', 'boardroom-chairs-leather', 'sub')
    await categoryRedirects.deleteCategoryWithRedirect('top', { categorySlug: 'meeting-chairs' })
    expect(await categoryRedirects_()).toEqual({
      boardroom: 'meeting-chairs',
      'boardroom-chairs': 'meeting-chairs',
      'boardroom-chairs-leather': 'meeting-chairs',
    })
    await category('top2', 'retired')
    await categoryRedirects.deleteCategoryWithRedirect('top2', { path: '/shop/collections/sale' })
    expect((await categoryRedirects_()).retired).toBe('/shop/collections/sale')
  })

  it('category: a raw DELETE of a parent sends the whole cascaded sub-tree to the parent\'s own target', async () => {
    await category('root', 'furniture')
    await category('top', 'storage', 'root')
    await category('sub', 'cupboards', 'top')
    await category('subsub', 'tall-cupboards', 'sub')
    await client.query(`DELETE FROM "shp_categories" WHERE "id" = 'top'`)
    expect(await categoryRedirects_()).toEqual({ storage: 'furniture', cupboards: 'furniture', 'tall-cupboards': 'furniture' })
  })

  it.each([
    ['child first', `'sub','top'`],
    ['parent first', `'top','sub'`],
  ])('category: parent and child in one statement (%s) both land on the parent\'s target', async (_label, idList) => {
    await category('top', 'storage')
    await category('sub', 'cupboards', 'top')
    await client.query(`DELETE FROM "shp_categories" WHERE "id" IN (${idList})`)
    expect(await categoryRedirects_()).toEqual({ storage: '/shop', cupboards: '/shop' })
  })

  it('category: a script\'s explicit redirect wins over the default, and the sub-tree follows it', async () => {
    await category('keep', 'meeting-chairs')
    await category('top', 'boardroom')
    await category('sub', 'boardroom-chairs', 'top')
    await client.query(`INSERT INTO "shp_category_slug_redirects" ("slug","target_slug") VALUES ('boardroom','meeting-chairs')`)
    await client.query(`DELETE FROM "shp_categories" WHERE "id" = 'top'`)
    expect(await categoryRedirects_()).toEqual({ boardroom: 'meeting-chairs', 'boardroom-chairs': 'meeting-chairs' })
  })

  it('category: deleting a category others forward to repoints them', async () => {
    await category('top', 'seating')
    await category('k1', 'cat-a', 'top')
    await client.query(`UPDATE "shp_categories" SET "slug" = 'cat-b' WHERE "id" = 'k1'`)
    await client.query(`DELETE FROM "shp_categories" WHERE "id" = 'k1'`)
    expect(await categoryRedirects_()).toEqual({ 'cat-a': 'seating', 'cat-b': 'seating' })
  })

  it('category: recreating a category on a redirected slug drops the redirect', async () => {
    await category('k1', 'retired')
    await client.query(`DELETE FROM "shp_categories" WHERE "id" = 'k1'`)
    expect(await categoryRedirects_()).toEqual({ retired: '/shop' })
    await catalogue.createCategory({ name: 'Retired, again', slug: 'retired' })
    expect(await categoryRedirects_()).toEqual({})
    expect(await categoryRedirects.resolveCategorySlugRedirect('retired')).toBeNull()
  })

  it('category: the migration clears redirects already sitting on a live category', async () => {
    await category('k1', 'shadowed')
    await client.query(`INSERT INTO "shp_category_slug_redirects" ("slug","target_slug") VALUES ('shadowed','elsewhere'),('loop','loop')`)
    await client.query(readFileSync(join(shopMigrations, '087_slug_redirect_safety_net.sql'), 'utf8'))
    expect(await categoryRedirects_()).toEqual({})
  })
})
