import { parseCsv, resolveColumnMap, parseMediaCells, type CsvColumn } from '@/modules/shop/lib/csv'
import {
  createProduct, updateProduct,
  getProductsBySkus, getProductsBySlugs,
  getProductCategoryIds, getProductTagIds, getProductCollectionIds, getProductMedia,
  setProductMedia, setProductCategories, setProductTags, setProductCollections,
} from '@/modules/shop/lib/db/products'
import { findOrCreateTagBySlug, getCategoryBySlug, createCategory, getCollectionBySlug, createCollection } from '@/modules/shop/lib/db/catalogue'
import { buildTaxClassRefIndex } from '@/modules/shop/lib/db/tax-shipping'
import { slugify, ensureUniqueProductSlug } from '@/modules/shop/lib/slug'
import { updateImportJobProgress, markImportJobCompleted } from '@/modules/shop/lib/db/import-jobs'
import { sendShopEmail } from '@/modules/shop/lib/email'
import type { ShpProduct, ShpProductStatus, ShpRecommendationMode } from '@/modules/shop/lib/types'
import { parseLooseCalendarDay } from '@/modules/shop/lib/sold-out'

type RowError = { row: number; reason: string }

// Handed to `opts.onRow` as each row is picked up, so a caller running an import
// on someone's behalf can say which product is being written right now rather
// than only how many are done. Fired BEFORE the row's writes, since that is the
// moment the name is true ("Updating X…"); a caller that wants completion can
// treat the next callback - or the call returning - as the previous row's end.
// `row` is the CSV row number the owner would count (header = 1).
export type ImportRowProgress = { index: number; row: number; name: string }

// FULL is the original behaviour: every row carries a whole product, and a row
// matching nothing creates one. UPDATE_ONLY is for a partial sheet - a supplier's
// sale-price list is `sku,sale_price,sale_sku` and nothing else - where a row
// must match an existing product by sku (or slug) and only the columns actually
// present are written. It never creates, so `name`, `type` and `price` stop
// being required: they are only required at all because a FULL row might create.
export type ImportMode = 'FULL' | 'UPDATE_ONLY'

// Only the fields a row actually carries are present: a column the CSV omits is
// left alone rather than blanked, which is what keeps a pre-slug export (or the
// Google-Sheet mirror with cost_price hidden) from wiping the fields it cannot
// see. A present-but-blank cell still means "clear this".
type ImportFields = Partial<{
  name: string; slug: string; status: ShpProductStatus
  description: string | null; shortDescription: string | null; price: number
  salePrice: number | null; retailPrice: number | null; tradePrice: number | null
  costPrice: number | null; taxClassId: string | null
  trackInventory: boolean; stockCount: number | null; lowStockThreshold: number | null
  outOfStockBehaviour: 'BLOCK' | 'BACKORDER'; weight: number | null; weightUnit: string | null
  dimensionL: number | null; dimensionW: number | null; dimensionH: number | null; dimensionUnit: string | null
  downloadLimit: number | null; downloadExpiry: number | null
  isPreOrder: boolean; preOrderDispatchDate: Date | null; preOrderNote: string | null; preOrderMaxQuantity: number | null
  minOrderQuantity: number | null
  orderSizeDeduction: number | null
  relatedMode: ShpRecommendationMode; upsellMode: ShpRecommendationMode; relatedLimit: number; upsellLimit: number
  metaTitle: string | null; metaDescription: string | null; barcode: string | null
  supplier: string | null; saleSku: string | null; supplierSku: string | null
  featuredHidden: boolean
  returnable: boolean | null; nonReturnableNote: string | null
  returnsDiscretionary: boolean | null
  restockExpectedDate: string | null
}>

// Fields stored as SQL numeric, so Prisma hands them back as decimal strings
// ("10.00") that must be compared as numbers, not text.
const DECIMAL_FIELDS = new Set(['price', 'salePrice', 'retailPrice', 'tradePrice', 'costPrice', 'weight', 'dimensionL', 'dimensionW', 'dimensionH', 'orderSizeDeduction'])

// A CSV row carries every column on every export, whether or not the owner
// actually touched it - so re-importing (and every Google-Sheet Pull) used to
// write every matched product back unconditionally, bumping updated_at and
// costing a write no different row actually needed. Comparing first turns most
// of a re-sync into pure reads, and makes "N updated" mean what it says.
function productFieldsUnchanged(existing: ShpProduct, fields: ImportFields): boolean {
  return (Object.keys(fields) as (keyof ImportFields)[]).every((key) => {
    const incoming = fields[key]
    const current = (existing as Record<string, unknown>)[key]
    if (incoming instanceof Date || current instanceof Date) {
      const iso = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : null)
      return iso(incoming) === iso(current)
    }
    if (DECIMAL_FIELDS.has(key)) {
      const num = (v: unknown) => (v == null || v === '' ? null : Number(v))
      return num(incoming) === num(current)
    }
    return incoming === current
  })
}

function sameIdSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  const setB = new Set(b)
  return a.every((id) => setB.has(id))
}

function sameIdOrder(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i])
}

type DesiredMedia = { type: string; url: string; altText: string | null; isPrimary: boolean }

function sameMedia(desired: DesiredMedia[], current: DesiredMedia[]): boolean {
  return desired.length === current.length && desired.every((m, i) =>
    m.type === current[i]!.type && m.url === current[i]!.url
    && (m.altText ?? null) === (current[i]!.altText ?? null) && m.isPrimary === current[i]!.isPrimary
  )
}

// Parse an optional numeric CSV cell: empty or non-numeric -> null, so a stray
// "lots" in stock_count doesn't write NaN and abort the row with an opaque DB
// error (only `price` was guarded before).
function numOrNull(raw: string): number | null {
  if (!raw) return null
  const n = Number(raw)
  return Number.isNaN(n) ? null : n
}

// A date cell the owner typed: blank clears the date, YYYY-MM-DD (or anything
// else Date can read) sets it. Undefined means "unreadable - leave it alone",
// which the caller drops from the update rather than writing an Invalid Date.
function dateOrNull(raw: string): Date | null | undefined {
  if (!raw) return null
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed
}

async function resolveTermIds(
  values: string[],
  getBySlug: (slug: string) => Promise<{ id: string } | null>,
  create: (name: string, slug: string) => Promise<{ id: string }>
): Promise<string[]> {
  const ids: string[] = []
  for (const raw of values) {
    const name = raw.trim()
    if (!name) continue
    const slug = slugify(name)
    const existing = await getBySlug(slug)
    if (existing) { ids.push(existing.id); continue }
    const created = await create(name, slug)
    ids.push(created.id)
  }
  return ids
}

async function resolveTagIds(names: string[]): Promise<string[]> {
  const ids: string[] = []
  for (const raw of names) {
    const name = raw.trim()
    if (!name) continue
    const { id } = await findOrCreateTagBySlug(name, slugify(name))
    ids.push(id)
  }
  return ids
}

// C.5: reads the CSV row by row, matches by SKU (or slug) for updates, creates
// products otherwise, auto-creates categories/tags/collections by slug, and
// stores image_urls as IMAGE-type media rows pointing at the external URL
// (Q13 - not re-uploaded). Runs inside Next's after() (Q7), progress tracked
// on the shp_import_jobs row so the admin can poll it.
//
// `deadline` (epoch ms) is for a caller running the whole file inside one
// request's time limit: the run stops before the next row once it passes, and
// the job is closed as FAILED saying where it stopped. A caller feeding its own
// bounded chunks (the Google-Sheet Pull) leaves it out and nothing changes.
export async function processImportJob(jobId: string, csvText: string, adminEmail: string, columnMap: Record<string, string> | null, opts?: { notify?: boolean; mode?: ImportMode; deadline?: number; onRow?: (progress: ImportRowProgress) => void | Promise<void> }): Promise<void> {
  const updateOnly = opts?.mode === 'UPDATE_ONLY'
  const rows = parseCsv(csvText)
  const header = rows[0] ?? []
  const dataRows = rows.slice(1)
  const colIndex = resolveColumnMap(header, columnMap)

  let created = 0
  let updated = 0
  let skipped = 0
  const errors: RowError[] = []

  function cell(row: string[], column: CsvColumn): string {
    const index = Object.entries(colIndex).find(([, c]) => c === column)?.[0]
    return index !== undefined ? (row[Number(index)] ?? '').trim() : ''
  }

  // Whether the CSV carries the column at all. An absent column means "this
  // import has nothing to say about that field"; a present-but-empty cell means
  // "clear it". Conflating the two is how a cost_price-free Google-Sheet Pull
  // would have wiped every margin in the shop.
  function hasColumn(column: CsvColumn): boolean {
    return Object.values(colIndex).includes(column)
  }

  // The slug a row identifies itself by: its own slug cell when the CSV carries
  // one, otherwise the slug derived from the name (which is what the format did
  // before slug became a column).
  function rowSlug(row: string[]): string {
    const explicit = hasColumn('slug') ? cell(row, 'slug') : ''
    return slugify(explicit || cell(row, 'name'))
  }

  // One-pass pre-scan so the whole import matches with two queries instead of a
  // lookup (and a full re-read for the compare) per row. A row carrying a SKU is
  // matched by it; the rest fall back to the row's slug - the same identity the
  // per-row path used. The mapped ShpProduct doubles as the compare baseline, so
  // productFieldsUnchanged needs no extra read either. This is the bulk of what
  // made a large Google-Sheet Pull crawl.
  const skuSet = new Set<string>()
  const slugSet = new Set<string>()
  for (const row of dataRows) {
    const sku = cell(row, 'sku') || null
    if (sku) { skuSet.add(sku); continue }
    const slug = rowSlug(row)
    if (slug) slugSet.add(slug)
  }
  const productsBySku = await getProductsBySkus([...skuSet])
  const productsBySlug = await getProductsBySlugs([...slugSet])
  // Tax classes: resolved against every class's code AND name, case-insensitively,
  // so an owner filling the cell with the name they see ("VAT") lands the same
  // class the mirror wrote as a code ("vat"). Loaded once for the whole import.
  const taxClassIndex = await buildTaxClassRefIndex()
  // Category, tag and collection cells repeat across most rows (a catalogue has
  // few distinct terms), yet each used to cost a slug lookup per name per row.
  // Resolve each distinct cell value to its ids once and reuse it - creates
  // included, since a term created for one row exists for every later one.
  const termIdCache = new Map<string, string[]>()
  async function cachedTermIds(kind: string, names: string[], resolve: () => Promise<string[]>): Promise<string[]> {
    const key = `${kind}:${names.join('|')}`
    const hit = termIdCache.get(key)
    if (hit) return hit
    const ids = await resolve()
    termIdCache.set(key, ids)
    return ids
  }

  // The index of the first row NOT imported, when the run stopped for time.
  let stoppedAt: number | null = null

  for (let i = 0; i < dataRows.length; i++) {
    // Out of time: stop cleanly between two rows rather than be cut off by the
    // platform part-way through one, so the job can say how far it got. Only a
    // caller that passes a deadline gets this; see the stopped branch below.
    if (opts?.deadline !== undefined && Date.now() >= opts.deadline) { stoppedAt = i; break }
    const row = dataRows[i]!
    const rowNumber = i + 2 // 1-indexed + header row
    // Announce the row before writing it, so a caller reporting progress names
    // the product it is on rather than the one it has just left. Never let a
    // reporter's own failure fail the import - it is commentary, not work, and
    // it sits outside the try below so it cannot read as a row error either.
    if (opts?.onRow) {
      // A partial sheet carries no name column, so fall back to the code it does
      // carry before resorting to the row number.
      await Promise.resolve(opts.onRow({ index: i, row: rowNumber, name: cell(row, 'name') || cell(row, 'sku') || `Row ${rowNumber}` })).catch(() => {})
    }
    try {
      const sku = cell(row, 'sku') || null
      const name = cell(row, 'name')
      const type = cell(row, 'type').toUpperCase()
      // Match the existing product up front (by SKU, else the name/slug identity)
      // so the price rule can tell a create from an update - and so an update-only
      // row can be refused by name before anything else is read off it.
      const existingProduct = sku ? productsBySku.get(sku) : productsBySlug.get(rowSlug(row))
      if (updateOnly) {
        // Nothing to match on at all: an empty pad row, or a sheet whose match
        // column was left out. Say which columns would fix it rather than
        // reporting fifty rows of "not found".
        if (!sku && !rowSlug(row)) { errors.push({ row: rowNumber, reason: 'No sku or slug to match on' }); skipped++; continue }
        if (!existingProduct) {
          errors.push({ row: rowNumber, reason: sku ? `No product with sku "${sku}"` : `No product with web address "${rowSlug(row)}"` })
          skipped++; continue
        }
      } else {
        if (!name) { errors.push({ row: rowNumber, reason: 'Missing name' }); skipped++; continue }
        if (!['PHYSICAL', 'DIGITAL', 'SERVICE'].includes(type)) { errors.push({ row: rowNumber, reason: `Invalid type "${type}"` }); skipped++; continue }
      }
      const priceRaw = cell(row, 'price')
      const priceProvided = priceRaw !== ''
      const price = Number(priceRaw)
      // A price is required to CREATE a product - the price column is NOT NULL. On
      // an existing product a blank price cell means "leave the price alone", not
      // an error: a variable product priced "from £x" off its cheapest variation
      // carries no meaningful parent price, and the column cannot be nulled anyway.
      // A present-but-nonsense price ("lots", -5) is still an error either way.
      if (priceProvided) {
        if (Number.isNaN(price) || price < 0) { errors.push({ row: rowNumber, reason: `Invalid price "${priceRaw}"` }); skipped++; continue }
      } else if (!existingProduct) {
        errors.push({ row: rowNumber, reason: 'Missing or invalid price' }); skipped++; continue
      }

      // Resolve the tax class from its cell. A blank cell clears the class (the
      // sheet is the truth); a value matching a code or name sets it; a non-empty
      // value matching nothing is surfaced as a row error and leaves the product's
      // current class untouched - the old code set null on any miss, so a
      // mistyped or wrong-case value silently removed the tax class with no word
      // why. `undefined` here means "leave alone", which put() honours.
      let taxClassId: string | null | undefined
      if (hasColumn('tax_class')) {
        const taxClassRef = cell(row, 'tax_class').trim()
        if (!taxClassRef) {
          taxClassId = null
        } else {
          const taxClass = taxClassIndex.get(taxClassRef.toLowerCase())
          if (taxClass) taxClassId = taxClass.id
          else errors.push({ row: rowNumber, reason: `Unknown tax class "${taxClassRef}" - use the name or code exactly as shown in Shop settings > Tax` })
        }
      }

      // Match an existing product by SKU when the row carries one; otherwise fall
      // back to the slug derived from the name. Without this a SKU-less product
      // (most small shops have none) can never be matched on re-import, so every
      // import - and every Google-Sheet Pull - duplicated the whole catalogue
      // with a fresh `-2` slug. Slug is the only other stable, unique identity we
      // carry; catalogue-hidden variant children are excluded so a name clash
      // with a variant can't hijack the row. The pre-loaded maps mean no per-row
      // query, and the matched row is itself the compare baseline below.
      const productId = existingProduct?.id

      // Carry price only when the row actually gave one; omitting it leaves the
      // stored price untouched (productFieldsUnchanged and updateProduct both act
      // on present keys only), which is how a blanked price on a variable product
      // becomes a no-op rather than a write of 0.
      // `name` is unconditional in FULL (it is required there and already
      // checked); in UPDATE_ONLY a sheet with no name column must leave the
      // stored name alone rather than blanking it.
      const fields: ImportFields = {}
      if (name) fields.name = name
      if (priceProvided) fields.price = price
      // Set a field only when the CSV carries its column, so an import that
      // simply doesn't mention a field never blanks it.
      function put<K extends keyof ImportFields>(column: CsvColumn, key: K, value: ImportFields[K] | undefined): void {
        if (!hasColumn(column) || value === undefined) return
        fields[key] = value
      }
      const enumCell = <T extends string>(column: CsvColumn, allowed: readonly T[]): T | undefined => {
        const value = cell(row, column).toUpperCase() as T
        return allowed.includes(value) ? value : undefined
      }

      put('description', 'description', cell(row, 'description') || null)
      put('short_description', 'shortDescription', cell(row, 'short_description') || null)
      put('sale_price', 'salePrice', numOrNull(cell(row, 'sale_price')))
      put('retail_price', 'retailPrice', numOrNull(cell(row, 'retail_price')))
      put('trade_price', 'tradePrice', numOrNull(cell(row, 'trade_price')))
      put('cost_price', 'costPrice', numOrNull(cell(row, 'cost_price')))
      put('tax_class', 'taxClassId', taxClassId)
      put('track_inventory', 'trackInventory', cell(row, 'track_inventory').toLowerCase() === 'true')
      put('stock_count', 'stockCount', numOrNull(cell(row, 'stock_count')))
      put('low_stock_threshold', 'lowStockThreshold', numOrNull(cell(row, 'low_stock_threshold')))
      put('out_of_stock_behaviour', 'outOfStockBehaviour', enumCell('out_of_stock_behaviour', ['BLOCK', 'BACKORDER'] as const))
      put('weight', 'weight', numOrNull(cell(row, 'weight')))
      put('weight_unit', 'weightUnit', cell(row, 'weight_unit') || null)
      put('dimension_l', 'dimensionL', numOrNull(cell(row, 'dimension_l')))
      put('dimension_w', 'dimensionW', numOrNull(cell(row, 'dimension_w')))
      put('dimension_h', 'dimensionH', numOrNull(cell(row, 'dimension_h')))
      put('dimension_unit', 'dimensionUnit', cell(row, 'dimension_unit') || null)
      put('download_limit', 'downloadLimit', numOrNull(cell(row, 'download_limit')))
      put('download_expiry', 'downloadExpiry', numOrNull(cell(row, 'download_expiry')))
      put('is_pre_order', 'isPreOrder', cell(row, 'is_pre_order').toLowerCase() === 'true')
      put('pre_order_dispatch_date', 'preOrderDispatchDate', dateOrNull(cell(row, 'pre_order_dispatch_date')))
      put('pre_order_note', 'preOrderNote', cell(row, 'pre_order_note') || null)
      put('pre_order_max_quantity', 'preOrderMaxQuantity', numOrNull(cell(row, 'pre_order_max_quantity')))
      put('related_mode', 'relatedMode', enumCell('related_mode', ['MANUAL', 'AUTOMATIC'] as const))
      put('upsell_mode', 'upsellMode', enumCell('upsell_mode', ['MANUAL', 'AUTOMATIC'] as const))
      put('related_limit', 'relatedLimit', numOrNull(cell(row, 'related_limit')) ?? undefined)
      put('upsell_limit', 'upsellLimit', numOrNull(cell(row, 'upsell_limit')) ?? undefined)
      put('meta_title', 'metaTitle', cell(row, 'meta_title') || null)
      put('meta_description', 'metaDescription', cell(row, 'meta_description') || null)
      put('barcode', 'barcode', cell(row, 'barcode') || null)
      put('supplier', 'supplier', cell(row, 'supplier') || null)
      // The offer code. Never a match key - `sku` is the identity, and the whole
      // point of this column is that the two are allowed to differ.
      put('sale_sku', 'saleSku', cell(row, 'sale_sku') || null)
      put('supplier_sku', 'supplierSku', cell(row, 'supplier_sku') || null)
      // Anything other than a plain "true" is read as "show it": a blank cell in
      // a sheet is far more often an owner who never touched the column than one
      // asking for the product to be hidden.
      put('featured_hidden', 'featuredHidden', cell(row, 'featured_hidden').toLowerCase() === 'true')
      // Smallest order. A sheet saying 1 (or 0) means "no minimum", so it lands
      // as null rather than as a figure every reader then has to see past.
      put('min_order_quantity', 'minOrderQuantity', (() => {
        const n = numOrNull(cell(row, 'min_order_quantity'))
        return n != null && n > 1 ? Math.floor(n) : null
      })())
      // The amount already inside the price. A sheet saying 0 means "this one
      // carries nothing", so it lands as null - a recorded nothing and a blank
      // behave identically everywhere downstream, so only one is worth storing.
      put('order_size_deduction', 'orderSizeDeduction', (() => {
        const n = numOrNull(cell(row, 'order_size_deduction'))
        return n != null && n > 0 ? n : null
      })())
      // Returns. The only tri-state column in the sheet, and deliberately so: a
      // blank is "nothing said", which is what lets a variation fall back to its
      // listing and what stops a sweep of an untouched column marking three
      // hundred products as something. Only "false"/"no" refuses; anything else
      // readable as a yes stores an explicit true, which a variation child needs
      // to be able to overrule a bespoke listing.
      put('returnable', 'returnable', (() => {
        const v = cell(row, 'returnable').trim().toLowerCase()
        if (v === '') return null
        if (v === 'false' || v === 'no' || v === 'n' || v === '0') return false
        if (v === 'true' || v === 'yes' || v === 'y' || v === '1') return true
        return null
      })())
      put('non_returnable_reason', 'nonReturnableNote', cell(row, 'non_returnable_reason') || null)
      // Same three-state reading as `returnable` above, and only ever read on a
      // product that comes back at all: goods nobody takes back are not taken
      // back at anyone's discretion either.
      put('returns_discretionary', 'returnsDiscretionary', (() => {
        const v = cell(row, 'returns_discretionary').trim().toLowerCase()
        if (v === '') return null
        if (v === 'false' || v === 'no' || v === 'n' || v === '0') return null
        if (v === 'true' || v === 'yes' || v === 'y' || v === '1') return true
        return null
      })())
      // A day, read day-first. Unreadable leaves the product's date alone.
      put('restock_expected_date', 'restockExpectedDate', parseLooseCalendarDay(cell(row, 'restock_expected_date')))
      // Status is honoured on both create and update: the sheet gives the owner a
      // DRAFT/ACTIVE/ARCHIVED dropdown, so a Pull that ignored it would silently
      // discard the one edit they most expect to stick. An unreadable or blank
      // cell leaves the current status alone rather than demoting a live product.
      put('status', 'status', enumCell('status', ['DRAFT', 'ACTIVE', 'ARCHIVED'] as const))

      let resolvedId: string
      let rowChanged = false
      if (existingProduct) {
        // A slug edit renames the product's URL. Uniqueness excludes the product
        // itself, so re-importing an unchanged row is a no-op rather than a
        // creeping `-2` suffix.
        const desiredSlug = rowSlug(row)
        if (hasColumn('slug') && desiredSlug && desiredSlug !== existingProduct.slug) {
          fields.slug = await ensureUniqueProductSlug(desiredSlug, existingProduct.id)
        }
        if (!productFieldsUnchanged(existingProduct, fields)) {
          await updateProduct(existingProduct.id, fields)
          rowChanged = true
        }
        resolvedId = existingProduct.id
      } else {
        const slug = await ensureUniqueProductSlug(rowSlug(row))
        const { id } = await createProduct({
          ...fields, name, price, slug,
          type: type as 'PHYSICAL' | 'DIGITAL' | 'SERVICE',
          status: fields.status ?? 'DRAFT',
          sku,
        })
        resolvedId = id
        created++
      }

      const categoryNames = cell(row, 'categories').split('|').map((s) => s.trim()).filter(Boolean)
      const tagNames = cell(row, 'tags').split('|').map((s) => s.trim()).filter(Boolean)
      const collectionNames = cell(row, 'collections').split('|').map((s) => s.trim()).filter(Boolean)
      // Type-prefixed media: `IMAGE:url|VIDEO_URL:url`, alt aligned in image_alt.
      // Legacy un-prefixed urls fall through to IMAGE, so old CSVs are unchanged.
      const mediaCells = parseMediaCells(cell(row, 'image_urls'), cell(row, 'image_alt'))

      if (categoryNames.length) {
        const ids = await cachedTermIds('cat', categoryNames, () => resolveTermIds(categoryNames, getCategoryBySlug, (n, s) => createCategory({ name: n, slug: s })))
        if (!productId || !sameIdSet(ids, await getProductCategoryIds(resolvedId))) { await setProductCategories(resolvedId, ids); rowChanged = true }
      }
      if (tagNames.length) {
        const ids = await cachedTermIds('tag', tagNames, () => resolveTagIds(tagNames))
        if (!productId || !sameIdSet(ids, await getProductTagIds(resolvedId))) { await setProductTags(resolvedId, ids); rowChanged = true }
      }
      if (collectionNames.length) {
        const ids = await cachedTermIds('col', collectionNames, () => resolveTermIds(collectionNames, getCollectionBySlug, (n, s) => createCollection({ name: n, slug: s })))
        if (!productId || !sameIdOrder(ids, await getProductCollectionIds(resolvedId))) { await setProductCollections(resolvedId, ids); rowChanged = true }
      }
      if (mediaCells.length) {
        const desired = mediaCells.map((m, idx) => ({ type: m.type, url: m.url, altText: m.altText, isPrimary: idx === 0 }))
        if (!productId || !sameMedia(desired, await getProductMedia(resolvedId))) { await setProductMedia(resolvedId, desired); rowChanged = true }
      }

      if (productId && rowChanged) updated++
    } catch (err) {
      errors.push({ row: rowNumber, reason: err instanceof Error ? err.message : 'Unknown error' })
      skipped++
    }

    if ((i + 1) % 25 === 0 || i === dataRows.length - 1) {
      await updateImportJobProgress(jobId, { processedRows: i + 1, createdCount: created, updatedCount: updated, skippedCount: skipped, errors })
    }
  }

  // The in-loop progress write sits at the bottom of the loop, and a row skipped
  // with `continue` never reaches it - so a file (or a Sheet pull's chunk) ending
  // on a bad row left the job showing a batch-old tally, and the pull, which
  // reads each chunk's figures back off this row, added its own running totals
  // in a second time. Written once more here, whatever the last row did.
  if (stoppedAt === null && dataRows.length > 0) {
    await updateImportJobProgress(jobId, { processedRows: dataRows.length, createdCount: created, updatedCount: updated, skippedCount: skipped, errors })
  }

  if (stoppedAt !== null) {
    // Everything above this row is written and stays written. Importing the same
    // file again carries on from here in effect: rows already in match their
    // product and compare unchanged, so they cost a lookup and write nothing.
    // First in the list, because the stored list is capped and this is the one
    // entry that explains the rest. No completion email - it would say the
    // import had finished, and it has not.
    const stoppedRow = stoppedAt + 2
    errors.unshift({
      row: stoppedRow,
      reason: `Stopped at row ${stoppedRow} because the import ran out of time. Everything before it was saved. Import the same file again to carry on - rows already in are left as they are.`,
    })
    await updateImportJobProgress(jobId, { processedRows: stoppedAt, createdCount: created, updatedCount: updated, skippedCount: skipped, errors })
    await markImportJobCompleted(jobId, 'FAILED')
    return
  }

  await markImportJobCompleted(jobId, 'COMPLETED')
  // A direct CSV upload emails the admin a completion report; a background sync
  // (e.g. a Google-Sheet Pull) that already surfaces its own result passes
  // notify:false so it doesn't spam a report on every run.
  if (opts?.notify !== false) {
    await sendShopEmail('IMPORT_COMPLETE', adminEmail, {
      createdCount: String(created), updatedCount: String(updated), skippedCount: String(skipped),
    })
  }
}
