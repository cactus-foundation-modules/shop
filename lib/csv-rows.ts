import {
  listProducts, getProductMediaForProducts,
  getProductCategoryIdsForProducts, getProductTagIdsForProducts, getProductCollectionIdsForProducts,
} from '@/modules/shop/lib/db'
import { listCategories, listTags, listCollections } from '@/modules/shop/lib/db/catalogue'
import { getTaxClassCodesByIds } from '@/modules/shop/lib/db/tax-shipping'
import { collectPaged, serializeMedia, type CsvColumn } from '@/modules/shop/lib/csv'
import type { ShpProduct, ShpProductStatus } from '@/modules/shop/lib/types'

export type ProductCsvRow = Record<CsvColumn, string>

function num(value: string | number | null | undefined): string {
  return value == null ? '' : String(value)
}

// Dates go out as plain YYYY-MM-DD. A spreadsheet owner types dates that way,
// and it is what the importer parses back - a full ISO timestamp round-trips
// through Sheets as a serial number and comes back unrecognisable.
function isoDate(value: Date | null): string {
  return value ? value.toISOString().slice(0, 10) : ''
}

// One place that turns products into CSV rows, shared by the shop's own export
// route and the Google-Sheet mirror's Push. They were two hand-maintained copies
// of the same object literal, which is exactly how the sheet ended up missing
// columns the CSV had.
export async function buildProductCsvRows(opts?: { status?: ShpProductStatus; categorySlug?: string }): Promise<ProductCsvRow[]> {
  // Page through the whole catalogue: listProducts clamps perPage to 100 to
  // guard the public list, so asking for 10_000 only ever returned the first
  // page - silently exporting a fraction of a large shop.
  //
  // Variant children aren't standalone catalogue rows; they export via Product
  // options' own CSV, not the core product export.
  const products = await collectPaged<ShpProduct>(async (page) => {
    const { products: items, total } = await listProducts({ ...opts, page, perPage: 100, excludeHidden: true })
    return { items, total }
  })

  const [categories, tags, collections] = await Promise.all([listCategories(), listTags(), listCollections()])
  const categoryById = new Map(categories.map((c) => [c.id, c.slug]))
  const tagById = new Map(tags.map((t) => [t.id, t.slug]))
  const collectionById = new Map(collections.map((c) => [c.id, c.slug]))
  const taxCodeById = await getTaxClassCodesByIds(products.map((p) => p.taxClassId).filter((id): id is string => !!id))

  // Media, categories, tags and collections for the WHOLE catalogue in four
  // queries, not four per product. This loop used to make those four calls per
  // row: on a 445-product catalogue that measured at 129 seconds, which is most
  // of a CSV export and - since the Google Sheet mirror builds its Products grid
  // from this same function - was enough on its own to stop a sheet check ever
  // reaching the rows it was supposed to be comparing.
  const productIds = products.map((p) => p.id)
  const [mediaByProduct, categoriesByProduct, tagsByProduct, collectionsByProduct] = await Promise.all([
    getProductMediaForProducts(productIds),
    getProductCategoryIdsForProducts(productIds),
    getProductTagIdsForProducts(productIds),
    getProductCollectionIdsForProducts(productIds),
  ])

  const rows: ProductCsvRow[] = []
  for (const p of products) {
    const media = mediaByProduct.get(p.id) ?? []
    const categoryIds = categoriesByProduct.get(p.id) ?? []
    const tagIds = tagsByProduct.get(p.id) ?? []
    const collectionIds = collectionsByProduct.get(p.id) ?? []
    const { imageUrls, imageAlt } = serializeMedia(media)
    rows.push({
      sku: p.sku ?? '', slug: p.slug, name: p.name, type: p.type, status: p.status, description: p.description ?? '',
      short_description: p.shortDescription ?? '', price: p.price, sale_price: p.salePrice ?? '',
      retail_price: p.retailPrice ?? '', trade_price: p.tradePrice ?? '', cost_price: p.costPrice ?? '', tax_class: (p.taxClassId && taxCodeById.get(p.taxClassId)) || '',
      track_inventory: String(p.trackInventory), stock_count: num(p.stockCount),
      low_stock_threshold: num(p.lowStockThreshold), out_of_stock_behaviour: p.outOfStockBehaviour,
      weight: p.weight ?? '', weight_unit: p.weightUnit ?? '',
      dimension_l: num(p.dimensionL), dimension_w: num(p.dimensionW), dimension_h: num(p.dimensionH),
      dimension_unit: p.dimensionUnit ?? '',
      download_limit: num(p.downloadLimit), download_expiry: num(p.downloadExpiry),
      is_pre_order: String(p.isPreOrder), pre_order_dispatch_date: isoDate(p.preOrderDispatchDate),
      pre_order_note: p.preOrderNote ?? '', pre_order_max_quantity: num(p.preOrderMaxQuantity),
      related_mode: p.relatedMode, related_limit: num(p.relatedLimit),
      upsell_mode: p.upsellMode, upsell_limit: num(p.upsellLimit),
      categories: categoryIds.map((id) => categoryById.get(id)).filter(Boolean).join('|'),
      tags: tagIds.map((id) => tagById.get(id)).filter(Boolean).join('|'),
      collections: collectionIds.map((id) => collectionById.get(id)).filter(Boolean).join('|'),
      meta_title: p.metaTitle ?? '', meta_description: p.metaDescription ?? '',
      image_urls: imageUrls, image_alt: imageAlt, barcode: p.barcode ?? '',
      supplier: p.supplier ?? '',
      sale_sku: p.saleSku ?? '',
      supplier_sku: p.supplierSku ?? '',
      min_order_quantity: num(p.minOrderQuantity),
      order_size_deduction: num(p.orderSizeDeduction),
      featured_hidden: String(p.featuredHidden),
      // Blank where nothing has been said, so a Pull of an untouched catalogue
      // writes empty cells and a Push of them back changes nothing. Only a
      // product actually marked one way or the other prints a word.
      returnable: p.returnable == null ? '' : String(p.returnable),
      non_returnable_reason: p.nonReturnableNote ?? '',
      returns_discretionary: p.returnsDiscretionary == null ? '' : String(p.returnsDiscretionary),
      restock_expected_date: p.restockExpectedDate ?? '',
    })
  }
  return rows
}
