// Shared row/domain types for the shop module's $queryRaw data layer.
// Table/column names in modules/shop/migrations/001_initial.sql are the
// source of truth; these types describe the camelCase shape callers see.

import type { TrackingEvent } from '@/modules/shop/lib/tracking/reading'
import type { CarrierDetails } from '@/modules/shop/lib/tracking/carrier-details'
import type { ShpFaqSet } from '@/modules/shop/lib/faq'
import type { ConsignmentParcel } from '@/modules/shop/lib/consignment-parcels'

export type PuckData = { root: { props?: Record<string, unknown> }; content: unknown[]; zones?: Record<string, unknown> }

// Per-line personalisation, normalised for generic display. A shop.cart-line-resolver
// provider (e.g. shop-variations) produces this from the shopper's raw inputs; shop
// snapshots it onto the order line (shp_order_items.line_meta) and renders the
// label/value pairs wherever it lists line items. A `href` renders the value as a
// download link (used by file-upload personalisation).
export type LineMetaField = { label: string; value: string; href?: string }
// `data` is opaque machine-readable state a resolver stashes alongside the human
// fields - shop stores it and hands it back, and never reads or interprets a
// single key of it. It exists because the snapshot is otherwise prose: a module
// that later has to RESTATE one of its own fields (see lib/order-payment-state.ts,
// where a delivery date is re-worded once the money arrives) would otherwise have
// to parse its own sentence back out. Keys are namespaced by the module that
// wrote them, since every resolver's data shares one bag.
// `group` is shop's own generic statement that this line belongs with others in
// the same order - see CartLineGroup in lib/line-meta.ts. Persisted (unlike the
// runtime-only control) because the surfaces that need it - the confirmation
// page, an order email, a quote's document - render long after the resolvers
// ran. Shape kept structural here rather than imported so this file stays free
// of lib/line-meta's server imports for client consumers.
// A cross-line bucket a resolver declares: every line carrying the same `id` is
// listed together under a heading, and the buckets themselves run in ascending
// `sort` order (an ISO date sorts soonest first, which is the point of it). Shop
// never invents a batch and never reads inside one - it compares ids, sorts the
// keys and prints the wording it was handed, exactly as it prints a field.
//
// A bucket can hold lines that agree on the bucket (they arrive on one date) but
// differ in the detail beneath it (one flat-packed, one built), so the wording
// comes in both forms and shop picks by comparing, never by composing:
// - `heading` is what the bucket says when its lines' `detail` differ.
// - `uniformHeading` is what it says when every line in it shares one `detail` -
//   the fuller sentence, since there is one promise to make. Absent falls back
//   to `heading`.
// - `detail` is THIS line's own qualifier, printed under the product only in a
//   mixed bucket (in a uniform one the heading has already said it).
// `fieldLabel` names the line field this all restates: shop hides that field on
// every line whose own batch is the bucket it is sitting in, since a delivery
// promise printed once over the group is the same sentence typed out once per
// product otherwise. A line carried into another bucket (an accessory following
// its desk) keeps its field, so nothing is ever said on its behalf.
export type LineMetaBatch = {
  id: string
  sort: string
  heading: string
  uniformHeading?: string
  detail?: string
  fieldLabel?: string
  // The date this bucket states is a forecast, not a promise (a delivery
  // service that depends on somebody else's lorry). The one thing shop reads
  // inside a batch: the order emails get `hasEstimatedDates` from it, so their
  // wording can stop calling an estimate a "by" date. Absent means a plain date.
  estimated?: boolean
}

// A named slice of a line's price that is a separate CHARGE rather than part of
// what the product itself costs - a delivery service, say. Declared here rather
// than beside the resolver contract in lib/line-meta.ts because LineMeta now
// persists one, and line-meta.ts imports this file: the other way round is a
// cycle. lib/line-meta.ts re-exports it, so every existing importer is unaffected.
export type CartLineCharge = { label: string; amount: number }

export type LineMeta = {
  fields: LineMetaField[]
  data?: Record<string, unknown>
  // What a resolver attributed to a named charge on this line, kept so a
  // surface reading the order months later can tell a delivery service apart
  // from the goods without re-resolving anything.
  //
  // CAUTION - this is NOT the figure the basket showed. It is PER UNIT and
  // UNCLAMPED, exactly as the resolver returned it: the true cost of the
  // service for one of them. The basket instead shows attributeCharges()
  // (lib/checkout.ts), which multiplies by quantity and scales the whole set
  // down where it would outrun a discounted line price. Per-unit unclamped is
  // the right figure for buying the service back off a supplier - it is a cost,
  // not an attribution of what the shopper paid - and the wrong one for any
  // screen that has to agree with the basket. Multiply, and clamp, if you want
  // that one.
  charges?: CartLineCharge[] | null
  group?: { key: string; role: 'main' | 'attachment'; caption?: string; depth?: number; order?: number; collectiveLabel?: string } | null
  // Display bucketing for the surfaces that list a whole order at once - see
  // LineMetaBatch. Persisted for the same reason `group` is: it is shop's own
  // contract, and the surfaces that use it render long after the resolvers ran.
  batch?: LineMetaBatch | null
  // The line was agreed as made to order (CartLineResolution.stockExempt), so
  // paying for it takes nothing off the shelf. Persisted because the stock is
  // taken from the ORDER, long after the resolvers ran.
  stockExempt?: boolean
  // The picture an agreed line was sold under, where that is not its product's
  // own (CartLineIdentity.imageUrl). The order's surfaces prefer it to the
  // product's photograph.
  imageUrl?: string | null
}

export type ShpAddress = {
  firstName: string
  lastName: string
  // The organisation the parcel is addressed to. Written from the checkout's
  // delivery box only when the shopper filled one in, and absent otherwise.
  // Separate from the order's customerOrganisation (who is buying), which the
  // shopper can leave alone while changing this. Orders and saved addresses from
  // before the delivery box existed may still carry one from an older form.
  company?: string
  line1: string
  line2?: string
  city: string
  county?: string
  postcode: string
  country: string // ISO 3166-1 alpha-2, default "GB"
  phone?: string
}

export type ShpProductType = 'PHYSICAL' | 'DIGITAL' | 'SERVICE'
export type ShpProductStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED'
export type ShpOutOfStockBehaviour = 'BLOCK' | 'BACKORDER'
export type ShpRecommendationMode = 'MANUAL' | 'AUTOMATIC'

export type ShpProduct = {
  id: string
  name: string
  slug: string
  type: ShpProductType
  status: ShpProductStatus
  description: string | null
  // Opt-in designed description. A Puck content-block document that, when
  // present, renders in place of `description` in the storefront's Description
  // tab (shp_products.description_puck). NULL means the plain-text box wins.
  descriptionPuck: PuckData | null
  shortDescription: string | null
  sku: string | null
  // The code the supplier wants on an order while this one is on offer, where
  // they issue a separate one for discounted stock. Never replaces `sku`, which
  // their stock lists still speak; owner-facing only, and never charged against.
  saleSku: string | null
  // What the supplier calls this line. Never replaces `sku`, which is the
  // shop's own identity; owner-facing only, never shown to a shopper and never
  // charged against. Blank means the supplier knows it by `sku`.
  supplierSku: string | null
  barcode: string | null
  // Who the shop got it from. Always carried on the row; whether it is offered
  // in the editor or shown to shoppers is a settings question, not a data one.
  supplier: string | null
  // Only `price` is mandatory. The rest are optional price types the owner
  // switches on per shop; `salePrice` is the only one that changes what gets
  // charged. See lib/pricing.ts for how they resolve.
  price: string
  salePrice: string | null
  retailPrice: string | null
  tradePrice: string | null
  costPrice: string | null
  taxClassId: string | null
  trackInventory: boolean
  stockCount: number | null
  lowStockThreshold: number | null
  outOfStockBehaviour: ShpOutOfStockBehaviour
  weight: string | null
  weightUnit: string | null
  dimensionL: string | null
  dimensionW: string | null
  dimensionH: string | null
  dimensionUnit: string | null
  digitalFileId: string | null
  downloadLimit: number | null
  downloadExpiry: number | null
  metaTitle: string | null
  metaDescription: string | null
  ogImageId: string | null
  masterCategoryId: string | null
  isPreOrder: boolean
  preOrderDispatchDate: Date | null
  preOrderNote: string | null
  preOrderMaxQuantity: number | null
  preOrderCount: number
  // The day this is due back while it is sold out, as YYYY-MM-DD, or null when
  // nobody has said. A calendar day, never a moment - see
  // migrations/086_restock_expected_date.sql. Shown only while the product is
  // out of stock and the day is still ahead (lib/sold-out.ts).
  restockExpectedDate: string | null
  // The fewest of this the shop will sell in one go. Null - and any figure below
  // 1 - mean no minimum, which is all but every product. A shop-variations child
  // row carries its own and falls back to the parent's, so a minimum can be set
  // once on the product or per combination. See lib/min-order.ts.
  minOrderQuantity: number | null
  /**
   * An amount PER UNIT already inside this line's price that comes back off once
   * the basket holds enough of its supplier's goods - see
   * lib/order-size-deduction.ts. Null means none, which is not a recorded 0. The
   * threshold it answers to lives on the supplier.
   *
   * A decimal-pound string, like every other NUMERIC on a product - it arrives
   * from the query layer as a Decimal and is stringified there, never coerced
   * to a float on the way through.
   */
  orderSizeDeduction: string | null
  /**
   * Whether this may be sent back. Null is "nothing said", NOT "no" - a
   * shop-variations child row falls back to its parent, and a product that has
   * never been touched is returnable. See lib/returnable.ts.
   */
  returnable: boolean | null
  /**
   * The owner's own wording for why it cannot come back, in place of the stock
   * sentence. Only meaningful where `returnable` is false or `returnsDiscretionary`
   * is true; a variation child borrows its listing's rather than carrying one
   * per combination.
   */
  nonReturnableNote: string | null
  /**
   * Whether a return is at the shop's discretion rather than a right: the
   * customer may ask, we may decline, and there may be a charge for collecting
   * it. Null is "nothing said" on the same terms as `returnable`, and the pair
   * is read as one answer by returnsPolicy() in lib/returnable.ts - a product
   * nobody takes back is not taken back at anyone's discretion either.
   */
  returnsDiscretionary: boolean | null
  relatedMode: ShpRecommendationMode
  upsellMode: ShpRecommendationMode
  relatedLimit: number
  upsellLimit: number
  // Purchasable but hidden from the catalogue (grid/search/sitemap/own URL).
  // Backs shop-variations child rows; false for ordinary products.
  catalogueHidden: boolean
  // A spare part rather than something to sell. Purchasable, stocked and costed
  // like any other product, kept off every storefront surface, and still
  // openable in the admin product list - which is the difference between this
  // and catalogueHidden above, where a hidden row is hidden from the owner too.
  partsOnly: boolean
  // The owner's tick for "keep this one off the featured shelves" - the
  // promotional blocks a page carries (Best sellers, Just in, Staff picks, On
  // offer). Everything else still lists it: categories, collections, tags,
  // search, the sitemap and its own page. false for all but the odd product.
  featuredHidden: boolean
  // Best-seller ordering (lib/popularity.ts). The seed is given, the other is
  // derived from it plus real sales and is what the grids sort on. Higher is
  // better; null means nothing has ranked this product either way.
  popularitySeed: number | null
  popularity: number | null
  // This product's own frequently asked questions, already parsed out of the
  // jsonb column (lib/faq.ts). Never null: a product with nothing written reads
  // as an empty set that inherits its category's questions and the shop-wide
  // ones. What the product page actually prints is the three levels merged -
  // see resolveProductFaqs.
  faqs: ShpFaqSet
  createdAt: Date
  updatedAt: Date
}

export type ShpProductMedia = {
  id: string
  productId: string
  type: 'IMAGE' | 'VIDEO_FILE' | 'VIDEO_URL'
  url: string
  // The 300px copy of `url`, for the surfaces that draw this picture small - a
  // card in a category grid, the thumbnail strip under the product photo. Null
  // where there is no copy to have (an external host, a format not worth
  // shrinking, a picture already small enough) or none yet; every renderer falls
  // back to `url`, which is heavier but never wrong. See lib/thumb-renditions.ts.
  thumbUrl: string | null
  altText: string | null
  position: number
  isPrimary: boolean
  createdAt: Date
}

export type ShpCategory = {
  id: string
  name: string
  slug: string
  description: string | null
  // The one-liner printed on this category's card. Falls back to `description`
  // wherever a card has nothing shorter to show.
  shortDescription: string | null
  // Opt-in designed description, the category twin of ShpProduct.descriptionPuck
  // (shp_categories.description_puck). NULL means the plain-text box wins.
  // Only ever populated by the single-category fetches - listCategories leaves
  // it null on purpose so a page listing sub-categories does not drag every
  // sibling's whole builder document across the wire.
  descriptionPuck: PuckData | null
  // The category's picture, held as the media item's url verbatim (see
  // shp_categories.image_url).
  imageUrl: string | null
  parentId: string | null
  position: number
  // NULL = inherit the shop-wide default; 'rollup' = list descendant products
  // too; 'exact' = only products filed directly on this category.
  productDisplayMode: 'rollup' | 'exact' | null
  metaTitle: string | null
  metaDescription: string | null
  ogImageId: string | null
  createdAt: Date
  updatedAt: Date
}

export type ShpTag = {
  id: string
  name: string
  slug: string
  description: string | null
  // false files the tag for admin use only: no page of its own, no badge, and
  // nothing about it printed on the shop.
  storefrontVisible: boolean
  // An owner-defined card badge, in place of the two slugs ('new', 'trade') the
  // card template used to look for by hand. Colours are frozen values (a hex, or
  // any plain CSS colour), never `var(--color-N)` palette references - see
  // migrations/019_tag_display.sql. Light and dark are held separately; an unset
  // dark falls back to the light one.
  badgeEnabled: boolean
  badgeLabel: string | null
  badgeBg: string | null
  badgeBgDark: string | null
  badgeText: string | null
  badgeTextDark: string | null
  // Admin list order, and badge precedence when a product carries two badge
  // tags - lowest wins, as with categories.
  position: number
  metaTitle: string | null
  metaDescription: string | null
  // NULL for an ordinary tag, ticked on a product by hand. 'sale' for the
  // pre-made "On Sale" tag: nothing is ever written to shp_product_tags for it,
  // and a product is in it for exactly as long as it is actually reduced. See
  // migrations/019_tag_display.sql.
  autoRule: ShpTagAutoRule
}

export type ShpTagAutoRule = 'sale' | null

// The slice of a tag a product card needs to print a badge. Passed down to
// buildCardContext by every card surface, so the badge is resolved from data the
// page already loaded rather than re-queried per product.
export type ShpTagBadge = {
  slug: string
  name: string
  position: number
  storefrontVisible: boolean
  badgeEnabled: boolean
  badgeLabel: string | null
  badgeBg: string | null
  badgeBgDark: string | null
  badgeText: string | null
  badgeTextDark: string | null
  autoRule: ShpTagAutoRule
}

export type ShpCollection = {
  id: string
  name: string
  slug: string
  description: string | null
  // The one-liner printed on this collection's card and under its heading.
  // Falls back to `description` wherever a card has nothing shorter to show.
  shortDescription: string | null
  // Opt-in designed description, the collection twin of ShpCategory.descriptionPuck
  // (shp_collections.description_puck). NULL means the plain-text box wins.
  // Only ever populated by the single-collection fetches - listCollections
  // leaves it null on purpose, same as listCategories.
  descriptionPuck: PuckData | null
  imageId: string | null
  position: number
  metaTitle: string | null
  metaDescription: string | null
  ogImageId: string | null
  createdAt: Date
  updatedAt: Date
}

// A supplier in the directory. Products point at one by name (shp_products.supplier),
// so `name` is the join key as well as the label - see migrations/007_suppliers.sql.
// discountPercent is a plain number rather than a Decimal because it is only ever
// displayed and edited, never used in a price calculation.
export type ShpSupplier = {
  id: string
  name: string
  /**
   * The supplier's own page address, /shop/suppliers/<slug>. Typed rather than
   * following the name around, because changing it breaks links (see
   * migrations/034_supplier_pages.sql).
   */
  slug: string | null
  /** Whether that page is published. False keeps the supplier as filing only. */
  storefrontVisible: boolean
  /** The one-liner under the heading on the supplier's page. */
  shortDescription: string | null
  /** The write-up, plain text. Overridden by descriptionPuck where there is one. */
  description: string | null
  /** Opt-in designed write-up, built in the pop-out page builder. */
  descriptionPuck: PuckData | null
  metaTitle: string | null
  metaDescription: string | null
  accountNumber: string | null
  discountPercent: number | null
  status: 'ENABLED' | 'DISABLED'
  contactName: string | null
  phone: string | null
  email: string | null
  address: string | null
  notes: string | null
  /**
   * How much of this supplier's goods a basket has to hold before the per-unit
   * amounts stamped on their products come off (see lib/order-size-deduction.ts).
   * In stored price terms, matching the products. NULL means this supplier has
   * no such rule, so nothing of theirs ever deducts however it is stamped.
   */
  orderSizeDeductionThreshold: number | null
  createdAt: Date
  updatedAt: Date
}

/**
 * One of a supplier's own catalogues - the price list or brochure they publish,
 * usually as a Google Sheet. Owned by the supplier row (ON DELETE CASCADE), and
 * unrelated to the shop's own product catalogue despite sharing the word.
 */
export type ShpSupplierCatalogue = {
  id: string
  supplierId: string
  name: string
  /** Web address the catalogue lives at, typically a Google Sheet. */
  sheetUrl: string | null
  position: number
}

/** A supplier plus how much of the catalogue is filed against its name. */
export type ShpSupplierWithCounts = ShpSupplier & {
  /** Whether a designed write-up exists. The list never carries the document
   *  itself - see SUPPLIER_LIST_COLUMNS - only whether there is one to open. */
  hasDesignedDescription: boolean
  /** Catalogue products (catalogue_hidden = false) naming this supplier. */
  productCount: number
  /** Variation child rows (catalogue_hidden = true) naming this supplier. */
  variationCount: number
  /** The supplier's own catalogues, in the owner's order. */
  catalogues: ShpSupplierCatalogue[]
}

export type ShpTaxClass = { id: string; name: string; code: string }

export type ShpShippingZone = {
  id: string
  name: string
  postcodes: string[]
  /** Postcodes this zone does not cover, whatever its inclusion list says. */
  excludedPostcodes: string[]
  createdAt: Date
  updatedAt: Date
}

export type ShpTaxZoneRate = { id: string; zoneId: string; taxClassId: string; rate: string }

export type ShpShippingRateType = 'FLAT' | 'WEIGHT_BASED' | 'FREE'
export type ShpShippingRate = {
  id: string
  zoneId: string
  name: string
  type: ShpShippingRateType
  flatRate: string | null
  weightRates: Array<{ upToKg: number; rate: number }> | null
  freeThreshold: string | null
  estimatedDays: string | null
  position: number
  isActive: boolean
}

export type ShpDigitalFile = { id: string; filename: string; url: string; size: number; mimeType: string; createdAt: Date }

export type ShpDigitalDownload = {
  id: string
  orderId: string
  orderItemId: string
  fileId: string
  token: string
  downloadCount: number
  expiresAt: Date | null
  createdAt: Date
}

export type ShpDiscountType = 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_SHIPPING'

export type ShpCoupon = {
  id: string
  code: string
  type: ShpDiscountType
  value: string | null
  minimumOrderValue: string | null
  usageLimit: number | null
  usageCount: number
  perCustomerLimit: number | null
  startsAt: Date | null
  expiresAt: Date | null
  isActive: boolean
  createdAt: Date
  updatedAt: Date
}

export type ShpAutomaticDiscount = {
  id: string
  name: string
  type: ShpDiscountType
  value: string | null
  minimumOrderValue: string | null
  freeShippingThreshold: string | null
  startsAt: Date | null
  expiresAt: Date | null
  isActive: boolean
  priority: number
  // 'ALL' reads the whole basket; 'PRODUCTS' only lines buying one of
  // `products` (matched on the line's listing, so a variation counts towards
  // its parent). A 'PRODUCTS' rule with no products left applies to nothing.
  appliesTo: ShpAutomaticDiscountScope
  products: Array<{ id: string; name: string }>
  // How many matched items the basket must hold, counted together across the
  // products. Null is no minimum.
  minimumQuantity: number | null
  createdAt: Date
  updatedAt: Date
}

export type ShpAutomaticDiscountScope = 'ALL' | 'PRODUCTS'

export type ShpOrderStatus =
  | 'PENDING' | 'PROCESSING' | 'PREPARING' | 'SHIPPED' | 'COMPLETED' | 'CANCELLED' | 'REFUNDED' | 'PARTIALLY_REFUNDED' | 'ON_HOLD'
// Built-in method literals keep autocomplete; `(string & {})` lets module-
// contributed providers (via the shop.payment-providers extension point) use
// their own method codes without shop enumerating them.
export type ShpPaymentMethod = 'STRIPE' | 'PAYPAL' | 'BANK_TRANSFER' | 'CASH' | (string & {})
export type ShpPaymentStatus = 'PENDING' | 'PAID' | 'PARTIALLY_REFUNDED' | 'REFUNDED' | 'FAILED' | 'AWAITING_CONFIRMATION'

// One checkout tickbox as the shopper met it, snapshotted onto the order.
// The wording is stored, not just the setting's id, so an owner rewriting a
// statement later cannot change what a past order appears to have agreed to.
export type ShpOrderAgreement = {
  id: string
  statement: string
  linkUrl: string
  required: boolean
  accepted: boolean
  acceptedAt: string | null
}

/**
 * What an order IS, as opposed to what state it is in.
 *
 * A REPLACEMENT is a part sent out to put an earlier order right - a gas lift,
 * a castor, a missing fixings pack. It is an order at all only because every
 * parcel and every scrap of delivery tracking this module has hangs off one, so
 * modelling it any other way would have meant writing dispatch and tracking a
 * second time to reach the same place.
 *
 * The rule wherever it is read: MONEY FOLLOWS paymentStatus, COUNTS FOLLOW
 * kind. A free replacement is worth nothing and disturbs no revenue figure on
 * its own; what it would disturb is a COUNT of orders - "42 orders this month",
 * "your fourth order with us" - and those are what filter on this. A
 * replacement the customer is charged for is real money and is left alone,
 * which is why the filter is never written as "total > 0".
 */
export type ShpOrderKind = 'SALE' | 'REPLACEMENT'

export type ShpOrder = {
  id: string
  orderNumber: string
  kind: ShpOrderKind
  /** The order being put right, on a replacement. Null on every sale. */
  parentOrderId: string | null
  status: ShpOrderStatus
  memberId: string | null
  customerEmail: string
  customerName: string
  // The organisation the order was placed on behalf of, where the shop asks for
  // one. A snapshot like the name and email beside it: changing it on the
  // account later does not rewrite orders already placed.
  customerOrganisation: string | null
  // The customer's OWN reference for this order - their purchase order number,
  // their job number - where the shop asks for one. Nothing to do with
  // orderNumber, which is the shop's. Snapshotted onto the invoice at issue
  // time, so editing it afterwards never rewrites a document already sent.
  customerReference: string | null
  customerPhone: string | null
  shippingAddress: ShpAddress
  // What the customer told us about getting the goods to that door - a gate
  // code, a side entrance, where to leave it. Kept off shippingAddress on
  // purpose: it is about this delivery rather than about the door, so a saved
  // address does not carry "waiting in Tuesday" into next month's order. Null
  // where the shop does not ask, or where the shopper had nothing to say.
  deliveryInstructions: string | null
  billingAddress: ShpAddress | null
  subtotal: string
  discountAmount: string
  shippingAmount: string
  taxAmount: string
  total: string
  taxMode: 'INCLUSIVE' | 'EXCLUSIVE'
  currency: string
  couponId: string | null
  couponCode: string | null
  paymentMethod: ShpPaymentMethod
  // The method the order was PLACED with, kept only where a later payment
  // attempt changed the one above - a bank transfer the customer decided to
  // settle by card from their own order page. NULL on every order that has only
  // ever had the one method, which is nearly all of them. See
  // lib/order-pay-online.ts, and `settlementMethod` there for which of the two
  // any given surface should be reading.
  originalPaymentMethod: ShpPaymentMethod | null
  paymentStatus: ShpPaymentStatus
  paymentReference: string | null
  paidAt: Date | null
  shippingRateId: string | null
  shippingRateName: string | null
  // NULL on an order placed while the shop had no tickboxes switched on -
  // "nobody was asked" rather than "asked and ticked nothing".
  agreements: ShpOrderAgreement[] | null
  // True/false answer to shop's well-known marketing-consent checkout key
  // (checkout-state.ts), or null when nothing asked it this checkout.
  marketingConsent: boolean | null
  // How the customer asked to be kept posted. See lib/order-notify.ts, which is
  // the only thing that should be reading these three: a member's account
  // preference outranks them, and the number has to be a mobile to count.
  notifyEmail: boolean
  notifySms: boolean
  notifyPhone: string | null
  // Migration 065. Whether the completion email may ask for a review - the flag
  // behind {{#if hasReviewRequest}}. On by default; staff switch it off on an
  // order that went badly.
  askForReview: boolean
  createdAt: Date
  updatedAt: Date
}

export type ShpOrderItem = {
  id: string
  orderId: string
  productId: string | null
  productName: string
  productSku: string | null
  /**
   * The supplier's clearance code, snapshotted ONLY when the line was actually
   * charged at the sale price (see lib/pricing.ts isOnSale). Null on every
   * ordinary line, and null on a sale-eligible product bought at full price -
   * this is a record of what happened, not of what the product carries now.
   *
   * Read by the purchase-orders module so a re-order buys the SAME stock the
   * customer was sold, under the code and price a supplier's clearance list
   * actually honours - see migration 061_order_item_sale_sku.sql.
   */
  saleSku: string | null
  productType: ShpProductType
  quantity: number
  unitPrice: string
  taxRate: string
  taxAmount: string
  total: string
  refundedQty: number
  isPreOrder: boolean
  preOrderDispatchDate: Date | null
  // Personalisation captured at add-to-cart, priced server-side. NULL for plain lines.
  lineMeta: LineMeta | null
  /**
   * What came off this line's unit price for order size, snapshotted at order
   * creation so the order can still say so after the catalogue has moved on
   * (see lib/order-size-deduction.ts). PER UNIT, and already taken off
   * `unitPrice` - a record of what happened, never an amount to subtract again.
   * Null on every line that carried none, which is every line on a shop that has
   * not switched the feature on.
   */
  orderSizeDeduction: string | null
  /**
   * Whether this line may be sent back, resolved at checkout (variation child
   * over its listing) and snapshotted here. True on every line placed before the
   * setting existed, and on every line of a shop that has never used it.
   *
   * Snapshotted rather than read back off the product because the product may be
   * gone by then, and because an owner marking a product non-returnable must not
   * strip the right from orders already placed under the old terms.
   */
  returnable: boolean
  /**
   * The wording the customer is given for why, snapshotted beside the flag it
   * explains. Null falls back to the stock sentence (lib/returnable.ts), and is
   * meaningless while `returnable` is true.
   *
   * Snapshotted rather than read back off the product because on a listing with
   * variations the line's product IS the hidden child, and a child never carries
   * a reason - the owner writes one on the listing. Only the checkout can see
   * the listing, so the checkout is where it gets written down.
   */
  nonReturnableNote: string | null
  /**
   * Whether this line's return was, at the moment it was bought, a favour
   * rather than a right. Snapshotted beside the flag above and for the same
   * reasons; false on every line placed before the setting existed, which is
   * what those lines were sold under.
   */
  returnsDiscretionary: boolean
  /**
   * The line of an earlier order this part is putting right. Null on every
   * ordinary line, and set only on the lines of a REPLACEMENT order.
   *
   * Needed beside the order's own parentOrderId because a replacement is almost
   * never the thing that was bought: nobody sends a second chair, they send the
   * gas lift out of it. Without this the part sits beside a five-line order
   * with nothing to say which line it belongs to.
   */
  replacesOrderItemId: string | null
}

// An extra charge raised on an order after it was placed - a redelivery fee
// after a failed delivery, say. See lib/order-charges.ts and migration 064.
//   PENDING - owed; at most one per order
//   PAID    - settled, online or recorded by staff
//   KEPT    - the customer cancelled instead, and it came off their refund
//   WAIVED  - staff let it go
/** REPLACED: the fee was changed after it was raised, and a new PENDING row
 *  carries the new figure (migration 066). */
export type ShpOrderChargeStatus = 'PENDING' | 'PAID' | 'KEPT' | 'WAIVED' | 'REPLACED'
export type ShpOrderCharge = {
  id: string
  orderId: string
  /** What it is for, in the customer's words: "Failed delivery charge". */
  reason: string
  /** A longer explanation for the customer, where the owner wrote one. */
  note: string | null
  netAmount: string
  /** A percentage, e.g. "20.000". */
  taxRate: string
  taxAmount: string
  /** What the customer pays, and what comes off a refund if they cancel. */
  total: string
  /** A further charge kept back only if the customer cancels instead of
   *  paying, on top of `total`. Same tax rate. "0" where there is none. */
  cancellationNet: string
  cancellationTax: string
  cancellationTotal: string
  /** Why there is a cancellation charge, in the shop's own words, for the
   *  customer. Null for none. */
  cancellationNote: string | null
  currency: string
  status: ShpOrderChargeStatus
  holdOrder: boolean
  /** The status the order had before this charge put it on hold. Null where
   *  it did not. */
  heldFromStatus: ShpOrderStatus | null
  paymentMethod: string | null
  paymentReference: string | null
  paidAt: Date | null
  /** On KEPT: the refund the fee was held back from. */
  refundId: string | null
  resolvedAt: Date | null
  resolvedBy: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

export type ShpRefundStatus = 'PENDING' | 'COMPLETED' | 'FAILED'
export type ShpRefund = {
  id: string
  orderId: string
  amount: string
  reason: string | null
  providerRefundId: string | null
  status: ShpRefundStatus
  /** The invoice that was raised without this refund on it, where one was. A
   *  refund is either credited by a credit note or taken off an invoice before
   *  it goes out - never both - and this says which happened. Null until an
   *  invoice nets it off, and null again if that invoice is voided. */
  nettedOffInvoiceId: string | null
  /** The delivery charge handed back with this refund, tax and all - part of
   *  `amount`, not on top of it. "0.00" on a refund of goods only. */
  shippingAmount: string
  /** A cancellation charge kept back out of this refund, tax included - NOT
   *  part of `amount`, which is what actually went back. "0.00" for none. */
  cancellationCharge: string
  createdBy: string
  createdAt: Date
}

export type ShpRefundItem = { id: string; refundId: string; orderItemId: string; quantity: number; amount: string }

/** See migrations/070_delivery_delays.sql. */
export type ShpDeliveryDelay = 'today' | 'rebooking'
/** Why a delay was reported (migration 082): held up on the shop's side, or a
 *  delivery the customer was not in for. */
export type ShpDeliveryDelayReason = 'ours' | 'missed'

export type ShpShipment = {
  id: string
  orderId: string
  shippedAt: Date
  trackingNumber: string | null
  /** The carrier's own tracking page for this parcel, when one was recorded.
   *  Whether the CUSTOMER is offered it is the courier's own setting - some
   *  carriers' tracking pages carry the shop's trade account details. */
  trackingUrl: string | null
  carrier: string | null
  /** The configured courier this came from, or null where the name was typed
   *  in by hand. `carrier` is the display name either way. */
  courierId: string | null
  /** The delivery day as 'YYYY-MM-DD', and the window on it as 'HH:MM'. Text,
   *  not Date - see migrations/039_delivery_slots.sql for why. */
  deliveryDate: string | null
  deliverySlotStart: string | null
  deliverySlotEnd: string | null
  /** When the customer was told about the window, so a later correction to the
   *  parcel does not tell them all over again. */
  slotNotifiedAt: Date | null
  /** The window that email carried, 'YYYY-MM-DD HH:MM-HH:MM' (migration 072).
   *  Null when it was sent before the column existed. */
  slotNotifiedWindow: string | null
  /** Set once the customer has been told tracking that was not known when the
   *  parcel went out. Null on every parcel that never gained any. */
  trackingNotifiedAt: Date | null
  /** Set by staff when the courier has said they will contact the customer to
   *  rebook a failed delivery, so the customer is told to wait rather than to
   *  chase. Cleared when the courier's stage moves on. */
  courierRearrangingAt: Date | null
  /** Set by staff when the customer has to contact the courier themselves to
   *  arrange the delivery (migration 073). Cleared by staff taking it back. */
  courierContactAt: Date | null
  /** When the customer was emailed about the current failed attempt. Cleared
   *  when the courier's stage moves on. */
  failedNotifiedAt: Date | null
  /** A delay the shop has reported to the customer (migration 070): 'today'
   *  is running late but still trying today, 'rebooking' is a new day to
   *  follow. Null when no delay is open - a new day closes one. Optional so a
   *  parcel built by hand (a preview, a test) reads as on time. */
  deliveryDelay?: ShpDeliveryDelay | null
  /** When the latest delay was reported. Kept after the delay closes. */
  deliveryDelayedAt?: Date | null
  /** The day that was missed, 'YYYY-MM-DD'. See lib/delivery-delay.ts. */
  deliveryDelayedFrom?: string | null
  /** Staff's sentence of explanation for the customer, or null. */
  deliveryDelayNote?: string | null
  /** Why the latest delay was reported (migration 082). Null and absent read
   *  as 'ours'. Kept after the delay closes, like deliveryDelayedAt. */
  deliveryDelayReason?: ShpDeliveryDelayReason | null
  /** Recorded from a supplier's tracking while the shop was set to "record
   *  only" (lib/despatch-observer.ts): no customer email that can follow from
   *  this parcel is sent. Cleared by sending its dispatch note by hand.
   *  Always set on a parcel read from the database; optional so a parcel built
   *  by hand (a preview, a test) reads as not quiet. */
  quietCustomerEmails?: boolean
  /** Where the courier's own tracking says the parcel has got to, in the
   *  courier's own words. What that MEANS is a per-courier setting, applied at
   *  read time so correcting it fixes parcels already recorded. */
  trackingStage: string | null
  /** When the stage last changed, as against when it was last looked at. */
  trackingStageAt: Date | null
  trackingCheckedAt: Date | null
  /** When the courier said it arrived. Not the same as the order being
   *  complete: another parcel may still be out. */
  deliveredAt: Date | null
  /** When the customer was told this parcel had arrived (migration 085), or
   *  that the whole order had. Set once by claimDeliveredNotifications and
   *  never cleared. Optional so a parcel built by hand reads as untold. */
  deliveredNotifiedAt?: Date | null
  /** When staff last took this parcel back to "not delivered" (migration
   *  088). A courier's "delivered" from before then is the old drop and is
   *  not stamped again. Optional so a parcel built by hand reads as never. */
  deliveryReopenedAt?: Date | null
  /** The code out of a courier's follow-my-parcel link, where they issue one.
   *  A session key rather than an identifier: it unlocks the window, the stop
   *  number and the driver, and cannot be derived from a parcel number. */
  trackingShortCode: string | null
  /** The courier's scan history in their own words, newest first. */
  trackingEvents: TrackingEvent[]
  /** What the courier's page says about the delivery itself: depot and phone,
   *  load, estimated arrival (migration 090). Optional so a parcel built by
   *  hand reads as nothing known. */
  carrierDetails?: CarrierDetails | null
  /** The courier's reference for the whole delivery, where it has been asked
   *  (migration 074). */
  consignmentNumber: string | null
  /** Every box this parcel is travelling as, with what each one's own tracking
   *  says. Null until the courier has been asked; a list of one is the ordinary
   *  case. See lib/consignment-parcels.ts. */
  consignmentParcels: ConsignmentParcel[] | null
  /** Follow-my-parcel codes saved while DPD would not say which box they
   *  open, waiting for the tracking check to place them (migration 078). */
  pendingParcelLinks: string[]
  /** The delivery day the courier's own tracking last booked, 'YYYY-MM-DD'
   *  (migration 079). deliveryDate follows it while the two are equal. */
  courierDay: string | null
  /** The window the van is working to TODAY, as against the slot the shop was
   *  promised at booking. The two disagree often enough to keep both. */
  deliveryWindowFrom: Date | null
  deliveryWindowTo: Date | null
  /** This parcel's place on the round, and how far along the driver is. */
  stopNumber: number | null
  stopsCompleted: number | null
  stopsTotal: number | null
  /** The courier's own estimate in minutes, kept as minutes because it decays
   *  from the moment it was read. */
  minutesToStop: number | null
  /** The driver's first name, as the courier prints it. */
  driverName: string | null
  /** The courier's own "on a van today", where they report one. Null means
   *  they do not, and the stage settings decide. */
  carrierOutForDelivery: boolean | null
  /** Ids off the courier's tracking page, needed to ask where the crew is. The
   *  route is the day's ROUND rather than this parcel, so it changes daily. */
  trackingClientId: string | null
  trackingRouteId: string | null
  /** The courier's own sentence about how far off the crew is. Shown as they
   *  wrote it - their sentence and their drop numbers have disagreed. */
  crewLine: string | null
  /** Drops left before this one, read out of that sentence. Null means it could
   *  not be read, which is never treated as "you are next". */
  dropsAway: number | null
  /** Last known position of the van, in the courier's own digits. */
  vehicleLat: string | null
  vehicleLng: string | null
  vehicleHeading: number | null
  /** When the VAN reported that position, as against when WE last read one.
   *  Two clocks, and the customer is told the first. */
  vehicleFixedAt: Date | null
  vehiclePolledAt: Date | null
  /** Where the courier's page says the van is heading - their pin, not our
   *  address, so the map agrees with the crew rather than with the postcode. */
  destinationLat: string | null
  destinationLng: string | null
  /** Proof of delivery: the name the courier printed, when they said it was
   *  signed, and OUR copy of their signature image. */
  signedBy: string | null
  signedAt: Date | null
  signatureUrl: string | null
  signatureKey: string | null
  /** OUR copy of the courier's photograph of the delivery, where they took
   *  one. Kept apart from the signature: a delivery can come with both. */
  deliveryPhotoUrl: string | null
  deliveryPhotoKey: string | null
  notes: string | null
  createdAt: Date
  updatedAt: Date
}

export type ShpShipmentItem = { id: string; shipmentId: string; orderItemId: string; quantity: number }

export type ShpShipmentWithItems = ShpShipment & { items: ShpShipmentItem[] }

// One order line's dispatch position. dispatchedQty is always summed from
// shp_shipment_items - there is no counter column on the order line - and
// outstandingQty is what is still owed to the customer once refunded and
// cancelled units are taken off. See outstandingUnits in lib/order-requests.ts
// for the arithmetic, which is shared with the dispatch cap so the screen that
// offers units and the endpoint that accepts them cannot disagree.
export type ShpOrderItemDispatch = {
  orderItemId: string
  productName: string
  quantity: number
  refundedQty: number
  dispatchedQty: number
  /**
   * Units of this line an approved cancellation has taken off the order,
   * summed from shp_order_request_items - again no counter column. Zero on
   * every order that has never had a part-cancellation, which is every order
   * placed before customers could ask for one.
   */
  cancelledQty: number
  outstandingQty: number
}

// Derived display state for a whole order. Deliberately NOT an order status:
// the ShpOrderStatus list is fixed, and dispatch progress is worked out from
// the lines every time it is shown.
export type ShpOrderDispatchSummary = {
  orderId: string
  lines: ShpOrderItemDispatch[]
  // Every dispatchable unit has gone out. False when there is nothing to
  // dispatch at all (a fully refunded or empty order).
  fullyDispatched: boolean
  // Something has gone out, but not everything.
  partiallyDispatched: boolean
}

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------
//
// Every one of these is a SNAPSHOT taken at the moment of issue and stored as
// JSONB on shp_invoices - never a live read of the order, the settings or the
// catalogue. An invoice is the paperwork for what was charged on a given day,
// so a product renamed next month, a business that moves, or a VAT number typed
// in later must all leave already-issued invoices exactly as they were.

/** Who issued it, as the settings read on the day. */
export type ShpInvoiceSeller = {
  name: string
  addressLines: string[]
  vatNumber: string
  companyNumber: string
  email: string
  phone: string
  /** The site's own name and logo, so the document can head itself without
   *  every block reaching for core config at render time. */
  siteName: string
  siteUrl: string
  logoUrl: string | null
}

/** Who it is for. Addresses are already rendered to lines - the invoice does not
 *  re-format an address that may have been captured under different rules. */
export type ShpInvoiceCustomer = {
  name: string
  company: string
  /** The customer's own reference for the order, frozen as it read on the day
   *  the document was raised. Empty string on a shop that does not ask for one,
   *  and on every invoice issued before the field existed. */
  reference: string
  email: string
  phone: string
  billingAddress: string[]
  shippingAddress: string[]
}

/** One charged line. Money is held as decimal strings, as everywhere else in
 *  the module, and net/tax/gross are all three stored rather than derived, so no
 *  reader has to know which way the shop's tax mode ran. */
export type ShpInvoiceLine = {
  name: string
  sku: string | null
  quantity: number
  /** Per unit, exactly as charged (gross on an INCLUSIVE shop, net on an
   *  EXCLUSIVE one) - the figure the customer recognises from the checkout. */
  unitPrice: string
  /** Quantity times unit price, before any order-level discount. This is the
   *  figure that belongs in the line's money column: a line that showed its
   *  share of a basket-wide coupon would not equal its own arithmetic. */
  lineTotal: string
  taxRatePercent: string
  /** The line's share AFTER any order-level discount, which is what was
   *  actually taxed. These three are what tie to the tax summary and the
   *  totals; `lineTotal` above is what ties to the line's own sum. */
  net: string
  tax: string
  gross: string
  /** Personalisation and options as they were recorded on the order line. */
  detail: { label: string; value: string }[]
  /** Named slices of this line's own money that are a separate CHARGE rather
   *  than part of what the goods cost - a delivery service, say. Already inside
   *  `lineTotal`, so this never adds a penny: it only says what some of the
   *  penn'orth already there was for, which is what lets the totals block print
   *  "Subtotal / Delivery / Total" instead of folding a delivery charge into
   *  the goods and then swearing on the same document that delivery was free.
   *
   *  These are LINE totals, clamped - not the per-unit unclamped figures that
   *  sit on the order line's own meta (see CartLineCharge). Absent on every
   *  invoice raised before this was recorded, which reads exactly as it always
   *  did: no charge rows, and the delivery row is the carriage rate alone. */
  charges?: ShpInvoiceLineCharge[] | null
  /** Which order line this came from, so a credit note can find the invoice line
   *  a refund is against without matching on name. Optional: invoices raised
   *  before credit notes existed do not carry it, and those fall back to
   *  position (see lib/credit-note-tax.ts). */
  orderItemId?: string | null
}

/** One named slice of a line's money - see ShpInvoiceLine.charges. Money as a
 *  string, like every other figure on the document. */
export type ShpInvoiceLineCharge = { label: string; amount: string }

/** Net, tax and gross at one rate. The part an accountant actually reads, and
 *  what a bookkeeping module needs to file a return - which is why it is stored
 *  rather than worked out again downstream. */
export type ShpInvoiceTaxRow = {
  ratePercent: string
  net: string
  tax: string
  gross: string
}

/** One thing on a document, as a set of books wants it: what it was, and the
 *  money on it at one rate.
 *
 *  Handed over the bookkeeping seam so an entry reads as the list of what was
 *  actually sold rather than one lump per VAT rate. Delivery and any rounding
 *  penny arrive as items of their own, so these rows sum EXACTLY to
 *  `taxBreakdown` - an entry built from them cannot end up disagreeing with the
 *  invoice it came from, which is the only thing that makes them safe to file. */
export type ShpLedgerItem = {
  description: string
  ratePercent: string
  net: string
  tax: string
  gross: string
}

/** Headings and small print as they stood in settings on the day. */
export type ShpInvoiceWording = {
  heading: string
  intro: string
  taxLabel: string
  paymentDetails: string
  terms: string
  footer: string
  /** What the shop calls the customer's own reference, as settings read on the
   *  day the document was raised - "Purchase order number", "Job reference".
   *  Snapshotted with the rest of the wording so a document keeps the words it
   *  was issued in. Absent on anything raised before the field existed, where
   *  the document block falls back to its own default. */
  customerReferenceLabel?: string
  /** What stands under the total on a credit note, where "Paid in full" stands
   *  on an invoice. Only ever set on a credit note's own snapshot; absent on
   *  every invoice, and on any credit note raised before it existed. */
  creditWording?: string
  /** The same slot on a proforma, which has two answers rather than one: the
   *  money has either arrived or it has not, and the document is read in both
   *  states. Only ever set on a proforma. */
  proformaWording?: string
  /** The "this is not a VAT invoice" line, so the written blocks on a proforma
   *  layout can reach it as {{PROFORMA_NOTICE}}. Only ever set on a proforma. */
  proformaNotice?: string
}

/** What one registered bookkeeping sink made of this invoice. */
export type ShpInvoiceSinkResult = {
  id: string
  ok: boolean
  /** What the sink did with it, in words an owner can read ("Recorded as
   *  income", "VAT period already filed"). */
  message: string
  at: string
}

export type ShpInvoiceStatus = 'ISSUED' | 'VOID'

export type ShpInvoice = {
  id: string
  orderId: string
  /** The order's number as it stood when the invoice was raised. */
  orderNumber: string
  invoiceNumber: string
  status: ShpInvoiceStatus
  issuedAt: Date
  /** yyyy-mm-dd. The date the VAT belongs to: when the order was paid where
   *  that is known, the issue date otherwise. */
  taxPointDate: string
  dueDate: string | null
  currency: string
  currencySymbol: string
  taxMode: 'INCLUSIVE' | 'EXCLUSIVE'
  subtotal: string
  discountAmount: string
  shippingAmount: string
  taxAmount: string
  total: string
  seller: ShpInvoiceSeller
  customer: ShpInvoiceCustomer
  lines: ShpInvoiceLine[]
  taxBreakdown: ShpInvoiceTaxRow[]
  wording: ShpInvoiceWording
  issuedBy: 'AUTO' | 'MANUAL'
  issueTrigger: string | null
  createdByUserId: string | null
  sinkResults: ShpInvoiceSinkResult[]
  // The four below are OPTIONAL, and not out of laziness. This type is also the
  // shape other documents are presented in so the same six blocks can draw
  // them - the proforma, a credit note, a quote from another module entirely -
  // and none of those is an invoice that could ever be amended or superseded.
  // Requiring them would make every one of those constructions carry four
  // fields it has no meaning for. A row read out of shp_invoices always has
  // them (see mapInvoice).
  /** Corrections to the billing ADDRESS printed on the document, newest last.
   *  See ShpInvoiceCustomerAmendment. Empty on nearly every invoice. */
  customerAmendments?: ShpInvoiceCustomerAmendment[]
  /** Set when this invoice has been credited in full and replaced, because the
   *  company being billed changed. It stays ISSUED - see
   *  lib/invoice-reissue.ts. */
  supersededAt?: Date | null
  supersededByInvoiceId?: string | null
  supersedeReason?: string | null
  voidedAt: Date | null
  voidReason: string | null
  /** The paid charge (a redelivery fee) this invoice is for, raised on its own
   *  and never folded into the order's invoice. Null or absent on the order's
   *  own invoice. See lib/charge-invoice.ts. */
  orderChargeId?: string | null
  createdAt: Date
  updatedAt: Date
}

/** One correction to an address on an issued invoice - the billing address,
 *  or the delivery address printed beside it.
 *
 *  Only ever an address. A change of NAME is a change of the party being
 *  billed, which is credited and reissued rather than edited - see
 *  lib/customer-billing.ts for where that line is drawn and why.
 *
 *  `was` is what the document said before the correction, so the trail survives
 *  the edit: an invoice whose address has been corrected can still say what was
 *  sent out on the day. */
export type ShpInvoiceCustomerAmendment = {
  /** ISO timestamp. A string rather than a Date: it lives inside JSONB, and a
   *  Date would come back as one on the way in and a string on the way out. */
  at: string
  /** 'CUSTOMER' where the buyer corrected it from their own order page. */
  by: 'CUSTOMER' | 'STAFF'
  /** 'shippingAddress' only by staff so far: a delivery address on a raised
   *  invoice corrected by hand (e.g. a county a lookup left behind). */
  field: 'billingAddress' | 'shippingAddress'
  was: string[]
  now: string[]
}

// A credit note: the document that undoes an invoice, in whole or in part.
//
// Same snapshot shape as an invoice on purpose - seller, customer, lines, tax
// breakdown and wording are all the invoice's types - because both documents are
// drawn by the same six blocks on the same `shopInvoice` layout. An owner styles
// their invoice once and the credit note matches it.
//
// Every money figure is a POSITIVE magnitude. The document says what it is in
// its heading, which is how a credit note is written and what a customer expects
// to read; a column of minus signs reads as a mistake. Negating is the job of
// whoever consumes it, which is what the books already do for a voided invoice.
export type ShpCreditNote = {
  id: string
  orderId: string
  orderNumber: string
  creditNoteNumber: string
  /** The invoice being credited. Null only if that invoice row has since been
   *  deleted - the number below is the snapshot that still prints. */
  invoiceId: string | null
  invoiceNumber: string
  /** The refund that caused it, where one did. */
  refundId: string | null
  issuedAt: Date
  /** yyyy-mm-dd. The tax point of the CREDIT - the day the money went back, not
   *  the day of the sale. */
  taxPointDate: string
  currency: string
  currencySymbol: string
  taxMode: 'INCLUSIVE' | 'EXCLUSIVE'
  subtotal: string
  shippingAmount: string
  taxAmount: string
  total: string
  seller: ShpInvoiceSeller
  customer: ShpInvoiceCustomer
  lines: ShpInvoiceLine[]
  taxBreakdown: ShpInvoiceTaxRow[]
  wording: ShpInvoiceWording
  reason: string | null
  /** The cancellation charge kept back from the refund behind this note, tax
   *  included, snapshotted when it was raised. "0.00" for none. Printed under
   *  the totals: it is why the lines credit less than they were sold at. */
  cancellationCharge: string
  issuedBy: 'AUTO' | 'MANUAL'
  createdByUserId: string | null
  sinkResults: ShpInvoiceSinkResult[]
  createdAt: Date
  updatedAt: Date
}

// A customer asking for an order to be called off or sent back. The asking and
// the doing are separate on purpose: approving a request is what calls the
// existing cancel or refund machinery, so a decline - or an approval whose
// refund then fails at the provider - still leaves an honest record of what was
// asked for. See lib/db/order-requests.ts.
/**
 * The three things a customer can ask for on an order they have already placed.
 *
 * DAMAGE is not a return and is deliberately not one. A return is somebody
 * deciding they do not want something; damage is the shop's problem, it needs
 * photographs rather than a collection, and it has to work on goods the shop
 * never takes back and long after any return window has shut.
 */
export type ShpOrderRequestType = 'CANCEL' | 'RETURN' | 'DAMAGE'
export type ShpOrderRequestStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'WITHDRAWN'

export type ShpOrderRequest = {
  id: string
  orderId: string
  memberId: string | null
  type: ShpOrderRequestType
  status: ShpOrderRequestStatus
  /** Code from SHP_REQUEST_REASONS, not free text. */
  reason: string
  customerNote: string | null
  /** Shown to the customer with the decision. */
  adminNote: string | null
  /**
   * What the shop is keeping back for collecting the goods, as a decimal string
   * (the money convention everywhere in this module). Null is "none recorded",
   * not zero: every request decided before the field existed carries null, and
   * a zero typed in deliberately is a different statement.
   */
  returnCharge: string | null
  /**
   * The replacement order sent out for this report, where one was. Null on
   * everything else, and on a damage report nobody has acted on yet.
   *
   * Joins the asking to the doing, so the trail reads end to end - photographs,
   * decision, part, parcel, delivery - on the queue and on the customer's own
   * order page alike.
   */
  replacementOrderId: string | null
  /** When the shop last asked for photographs on this issue report, and what it
   *  asked to see. Null until somebody asks (migration 081). */
  photosRequestedAt: Date | null
  photosRequestNote: string | null
  /** Core User id where staff raised this on the customer's behalf; null where
   *  the customer raised it themselves (migration 081). */
  raisedBy: string | null
  decidedAt: Date | null
  decidedBy: string | null
  createdAt: Date
  updatedAt: Date
}

/** Empty on a CANCEL: it covers the whole order, and "everything" is not a list. */
/** On a "something is missing" issue report, whether the whole item failed to
 *  turn up or only parts of it (migration 081). */
export type ShpMissingKind = 'WHOLE' | 'PARTS'

export type ShpOrderRequestItem = {
  id: string
  requestId: string
  orderItemId: string
  quantity: number
  /** Set on the lines of a "something is missing" report and null on every
   *  other line of every other request. */
  missing: ShpMissingKind | null
}

/**
 * A photograph on a damage report. `mediaId` is the core Media row it was saved
 * as; `url` is snapshotted beside it so the queue can show the picture without
 * reaching into core, and still has something to show if the library row is
 * tidied away underneath it.
 */
export type ShpOrderRequestPhoto = {
  id: string
  requestId: string
  mediaId: string | null
  url: string
  /** Core User id where staff added it from the queue; null where the customer
   *  sent it (migration 081). */
  addedBy: string | null
  createdAt: Date
}

export type ShpOrderRequestWithItems = ShpOrderRequest & {
  items: ShpOrderRequestItem[]
  /** Empty on everything but a damage report. */
  photos: ShpOrderRequestPhoto[]
}

export type ShpOrderNote = {
  id: string
  orderId: string
  content: string
  isInternal: boolean
  createdBy: string | null
  createdAt: Date
}

export type ShpOrderEmail = { id: string; orderId: string; subject: string; to: string; sentAt: Date; trigger: string }

export type ShpSavedAddress = {
  id: string
  memberId: string
  label: string | null
  isDefault: boolean
  address: ShpAddress
  createdAt: Date
  updatedAt: Date
}

// One line of a signed-in shopper's saved basket. Deliberately the same shape
// the browser keeps in localStorage (see components/public/cart.ts): the server
// stores the shopping list verbatim and reads nothing out of `meta`, so a
// companion module that puts its own state on a line gets it back untouched on
// the shopper's other device.
export type ShpMemberCartLine = {
  productId: string
  quantity: number
  lineId?: string
  meta?: Record<string, unknown>
}

export type ShpMemberCart = {
  memberId: string
  lines: ShpMemberCartLine[]
  updatedAt: Date
}

/** The same basket, for a shopper who is not signed in. Keyed on the id in the
 *  shop's own basket cookie rather than on a person, and holding lines and
 *  nothing else - see migrations/026_guest_carts.sql. */
export type ShpGuestCart = {
  cartId: string
  lines: ShpMemberCartLine[]
  updatedAt: Date
}

export type ShpEmailTemplateTrigger =
  | 'ORDER_CONFIRMED' | 'STATUS_PROCESSING' | 'STATUS_PREPARING' | 'STATUS_SHIPPED' | 'STATUS_COMPLETED' | 'STATUS_CANCELLED'
  // Sent per shipment when only some of an order's lines have gone out.
  // STATUS_SHIPPED says the whole order is on its way, so it cannot stand in
  // for this one. See lib/shipment-email.ts.
  | 'PARTIAL_SHIPPED'
  // Sent per parcel when the courier says it has arrived but more of the order
  // is still to come (on its way, or not yet dispatched). ORDER_DELIVERED is
  // the one for the moment the last of it lands, and on a courier-finished
  // order it takes the place of STATUS_COMPLETED. See lib/delivered-email.ts.
  | 'PARTIAL_DELIVERED' | 'ORDER_DELIVERED'
  // Sent when a courier's delivery window is written onto a parcel that
  // already went out - "your delivery is confirmed for Tuesday, between 10:00
  // and 13:00". A second, later moment than the dispatch note, and the only
  // one most customers actually plan their day around.
  // See lib/delivery-slot-email.ts.
  | 'DELIVERY_SLOT_CONFIRMED'
  // The day on its own, written onto a parcel after it went out and before the
  // courier has a window for it. Sent again if the day moves; the window email
  // follows once there is one. See lib/delivery-slot-email.ts.
  | 'DELIVERY_DAY_BOOKED'
  // The courier moving a day it had already booked, and the customer been told,
  // to another day still to come: "Route1 have moved your delivery from Monday
  // to Tuesday". Sent in place of a second DELIVERY_DAY_BOOKED, which read as
  // a mistake. See lib/delivery-slot-email.ts.
  | 'DELIVERY_DAY_CHANGED'
  // Sent when the courier's tracking reports a failed attempt: it could not be
  // delivered, and here is how a new day gets booked - or, where staff have
  // said so, that the courier will be in touch. See lib/failed-delivery-email.ts.
  | 'DELIVERY_FAILED'
  // Delays the shop reports from the order screen: running late today (still
  // trying, a new day to follow if not); delayed, with the new day or with one
  // to follow; and that new day once it is known. See lib/delivery-delay-email.ts.
  | 'DELIVERY_RUNNING_LATE' | 'DELIVERY_DELAYED' | 'DELIVERY_NEW_DATE'
  // The same two, for a delivery the customer was not in for (migration 082):
  // rebooked, with the new day or with one to follow, and that day once known.
  // No apology - the van turned up.
  | 'DELIVERY_MISSED' | 'DELIVERY_MISSED_NEW_DATE'
  // Sent from the order screen when a parcel's courier needs the customer to
  // get in touch to arrange the delivery: their phone number, live chat and the
  // tracking number to quote. See lib/courier-contact-email.ts.
  | 'COURIER_CONTACT'
  // An extra charge on an order (a redelivery fee, say): raised - pay it or
  // cancel instead; paid; and the order cancelled with it kept back out of the
  // refund. ADMIN_CHARGE_UPDATE tells the owner which way the customer went.
  // See lib/order-charges.ts.
  | 'CHARGE_RAISED' | 'CHARGE_PAID' | 'CHARGE_ORDER_CANCELLED' | 'ADMIN_CHARGE_UPDATE'
  // Sent at checkout on a method nobody has been paid on yet (bank transfer,
  // cash): the order is placed, here is how to pay for it, and nothing moves
  // until it does. Every other method has ORDER_CONFIRMED doing that job
  // seconds later. See lib/order-placed-email.ts.
  | 'ORDER_PLACED_UNPAID'
  // Staff nudging a customer whose bank transfer or cash payment has not
  // arrived, from the order screen. See lib/payment-reminder.ts.
  | 'PAYMENT_REMINDER'
  // Only for a payment the shop clears by hand (bank transfer, cash): the one
  // email that says the money actually landed. On those orders it takes the
  // place of ORDER_CONFIRMED, which until now was doing double duty as both
  // "we have your order" and "we have your money". See lib/order-fulfillment.ts.
  | 'PAYMENT_RECEIVED'
  // The owner's own copy of the above. ADMIN_NEW_ORDER says money has arrived,
  // which on a manual method it has not, so the two are separate emails rather
  // than one with a branch in it.
  | 'ADMIN_NEW_ORDER_UNPAID'
  | 'ADMIN_NEW_ORDER' | 'LOW_STOCK' | 'BACK_IN_STOCK' | 'IMPORT_COMPLETE'
  // Cancel / return requests. See lib/order-request-actions.ts.
  | 'REQUEST_RECEIVED' | 'REQUEST_APPROVED' | 'REQUEST_DECLINED' | 'ADMIN_NEW_REQUEST'
  // Damage gets its own four rather than borrowing the three above, because
  // every sentence in them is wrong for it: nobody "approves" a broken table,
  // and an owner rewriting "we have your return request" must not find they
  // have reworded the apology as well. See lib/order-request-actions.ts.
  | 'DAMAGE_RECEIVED' | 'DAMAGE_RESOLVED' | 'DAMAGE_DECLINED' | 'ADMIN_NEW_DAMAGE'
  // Asking for photographs on an issue report once it is in, and telling the
  // shop when they arrive. See lib/issue-photo-actions.ts.
  | 'ISSUE_PHOTOS_REQUESTED' | 'ADMIN_ISSUE_PHOTOS_ADDED'
  // A replacement part, raised and then sent. Its own two rather than the order
  // wording, for the reason damage has its own four: a customer who has been
  // sent a gas lift did not place an order, is not paying for one, and being
  // told "thanks for your order, total £0.00" reads as a mistake on top of the
  // mistake they reported. See lib/replacements.ts and lib/shipment-email.ts.
  | 'REPLACEMENT_SENT' | 'REPLACEMENT_DISPATCHED' | 'REPLACEMENT_DELIVERED'
  // Tracking that did not exist when the parcel went out. A courier that
  // collects in the morning and issues the number that afternoon has already
  // had its dispatch note sent, saying the goods have left and carrying no way
  // of following them. See lib/tracking-added-email.ts.
  | 'TRACKING_ADDED' | 'REPLACEMENT_TRACKING_ADDED'
  // Staff corrected where the order is going and ticked "email the customer".
  // See lib/address-updated-email.ts.
  | 'ADDRESS_UPDATED'
  // The credit note raised when a refund goes through. See lib/credit-notes.ts.
  | 'CREDIT_NOTE_ISSUED'
  // The pair of documents raised when the company an invoice is made out to
  // changes: the credit note that undoes the old one and the invoice that
  // replaces it. One email rather than two, because they are one event and a
  // customer who gets a bare "credit note issued" thinks their money is coming
  // back. See lib/invoice-reissue.ts.
  | 'INVOICE_REISSUED'
// ShpEmailTemplate is gone: the shop's email copy lives in core's single email
// registry now (lib/email-templates.ts + the manifest's `emailTemplates` entry),
// edited in Settings > Emails alongside every other email the site sends. The
// trigger names above stay - they are the shop's own vocabulary at every call
// site and in the order email log.

export type ShpBackInStockSubscription = {
  id: string
  productId: string
  // The variation asked about, where the listing has them. Null for an alert on
  // the listing as a whole.
  variantProductId: string | null
  email: string
  memberId: string | null
  notifiedAt: Date | null
  createdAt: Date
}

// One question a shopper asked about one product, and the answer they were sent
// (migration 056). PENDING until somebody reads it; ANSWERED once the email has
// actually gone; REJECTED for the ones deliberately left unanswered.
export type ShpProductQuestionStatus = 'PENDING' | 'ANSWERED' | 'REJECTED'
export type ShpProductQuestion = {
  id: string
  productId: string
  memberId: string | null
  askerName: string | null
  askerEmail: string
  question: string
  status: ShpProductQuestionStatus
  /** The answer exactly as it was emailed. Not kept in step with the FAQ entry
   *  it seeded - that one is the shop's to edit, this one is the record. */
  answer: string | null
  answeredAt: Date | null
  answeredById: string | null
  answeredByName: string | null
  /** When the answer went into the product's own FAQs. Null means it did not. */
  publishedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

// A question with the product it is about, which is the only way the admin queue
// ever wants one - a list of questions with no product names is unreadable.
export type ShpProductQuestionWithProduct = ShpProductQuestion & {
  productName: string
  productSlug: string
}

export type ShpImportStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED'
export type ShpImportJob = {
  id: string
  status: ShpImportStatus
  filename: string
  totalRows: number
  processedRows: number
  createdCount: number
  updatedCount: number
  skippedCount: number
  errors: Array<{ row: number; reason: string }> | null
  columnMap: Record<string, string> | null
  createdBy: string
  startedAt: Date | null
  completedAt: Date | null
  createdAt: Date
}
