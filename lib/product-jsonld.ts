// The Product structured data one product page publishes.
//
// Pulled out of ShopProductDetail.rsc.tsx and made pure so it can be exercised
// on its own: this is the markup search engines and shopping assistants read to
// decide whether to put the shop in front of somebody, and until it was testable
// the only way to check a change to it was to deploy and paste a URL into a
// validator.
//
// Everything here is data the page itself already shows. Nothing is invented and
// nothing is inferred: a fact the caller does not hand over is a property that is
// not published, because a wrong claim in structured data is worse than a missing
// one - it is a mis-price, a delivery promise the shop will not keep, or a star
// rating nobody left.

/** Where a fact came from is the caller's business. All strings, all optional. */
export type ShopProductIdentifiers = {
  /** The make. Not the shop's own name unless the shop really is the brand. */
  brand?: string | null
  /** A real GTIN - EAN, UPC, ISBN. Already validated by whoever supplies it. */
  gtin?: string | null
  /** Manufacturer's part number. */
  mpn?: string | null
  /**
   * One of schema.org's OfferItemCondition names - "NewCondition",
   * "UsedContition" and friends - WITHOUT the schema.org prefix, which this
   * file adds. Null where the shop has not said, and then nothing is published:
   * "new" is the overwhelmingly common answer and still not ours to assume on
   * a shop that might be selling reclaimed furniture.
   */
  condition?: string | null
}

/** One delivery service the product can actually be bought with. The shape the
 *  `shop.product-delivery-timing` extension point hands back, already converted
 *  to the side of tax the page prints on. */
export type ShopShippingOption = {
  label: string
  description?: string | null
  /** Decimal-major-units string, e.g. "4.95". "0.00" is free and is published
   *  as such - a free delivery service is the most quotable fact on the page. */
  price: string
  handlingDays: number
  transitDays: number
}

export type ShopProductRating = {
  /** Mean score, already rounded to however many places the caller wants shown. */
  value: string
  /** How many reviews it is the mean of. Never published as zero: schema.org
   *  reads a ratingCount of nought as a rating nobody gave. */
  count: number
  /** Top of the scale. Five on this shop; said out loud rather than assumed. */
  best: number
}

export type ShopProductJsonLdInput = {
  name: string
  description?: string | undefined
  /** Every photograph, absolute. */
  images: string[]
  /** The product's own canonical address, absolute. Null where the caller could
   *  not work one out, and then no `url` or `@id` is published. */
  url?: string | null
  sku?: string | null
  currency: string
  /** A schema.org availability URL, already chosen by the caller. */
  availability: string

  /** A product with one price. Mutually exclusive with the three below. */
  price?: string | null
  /** A listing whose combinations carry the money: the cheapest, the dearest,
   *  and how many there are. `highPrice` and `offerCount` are optional because
   *  the module that prices the combinations may be older than this field. */
  lowPrice?: string | null
  highPrice?: string | null
  offerCount?: number | null

  /** The "was" figure, where the page is showing one. */
  strikethrough?: string | null
  /** A shop that will not quote its prices publishes none of them here either. */
  hidePrices?: boolean

  identifiers?: ShopProductIdentifiers | null
  shipping?: ShopShippingOption[] | null
  /** ISO 3166 alpha-2 for the country the delivery services above cover. */
  shippingCountry?: string | null
  rating?: ShopProductRating | null
  /**
   * The owner's wording for why this one cannot be sent back, set ONLY on a
   * product that is genuinely non-returnable. A returnable product carries
   * nothing here on purpose: how long the window is and who pays the postage
   * are the shop-wide facts published on the organisation record, and restating
   * a half-remembered version of them on every offer is how the two drift apart.
   */
  nonReturnableNote?: string | null

  /**
   * The combinations a listing comes in, where a companion module says what
   * they are. Present and non-empty turns the block into a schema.org
   * ProductGroup with one `hasVariant` entry per member; absent, null or empty
   * leaves it the plain Product it has always been, byte for byte.
   */
  variantGroup?: ShopVariantGroupInput | null
}

/** One combination, already priced on the side of tax the markup publishes and
 *  already capped by the caller. */
export type ShopProductVariantInput = {
  /** Its full name - the listing's, plus what was picked. */
  name: string
  /** What it answers, one entry per option, in display order. */
  choices: Array<{ option: string; value: string }>
  /** Its own canonical address, absolute. */
  url?: string | null
  sku?: string | null
  /** Its photographs, absolute. The caller falls back to the listing's own
   *  where it has none, since a variant with no image is one Google refuses. */
  images: string[]
  /** Decimal-major-units string. Ignored where the shop hides its prices. */
  price?: string | null
  strikethrough?: string | null
  /** A schema.org availability URL. */
  availability: string
  /** Its own barcode and part number. Brand and condition are published on the
   *  group and only repeated here where this combination's differ. */
  identifiers?: ShopProductIdentifiers | null
}

export type ShopVariantGroupInput = {
  /** The id the group is known by - the same value a product feed sends as
   *  `item_group_id`, so a channel can join the two. */
  groupId: string
  /** Every option the listing asks about, in display order. */
  options: string[]
  variants: ShopProductVariantInput[]
}

const SCHEMA = 'https://schema.org'

/**
 * The schema.org properties a variant option can be published as, and the
 * words in an option's NAME that claim each one.
 *
 * Only the properties Google's product-variant rules recognise in `variesBy`.
 * Anything else ("Arms", "Headrest", "Back Height") is still published, as an
 * `additionalProperty` name/value pair on each variant - which is what an
 * assistant reads to answer "does it come with arms?" - and is simply not
 * listed in `variesBy`, where an unrecognised value would draw a warning and
 * tell nobody anything.
 *
 * Whole words only, so "Colourway" and "Sizeable" claim nothing, and each
 * property is claimed by the FIRST option (in display order) that asks for it:
 * a listing with "Seat Colour" and "Back Colour" publishes the seat as `color`
 * and the back as an additional property, rather than two `color` values on one
 * product that no reader could tell apart.
 */
const VARIANT_PROPERTIES: Array<{ property: string; words: RegExp }> = [
  { property: 'color', words: /\b(colou?rs?)\b/i },
  { property: 'size', words: /\b(sizes?)\b/i },
  { property: 'material', words: /\b(materials?)\b/i },
  { property: 'pattern', words: /\b(patterns?)\b/i },
]

/** Which option names map onto which schema.org property. Options absent from
 *  the map are published as additional properties. */
export function variantPropertiesFor(options: string[]): Map<string, string> {
  const out = new Map<string, string>()
  const claimed = new Set<string>()
  for (const option of options) {
    if (out.has(option)) continue
    const match = VARIANT_PROPERTIES.find((p) => !claimed.has(p.property) && p.words.test(option))
    if (!match) continue
    out.set(option, match.property)
    claimed.add(match.property)
  }
  return out
}

function quantitative(days: number): Record<string, unknown> {
  // minValue and maxValue both, and equal. Google requires a range and reads a
  // bare `value` as no answer at all, so a single honest count is published as
  // the range it is rather than dropped.
  const value = Math.max(0, Math.round(days))
  return { '@type': 'QuantitativeValue', minValue: value, maxValue: value, unitCode: 'DAY' }
}

/** One delivery service as an OfferShippingDetails. */
function shippingDetails(
  option: ShopShippingOption,
  currency: string,
  country: string | null | undefined,
): Record<string, unknown> {
  const description = option.description?.trim()
  return {
    '@type': 'OfferShippingDetails',
    name: option.label,
    ...(description ? { description } : {}),
    shippingRate: { '@type': 'MonetaryAmount', value: option.price, currency },
    // Omitted rather than guessed. A DefinedRegion naming the wrong country is a
    // delivery promise to people the shop will not ship to.
    ...(country ? { shippingDestination: { '@type': 'DefinedRegion', addressCountry: country } } : {}),
    deliveryTime: {
      '@type': 'ShippingDeliveryTime',
      handlingTime: quantitative(option.handlingDays),
      transitTime: quantitative(option.transitDays),
    },
  }
}

/**
 * The return policy for a product that cannot go back.
 *
 * Only ever this one shape. A returnable product is covered by the organisation
 * record's policy, and a shop that has not written one publishes nothing -
 * which is the honest answer, and the one that sends an owner to fill the
 * setting in rather than leaving them believing a default they never chose.
 */
function returnPolicy(note: string): Record<string, unknown> {
  return {
    '@type': 'MerchantReturnPolicy',
    returnPolicyCategory: `${SCHEMA}/MerchantReturnNotPermitted`,
    description: note,
  }
}

function identifierProps(identifiers: ShopProductIdentifiers | null | undefined): Record<string, unknown> {
  if (!identifiers) return {}
  const out: Record<string, unknown> = {}
  const brand = identifiers.brand?.trim()
  const gtin = identifiers.gtin?.trim()
  const mpn = identifiers.mpn?.trim()
  const condition = identifiers.condition?.trim()
  // Brand is an object, not a string. Both parse, and every reference example
  // and every validator output uses the object - which is what an owner will be
  // comparing their markup against when they check it.
  if (brand) out.brand = { '@type': 'Brand', name: brand }
  if (gtin) out.gtin = gtin
  if (mpn) out.mpn = mpn
  if (condition) out.itemCondition = `${SCHEMA}/${condition}`
  return out
}

/**
 * The whole Product block, or null when there is not enough to say - which is a
 * product with no name, and nothing else.
 */
export function buildProductJsonLd(input: ShopProductJsonLdInput): Record<string, unknown> | null {
  const name = input.name?.trim()
  if (!name) return null

  const hidePrices = input.hidePrices === true
  const strikethrough = !hidePrices && input.strikethrough
    ? {
        priceSpecification: {
          '@type': 'UnitPriceSpecification',
          priceType: `${SCHEMA}/StrikethroughPrice`,
          price: input.strikethrough,
          priceCurrency: input.currency,
        },
      }
    : {}

  // Shipping and the return policy survive a shop that withholds its prices:
  // "free, three to five days, cannot be sent back" says nothing about what the
  // thing costs, and it is the half of an offer a shopper most needs.
  const options = input.shipping ?? []
  const shipping = options.length
    ? { shippingDetails: options.map((o) => shippingDetails(o, input.currency, input.shippingCountry)) }
    : {}
  const returns = input.nonReturnableNote?.trim()
    ? { hasMerchantReturnPolicy: returnPolicy(input.nonReturnableNote.trim()) }
    : {}
  const offerUrl = input.url ? { url: input.url } : {}

  const varies = input.lowPrice != null
  const money = hidePrices
    ? {}
    : varies
      ? {
          lowPrice: input.lowPrice,
          // Published only where the module pricing the combinations actually
          // knows them. A highPrice equal to the lowPrice would say the listing
          // has one price, which is the one thing it does not have.
          ...(input.highPrice && input.highPrice !== input.lowPrice ? { highPrice: input.highPrice } : {}),
          ...(input.offerCount && input.offerCount > 0 ? { offerCount: input.offerCount } : {}),
          priceCurrency: input.currency,
        }
      : { price: input.price, priceCurrency: input.currency }

  const offers = {
    '@type': varies ? 'AggregateOffer' : 'Offer',
    ...money,
    availability: input.availability,
    ...offerUrl,
    ...strikethrough,
    ...shipping,
    ...returns,
  }

  const rating = input.rating && input.rating.count > 0
    ? {
        aggregateRating: {
          '@type': 'AggregateRating',
          ratingValue: input.rating.value,
          reviewCount: input.rating.count,
          bestRating: input.rating.best,
          worstRating: 1,
        },
      }
    : {}

  const description = input.description?.trim()
  const group = input.variantGroup?.variants.length ? input.variantGroup : null
  return {
    '@context': SCHEMA,
    '@type': group ? 'ProductGroup' : 'Product',
    ...(input.url ? { '@id': `${input.url}#product` } : {}),
    name,
    ...(description ? { description } : {}),
    ...(input.images.length ? { image: input.images } : {}),
    ...(input.sku?.trim() ? { sku: input.sku.trim() } : {}),
    ...identifierProps(input.identifiers),
    // A group has no address of its own and no price of its own. Google's
    // product-variant rules say so outright for sites where every combination
    // has its own URL - which is this one, the sitemap lists them - and every
    // example there puts the offers on the variants alone. The money and the
    // address move down onto each variant; the plain Product keeps both.
    ...(input.url && !group ? { url: input.url } : {}),
    ...rating,
    ...(group ? variantGroupProps(group, input, offers) : { offers }),
  }
}

/** productGroupID, variesBy and hasVariant for a listing with combinations. */
function variantGroupProps(
  group: ShopVariantGroupInput,
  input: ShopProductJsonLdInput,
  listingOffer: Record<string, unknown>,
): Record<string, unknown> {
  const properties = variantPropertiesFor(group.options)
  const variesBy = [...new Set(properties.values())].map((p) => `${SCHEMA}/${p}`)
  const groupIdentifiers = identifierProps(input.identifiers)
  const hidePrices = input.hidePrices === true

  // Delivery services and the return policy are the listing's, identical on
  // every combination. Written out in full once, on the first variant's offer,
  // each with an @id, and every other offer points at that @id - the pattern
  // Google's own variant examples use. A hundred copies of three delivery
  // services would be most of the page's markup and say nothing new.
  const shippingNodes = Array.isArray(listingOffer.shippingDetails)
    ? (listingOffer.shippingDetails as Array<Record<string, unknown>>)
    : []
  const returnNode = listingOffer.hasMerchantReturnPolicy as Record<string, unknown> | undefined
  const anchor = input.url ? `${input.url}#` : '#'
  const shippingIds = shippingNodes.map((_, i) => `${anchor}shipping-${i + 1}`)
  const returnId = `${anchor}returns`
  const sharedOfferProps = (first: boolean): Record<string, unknown> => ({
    ...(shippingNodes.length
      ? {
          shippingDetails: first
            ? shippingNodes.map((node, i) => ({ '@id': shippingIds[i], ...node }))
            : shippingIds.map((id) => ({ '@id': id })),
        }
      : {}),
    ...(returnNode
      ? { hasMerchantReturnPolicy: first ? { '@id': returnId, ...returnNode } : { '@id': returnId } }
      : {}),
  })

  const hasVariant = group.variants.map((variant, index) => {
    const named: Record<string, string> = {}
    const additional: Array<Record<string, unknown>> = []
    for (const choice of variant.choices) {
      const property = properties.get(choice.option)
      if (property && !(property in named)) named[property] = choice.value
      else additional.push({ '@type': 'PropertyValue', name: choice.option, value: choice.value })
    }

    // Brand and condition live on the group and are repeated here only where
    // this combination says something different - the same make on every one
    // of a hundred and sixty rows is weight, not information.
    const ownIdentifiers = identifierProps(variant.identifiers)
    for (const key of ['brand', 'itemCondition'] as const) {
      if (JSON.stringify(ownIdentifiers[key]) === JSON.stringify(groupIdentifiers[key])) delete ownIdentifiers[key]
    }

    const strikethrough = !hidePrices && variant.strikethrough
      ? {
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            priceType: `${SCHEMA}/StrikethroughPrice`,
            price: variant.strikethrough,
            priceCurrency: input.currency,
          },
        }
      : {}

    return {
      '@type': 'Product',
      ...(variant.url ? { '@id': `${variant.url}#product` } : {}),
      name: variant.name,
      ...(variant.sku?.trim() ? { sku: variant.sku.trim() } : {}),
      ...ownIdentifiers,
      ...(variant.images.length ? { image: variant.images } : {}),
      ...named,
      ...(additional.length ? { additionalProperty: additional } : {}),
      inProductGroupWithID: group.groupId,
      ...(variant.url ? { url: variant.url } : {}),
      offers: {
        '@type': 'Offer',
        ...(hidePrices || !variant.price ? {} : { price: variant.price, priceCurrency: input.currency }),
        availability: variant.availability,
        ...(variant.url ? { url: variant.url } : {}),
        ...strikethrough,
        ...sharedOfferProps(index === 0),
      },
    }
  })

  return {
    productGroupID: group.groupId,
    ...(variesBy.length ? { variesBy } : {}),
    hasVariant,
  }
}

/**
 * How many combinations one product page publishes as ProductGroup variants.
 *
 * Each variant entry is roughly half a kilobyte of markup. A hundred is enough
 * to describe every combination of all but the very largest listings, and caps
 * those at about fifty kilobytes - against a page that already carries the
 * whole option matrix for its controls. Past it, the listing's options are
 * still all there in the variants that are published (every value of every
 * option very nearly always turns up somewhere in the first hundred), and each
 * combination still has its own page, its own markup and its own sitemap entry.
 */
export const MAX_VARIANTS_IN_MARKUP = 100

/**
 * Which combinations make the page: buyable ones first, then sold-out ones
 * (where the shop shows sold-out stock at all), each half in the listing's own
 * order, cut at the cap. Stable, so two renders of the same listing publish the
 * same document.
 */
export function capVariantMembers<T extends { inStock: boolean }>(
  members: T[],
  { hideOutOfStock, max = MAX_VARIANTS_IN_MARKUP }: { hideOutOfStock: boolean; max?: number },
): T[] {
  const inStock = members.filter((m) => m.inStock)
  const soldOut = hideOutOfStock ? [] : members.filter((m) => !m.inStock)
  return [...inStock, ...soldOut].slice(0, Math.max(0, max))
}
