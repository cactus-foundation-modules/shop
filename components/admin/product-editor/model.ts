/** Shape, validation and dirty-tracking for the product editor.
 *
 * Numeric fields are held as strings while editing so a half-typed "12." or a
 * cleared box stays exactly what the admin typed; they are converted once, on
 * save. Holding them as numbers is what makes a price box fight the cursor.
 */

import { returnsPolicy, type ReturnsPolicy } from '@/modules/shop/lib/returnable'
import type { ShpPriceType } from '@/modules/shop/lib/pricing'
import { normaliseFaqSet, type ShpFaqSet } from '@/modules/shop/lib/faq'
import type { PuckData } from '@/modules/shop/lib/types'
import { RECOMMENDATION_MAX_PICKS, formatLimit } from '@/modules/shop/lib/admin-input-limits'

export type ProductStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED'
export type RecommendationMode = 'MANUAL' | 'AUTOMATIC'
export type MediaItem = { type: 'IMAGE' | 'VIDEO_FILE' | 'VIDEO_URL'; url: string; altText?: string | null; isPrimary?: boolean }
export type PickedProduct = { id: string; name: string }
export type Term = { id: string; name: string; slug: string }
// A tag as the editor sees it. `autoRule` is set on a tag whose membership is
// worked out rather than ticked (the pre-made "On Sale" one), which is why the
// Organisation panel lists those separately instead of offering a checkbox that
// would do nothing.
export type TagTerm = Term & { autoRule?: 'sale' | null }
export type CategoryTerm = Term & { parentId: string | null; position: number }

export type ProductForm = {
  name: string
  slug: string
  /** Save-time intent, not a stored field: rebuild the slug from the name. */
  regenerateSlug: boolean
  type: string
  status: ProductStatus
  description: string
  shortDescription: string
  sku: string
  /** The code the supplier wants on an order while this one is on offer. Lives
   * on the Pricing tab beside the sale price, since that is when it applies. */
  saleSku: string
  /** What the supplier calls this line, for ordering it back off them. Lives on
   * the Details tab beside the SKU it translates. */
  supplierSku: string
  barcode: string
  supplier: string
  price: string
  salePrice: string
  retailPrice: string
  tradePrice: string
  costPrice: string
  // An amount per unit already inside the price, refunded once the basket holds
  // enough of this supplier's goods. Blank means none.
  orderSizeDeduction: string
  taxClassId: string
  trackInventory: boolean
  stockCount: string
  lowStockThreshold: string
  outOfStockBehaviour: 'BLOCK' | 'BACKORDER'
  minOrderQuantity: string
  /** What the shop will do about taking this one back. ALLOWED is the default
   *  and the ordinary rules; DISCRETIONARY offers the customer the ask without
   *  the promise; NONE refuses outright - a made-to-order desk, a chair in a
   *  fabric chosen off a card. */
  returnsPolicy: ReturnsPolicy
  /** The owner's own wording, shown to the customer in place of the stock
   *  sentence. Read on either of the two answers that need one. */
  nonReturnableNote: string
  weight: string
  weightUnit: 'kg' | 'lb'
  dimensionL: string
  dimensionW: string
  dimensionH: string
  dimensionUnit: 'cm' | 'in'
  metaTitle: string
  metaDescription: string
  masterCategoryId: string
  isPreOrder: boolean
  preOrderDispatchDate: string
  preOrderNote: string
  preOrderMaxQuantity: string
  preOrderCount: number
  // 'YYYY-MM-DD' or ''. Shown on the product page only while it is sold out.
  restockExpectedDate: string
  digitalFileId: string
  downloadLimit: string
  downloadExpiry: string
  relatedMode: RecommendationMode
  relatedLimit: string
  upsellMode: RecommendationMode
  upsellLimit: string
  /** Ticked, the product stays off the featured shelves (Best sellers, Just in,
   *  Staff picks, On offer). It still lists everywhere else. */
  featuredHidden: boolean
  /** Ticked, this is a spare part: stocked, costed and pickable on a
   *  replacement, and on no storefront surface at all. */
  partsOnly: boolean
}

export type EditorState = {
  form: ProductForm
  // Opt-in designed description. Held here (not on ProductForm, whose values are
  // all strings/bools) alongside media. null means the plain-text "description"
  // box is in charge; a Puck doc (even empty) switches the Details tab to the
  // page builder and, when it has content, wins on the storefront.
  descriptionPuck: PuckData | null
  // The product's own frequently asked questions, and whether the category's and
  // the shop-wide ones are shown with them. Held here rather than on ProductForm
  // for the same reason descriptionPuck is: every ProductForm value is a string
  // or a boolean, and this is neither.
  faqs: ShpFaqSet
  media: MediaItem[]
  categoryIds: string[]
  tagIds: string[]
  collectionIds: string[]
  related: PickedProduct[]
  upsells: PickedProduct[]
  excluded: PickedProduct[]
}

/** What every tab panel is handed by the shell. */
export type PanelProps = {
  state: EditorState
  /** Update one product field. */
  setField: <K extends keyof ProductForm>(key: K, value: ProductForm[K]) => void
  /** Update anything else on the editor state (media, category ids, pickers). */
  patch: (fn: (state: EditorState) => EditorState) => void
  errors: Errors
  currency: string
  /** Which optional price types the shop has switched on. A panel offers a box
   * only for the ones listed; a value already stored against a switched-off type
   * is left alone rather than blanked, so switching it back on gets it back. */
  enabledPriceTypes: ShpPriceType[]
  /** Whether the shop prices postage by weight. Off means no weight box; a
   * weight already recorded is left on the product rather than blanked, so
   * switching it back on gets it back. */
  weightBasedShippingEnabled: boolean
  /** Whether the shop records who supplied a product, and what it calls them.
   * Off means no box; a supplier already recorded is left on the product rather
   * than blanked, so switching it back on gets it back. */
  supplierField: { enabled: boolean; label: string }
  /** Whether the shop runs the order-size deduction. Off means no box; an amount
   * already stamped on a product is left alone rather than blanked, so switching
   * it back on gets it back - same arrangement as the two above. */
  orderSizeDeductionEnabled: boolean
  /** Enabled supplier names from the directory, in the order the dropdown offers them. */
  supplierOptions: string[]
  /** Add a supplier to the directory without leaving the product. Resolves to an
   * error message on failure, or null once it is saved and the options refreshed. */
  createSupplier: (name: string) => Promise<string | null>
}

/** What the product GET endpoint sends back. */
export type ProductPayload = {
  product: Record<string, unknown>
  media: Array<{ type: string; url: string; altText: string | null; isPrimary: boolean }>
  categoryIds: string[]
  tagIds: string[]
  collectionIds: string[]
  relatedProducts: PickedProduct[]
  upsellProducts: PickedProduct[]
  excludedProducts: PickedProduct[]
}

const str = (v: unknown): string => (v == null ? '' : String(v))
const bool = (v: unknown): boolean => v === true

export function toEditorState(payload: ProductPayload): EditorState {
  const p = payload.product
  return {
    form: {
      name: str(p.name),
      slug: str(p.slug),
      regenerateSlug: false,
      type: str(p.type),
      status: (str(p.status) || 'DRAFT') as ProductStatus,
      description: str(p.description),
      shortDescription: str(p.shortDescription),
      sku: str(p.sku),
      saleSku: str(p.saleSku),
      supplierSku: str(p.supplierSku),
      barcode: str(p.barcode),
      supplier: str(p.supplier),
      price: str(p.price),
      salePrice: str(p.salePrice),
      retailPrice: str(p.retailPrice),
      tradePrice: str(p.tradePrice),
      costPrice: str(p.costPrice),
      orderSizeDeduction: str(p.orderSizeDeduction),
      taxClassId: str(p.taxClassId),
      trackInventory: bool(p.trackInventory),
      stockCount: str(p.stockCount),
      lowStockThreshold: str(p.lowStockThreshold),
      outOfStockBehaviour: (str(p.outOfStockBehaviour) || 'BLOCK') as ProductForm['outOfStockBehaviour'],
      minOrderQuantity: str(p.minOrderQuantity),
      // Two columns read as one answer, and a blank in either is "nothing
      // said", which is the ordinary policy - see lib/returnable.ts.
      returnsPolicy: returnsPolicy(p.returnable as boolean | null, p.returnsDiscretionary as boolean | null),
      nonReturnableNote: str(p.nonReturnableNote),
      weight: str(p.weight),
      weightUnit: (str(p.weightUnit) || 'kg') as ProductForm['weightUnit'],
      dimensionL: str(p.dimensionL),
      dimensionW: str(p.dimensionW),
      dimensionH: str(p.dimensionH),
      dimensionUnit: (str(p.dimensionUnit) || 'cm') as ProductForm['dimensionUnit'],
      metaTitle: str(p.metaTitle),
      metaDescription: str(p.metaDescription),
      masterCategoryId: str(p.masterCategoryId),
      isPreOrder: bool(p.isPreOrder),
      preOrderDispatchDate: str(p.preOrderDispatchDate).slice(0, 10),
      preOrderNote: str(p.preOrderNote),
      preOrderMaxQuantity: str(p.preOrderMaxQuantity),
      preOrderCount: typeof p.preOrderCount === 'number' ? p.preOrderCount : 0,
      restockExpectedDate: str(p.restockExpectedDate).slice(0, 10),
      digitalFileId: str(p.digitalFileId),
      downloadLimit: str(p.downloadLimit),
      downloadExpiry: str(p.downloadExpiry),
      relatedMode: (str(p.relatedMode) || 'MANUAL') as RecommendationMode,
      relatedLimit: str(p.relatedLimit) || '4',
      upsellMode: (str(p.upsellMode) || 'MANUAL') as RecommendationMode,
      upsellLimit: str(p.upsellLimit) || '4',
      featuredHidden: bool(p.featuredHidden),
      partsOnly: bool(p.partsOnly),
    },
    descriptionPuck: (p.descriptionPuck as PuckData | null) ?? null,
    faqs: normaliseFaqSet(p.faqs),
    media: payload.media.map((m) => ({ type: m.type as MediaItem['type'], url: m.url, altText: m.altText, isPrimary: m.isPrimary })),
    categoryIds: payload.categoryIds,
    tagIds: payload.tagIds,
    collectionIds: payload.collectionIds,
    related: payload.relatedProducts,
    upsells: payload.upsellProducts,
    excluded: payload.excludedProducts,
  }
}

/** "" means "clear it"; a bad number means "don't send it" (validation blocks save first). */
const num = (v: string): number | null => {
  const t = v.trim()
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}
const int = (v: string): number | null => {
  const n = num(v)
  return n == null ? null : Math.trunc(n)
}
const nullable = (v: string): string | null => (v.trim() === '' ? null : v.trim())

/** The PUT body for the product's own fields. */
export function toProductBody(s: EditorState): Record<string, unknown> {
  const f = s.form
  return {
    name: f.name.trim(),
    regenerateSlug: f.regenerateSlug,
    status: f.status,
    description: nullable(f.description),
    // Send the Puck doc verbatim, or null to clear the design back to plain text.
    descriptionPuck: s.descriptionPuck,
    // Sent every save so a question deleted in the editor is actually deleted.
    // Blank rows are dropped and an emptied, still-inheriting set is stored as
    // nothing at all - both in the data layer, so every writer agrees.
    faqs: s.faqs,
    shortDescription: nullable(f.shortDescription),
    sku: nullable(f.sku),
    saleSku: nullable(f.saleSku),
    supplierSku: nullable(f.supplierSku),
    barcode: nullable(f.barcode),
    supplier: nullable(f.supplier),
    price: num(f.price) ?? 0,
    salePrice: num(f.salePrice),
    retailPrice: num(f.retailPrice),
    tradePrice: num(f.tradePrice),
    costPrice: num(f.costPrice),
    // Nothing and a recorded 0 behave identically (see deductionAmount), so only
    // one of them is worth storing - the same reasoning minOrderQuantity's 1 gets.
    orderSizeDeduction: num(f.orderSizeDeduction) || null,
    taxClassId: nullable(f.taxClassId),
    trackInventory: f.trackInventory,
    stockCount: f.trackInventory ? int(f.stockCount) : null,
    lowStockThreshold: f.trackInventory ? int(f.lowStockThreshold) : null,
    outOfStockBehaviour: f.outOfStockBehaviour,
    // A minimum of one is no minimum, so it is stored as nothing rather than as
    // a 1 that would then have to be read past everywhere it is used.
    minOrderQuantity: int(f.minOrderQuantity) != null && Number(f.minOrderQuantity) > 1 ? int(f.minOrderQuantity) : null,
    // The ordinary answer stores null in both, rather than true and false,
    // because null is what a variation child reads as "ask the listing" -
    // stamping an answer would have every product shouting one it has not been
    // asked for. Null and "returns allowed, no discretion" read identically.
    returnable: f.returnsPolicy === 'NONE' ? false : null,
    returnsDiscretionary: f.returnsPolicy === 'DISCRETIONARY' ? true : null,
    // Carried on both of the answers that need a sentence, and cleared on the
    // one that does not - a note left behind by a change of mind would be shown
    // to a customer about a product that no longer says it.
    nonReturnableNote: f.returnsPolicy === 'ALLOWED' ? null : nullable(f.nonReturnableNote),
    weight: num(f.weight),
    weightUnit: f.weight.trim() === '' ? null : f.weightUnit,
    dimensionL: num(f.dimensionL),
    dimensionW: num(f.dimensionW),
    dimensionH: num(f.dimensionH),
    dimensionUnit: [f.dimensionL, f.dimensionW, f.dimensionH].every((d) => d.trim() === '') ? null : f.dimensionUnit,
    metaTitle: nullable(f.metaTitle),
    metaDescription: nullable(f.metaDescription),
    isPreOrder: f.isPreOrder,
    preOrderDispatchDate: f.isPreOrder ? nullable(f.preOrderDispatchDate) : null,
    preOrderNote: f.isPreOrder ? nullable(f.preOrderNote) : null,
    preOrderMaxQuantity: f.isPreOrder ? int(f.preOrderMaxQuantity) : null,
    restockExpectedDate: nullable(f.restockExpectedDate),
    digitalFileId: nullable(f.digitalFileId),
    downloadLimit: int(f.downloadLimit),
    downloadExpiry: int(f.downloadExpiry),
    // Position is the only cover there is. The storefront prefers an isPrimary
    // flag over order (card-template.tsx), so re-stamping it from the order here
    // is what makes dragging an image to the front actually change the cover.
    media: s.media.map((m, i) => ({ ...m, isPrimary: i === 0 })),
    categoryIds: s.categoryIds,
    masterCategoryId: nullable(f.masterCategoryId),
    tagIds: s.tagIds,
    collectionIds: s.collectionIds,
    featuredHidden: f.featuredHidden,
    partsOnly: f.partsOnly,
  }
}

// --- Tabs ------------------------------------------------------------------

export const SHOP_TAB_ORDER = {
  details: 10,
  media: 20,
  pricing: 30,
  stock: 40,
  digital: 45,
  faq: 50,
  organisation: 60,
  recommendations: 70,
  seo: 80,
} as const

export type ShopTabId = keyof typeof SHOP_TAB_ORDER

/** Which form fields each tab owns, so an unsaved edit dots the tab it came from. */
const TAB_FIELDS: Record<ShopTabId, ReadonlyArray<keyof ProductForm>> = {
  details: ['name', 'status', 'sku', 'barcode', 'supplierSku', 'supplier', 'shortDescription', 'description'],
  media: [],
  pricing: ['price', 'salePrice', 'saleSku', 'retailPrice', 'tradePrice', 'costPrice', 'orderSizeDeduction', 'taxClassId'],
  stock: [
    'trackInventory', 'stockCount', 'lowStockThreshold', 'outOfStockBehaviour', 'minOrderQuantity',
    'returnsPolicy', 'nonReturnableNote',
    'isPreOrder', 'preOrderDispatchDate', 'preOrderNote', 'preOrderMaxQuantity', 'restockExpectedDate',
    'weight', 'weightUnit', 'dimensionL', 'dimensionW', 'dimensionH', 'dimensionUnit',
  ],
  digital: ['digitalFileId', 'downloadLimit', 'downloadExpiry'],
  organisation: ['masterCategoryId', 'featuredHidden', 'partsOnly'],
  recommendations: ['relatedMode', 'relatedLimit', 'upsellMode', 'upsellLimit'],
  seo: ['metaTitle', 'metaDescription', 'regenerateSlug'],
  // Its whole slice is non-form - see TAB_EXTRAS below.
  faq: [],
}

/** The non-form slices each tab owns. */
const TAB_EXTRAS: Partial<Record<ShopTabId, (s: EditorState) => unknown>> = {
  details: (s) => s.descriptionPuck,
  media: (s) => s.media,
  organisation: (s) => [s.categoryIds, s.tagIds, s.collectionIds],
  recommendations: (s) => [s.related, s.upsells, s.excluded],
  faq: (s) => s.faqs,
}

export function isTabDirty(tab: ShopTabId, current: EditorState, baseline: EditorState): boolean {
  for (const key of TAB_FIELDS[tab]) {
    if (current.form[key] !== baseline.form[key]) return true
  }
  const extra = TAB_EXTRAS[tab]
  if (extra && JSON.stringify(extra(current)) !== JSON.stringify(extra(baseline))) return true
  return false
}

export function isDirty(current: EditorState, baseline: EditorState): boolean {
  return (Object.keys(SHOP_TAB_ORDER) as ShopTabId[]).some((t) => isTabDirty(t, current, baseline))
}

// --- Validation ------------------------------------------------------------

export type Errors = Partial<Record<keyof ProductForm, string>>

const positiveNumber = (v: string): boolean => {
  const t = v.trim()
  if (t === '') return true
  const n = Number(t)
  return Number.isFinite(n) && n >= 0
}

export function validate(s: EditorState): Errors {
  const f = s.form
  const e: Errors = {}

  if (!f.name.trim()) e.name = 'Give the product a name.'

  if (f.price.trim() === '') e.price = 'Set a price. Use 0 for a free product.'
  else if (!positiveNumber(f.price)) e.price = 'Price must be a number, and not negative.'

  // A sale price is the only optional figure that changes what a shopper pays,
  // so it is the only one that has to sit below the normal price. Catching it
  // here means nobody publishes an "offer" that costs more than not having one.
  if (!positiveNumber(f.salePrice)) e.salePrice = 'Sale price must be a number, and not negative.'
  else if (f.salePrice.trim() !== '' && Number(f.salePrice) >= Number(f.price || 0)) {
    e.salePrice = 'The sale price is what the item drops to, so it needs to be lower than the price. Otherwise it is not an offer.'
  }

  if (!positiveNumber(f.retailPrice)) e.retailPrice = 'Retail price must be a number, and not negative.'
  if (!positiveNumber(f.tradePrice)) e.tradePrice = 'Trade price must be a number, and not negative.'
  if (!positiveNumber(f.costPrice)) e.costPrice = 'Cost price must be a number, and not negative.'

  if (f.trackInventory && f.stockCount.trim() !== '' && !Number.isInteger(Number(f.stockCount))) {
    e.stockCount = 'Stock count must be a whole number.'
  }
  if (f.trackInventory && f.lowStockThreshold.trim() !== '' && !Number.isInteger(Number(f.lowStockThreshold))) {
    e.lowStockThreshold = 'Low stock threshold must be a whole number.'
  }

  // Matches the column the API accepts it into, so a note that would be cut off
  // at the far end is caught while the owner is still looking at it.
  if (f.returnsPolicy !== 'ALLOWED' && f.nonReturnableNote.trim().length > 300) {
    e.nonReturnableNote = 'Keep the reason under 300 characters - it sits beside the order line.'
  }

  for (const key of ['weight', 'dimensionL', 'dimensionW', 'dimensionH'] as const) {
    if (!positiveNumber(f[key])) e[key] = 'Must be a number, and not negative.'
  }

  if (!positiveNumber(f.orderSizeDeduction)) {
    e.orderSizeDeduction = 'Must be a number, and not negative.'
  } else if (f.orderSizeDeduction.trim() !== '' && f.price.trim() !== '' && Number(f.orderSizeDeduction) >= Number(f.price)) {
    // A row stamped with more than the thing is worth would price at zero and
    // say nothing about it. Refused here as well as reported in Shop > Reports,
    // because a typo caught at the keyboard is cheaper than one found in a report.
    e.orderSizeDeduction = 'That is the whole price or more. It has to be less than the price.'
  }

  if (f.minOrderQuantity.trim() !== '' && (!Number.isInteger(Number(f.minOrderQuantity)) || Number(f.minOrderQuantity) < 1)) {
    e.minOrderQuantity = 'Minimum order must be a whole number, and at least 1.'
  }

  if (f.isPreOrder && f.preOrderMaxQuantity.trim() !== '' && !Number.isInteger(Number(f.preOrderMaxQuantity))) {
    e.preOrderMaxQuantity = 'Max quantity must be a whole number.'
  }

  // The recommendations endpoints demand a positive whole number no bigger than
  // their ceiling and reject anything else, so catch it here rather than half-way
  // through a save - where it only surfaced as "its recommendations did not".
  for (const key of ['relatedLimit', 'upsellLimit'] as const) {
    const n = Number(f[key])
    if (f[key].trim() === '' || !Number.isInteger(n) || n < 1) {
      e[key] = 'Show at least one, as a whole number.'
    } else if (n > RECOMMENDATION_MAX_PICKS) {
      e[key] = `Show at most ${formatLimit(RECOMMENDATION_MAX_PICKS)}.`
    }
  }

  return e
}

/** Which tab an errored field lives on, so the tab can be marked and jumped to. */
export function tabForField(field: keyof ProductForm): ShopTabId {
  for (const tab of Object.keys(TAB_FIELDS) as ShopTabId[]) {
    if (TAB_FIELDS[tab].includes(field)) return tab
  }
  return 'details'
}
