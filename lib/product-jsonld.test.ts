import { describe, expect, it } from 'vitest'
import { buildProductJsonLd, capVariantMembers, variantPropertiesFor, type ShopProductJsonLdInput, type ShopProductVariantInput } from './product-jsonld'

const base: ShopProductJsonLdInput = {
  name: 'Eclipse Plus Task Chair',
  images: ['https://example.test/a.webp'],
  currency: 'GBP',
  availability: 'https://schema.org/InStock',
  price: '73.00',
}

const build = (over: Partial<ShopProductJsonLdInput> = {}) =>
  buildProductJsonLd({ ...base, ...over }) as Record<string, any>

describe('buildProductJsonLd', () => {
  it('is null without a name, and only then', () => {
    expect(buildProductJsonLd({ ...base, name: '  ' })).toBeNull()
    expect(buildProductJsonLd(base)).not.toBeNull()
  })

  it('publishes a plain Offer for a single-priced product', () => {
    const offers = build().offers
    expect(offers['@type']).toBe('Offer')
    expect(offers.price).toBe('73.00')
    expect(offers.priceCurrency).toBe('GBP')
    expect(offers.availability).toBe('https://schema.org/InStock')
  })

  it('anchors itself and its offer on the product url when it has one', () => {
    const out = build({ url: 'https://example.test/chair' })
    expect(out['@id']).toBe('https://example.test/chair#product')
    expect(out.url).toBe('https://example.test/chair')
    expect(out.offers.url).toBe('https://example.test/chair')
  })

  it('omits the url and the @id rather than inventing one', () => {
    const out = build({ url: null })
    expect(out['@id']).toBeUndefined()
    expect(out.url).toBeUndefined()
    expect(out.offers.url).toBeUndefined()
  })

  describe('identifiers', () => {
    it('publishes brand as an object and condition as a schema.org member', () => {
      const out = build({ identifiers: { brand: 'Dynamic', gtin: '5012345678900', mpn: 'KC0014', condition: 'NewCondition' } })
      expect(out.brand).toEqual({ '@type': 'Brand', name: 'Dynamic' })
      expect(out.gtin).toBe('5012345678900')
      expect(out.mpn).toBe('KC0014')
      expect(out.itemCondition).toBe('https://schema.org/NewCondition')
    })

    it('publishes nothing for a fact nobody supplied', () => {
      const out = build({ identifiers: { brand: null, gtin: '  ', mpn: undefined, condition: null } })
      for (const key of ['brand', 'gtin', 'mpn', 'itemCondition']) expect(out[key]).toBeUndefined()
    })
  })

  describe('a listing whose combinations carry the money', () => {
    it('publishes an AggregateOffer with the whole range', () => {
      const offers = build({ price: null, lowPrice: '73.00', highPrice: '156.00', offerCount: 536 }).offers
      expect(offers['@type']).toBe('AggregateOffer')
      expect(offers.lowPrice).toBe('73.00')
      expect(offers.highPrice).toBe('156.00')
      expect(offers.offerCount).toBe(536)
    })

    it('never claims a range of one figure', () => {
      const offers = build({ price: null, lowPrice: '73.00', highPrice: '73.00', offerCount: 0 }).offers
      expect(offers.highPrice).toBeUndefined()
      expect(offers.offerCount).toBeUndefined()
    })

    it('copes with a pricing module too old to know the top of the range', () => {
      const offers = build({ price: null, lowPrice: '73.00' }).offers
      expect(offers['@type']).toBe('AggregateOffer')
      expect(offers.lowPrice).toBe('73.00')
      expect(offers.highPrice).toBeUndefined()
    })
  })

  describe('delivery services', () => {
    const shipping = [
      { label: 'Flat-Pack', description: 'Delivered flat-pack', price: '0.00', handlingDays: 2, transitDays: 5 },
      { label: 'Installation', description: null, price: '37.95', handlingDays: 0, transitDays: 10 },
    ]

    it('publishes one OfferShippingDetails per service, free ones included', () => {
      const details = build({ shipping, shippingCountry: 'GB' }).offers.shippingDetails
      expect(details).toHaveLength(2)
      expect(details[0].name).toBe('Flat-Pack')
      expect(details[0].description).toBe('Delivered flat-pack')
      expect(details[0].shippingRate).toEqual({ '@type': 'MonetaryAmount', value: '0.00', currency: 'GBP' })
      expect(details[0].shippingDestination).toEqual({ '@type': 'DefinedRegion', addressCountry: 'GB' })
      expect(details[1].description).toBeUndefined()
    })

    it('states each count as the range Google insists on', () => {
      const time = build({ shipping }).offers.shippingDetails[0].deliveryTime
      expect(time.handlingTime).toEqual({ '@type': 'QuantitativeValue', minValue: 2, maxValue: 2, unitCode: 'DAY' })
      expect(time.transitTime).toEqual({ '@type': 'QuantitativeValue', minValue: 5, maxValue: 5, unitCode: 'DAY' })
    })

    it('omits the destination rather than guessing a country', () => {
      const details = build({ shipping, shippingCountry: null }).offers.shippingDetails
      expect(details[0].shippingDestination).toBeUndefined()
    })

    it('publishes nothing at all where no service was offered', () => {
      expect(build({ shipping: [] }).offers.shippingDetails).toBeUndefined()
    })
  })

  describe('returns', () => {
    it('publishes a refusal, with the shop’s own wording', () => {
      const policy = build({ nonReturnableNote: 'Made to order, so it cannot come back.' }).offers.hasMerchantReturnPolicy
      expect(policy.returnPolicyCategory).toBe('https://schema.org/MerchantReturnNotPermitted')
      expect(policy.description).toBe('Made to order, so it cannot come back.')
    })

    it('says nothing about a returnable product, leaving the organisation policy to it', () => {
      expect(build({ nonReturnableNote: null }).offers.hasMerchantReturnPolicy).toBeUndefined()
    })
  })

  describe('ratings', () => {
    it('publishes the average, the count and the scale', () => {
      const rating = build({ rating: { value: '4.4', count: 440, best: 5 } }).aggregateRating
      expect(rating).toEqual({
        '@type': 'AggregateRating',
        ratingValue: '4.4',
        reviewCount: 440,
        bestRating: 5,
        worstRating: 1,
      })
    })

    it('never publishes a rating nobody gave', () => {
      expect(build({ rating: { value: '0.0', count: 0, best: 5 } }).aggregateRating).toBeUndefined()
      expect(build({ rating: null }).aggregateRating).toBeUndefined()
    })
  })

  describe('a shop that withholds its prices', () => {
    const hidden = (over: Partial<ShopProductJsonLdInput> = {}) =>
      build({ hidePrices: true, strikethrough: '187.00', shipping: [
        { label: 'Flat-Pack', description: null, price: '0.00', handlingDays: 2, transitDays: 5 },
      ], nonReturnableNote: 'Bespoke.', ...over })

    it('publishes no figure and no comparison', () => {
      const offers = hidden().offers
      expect(offers.price).toBeUndefined()
      expect(offers.lowPrice).toBeUndefined()
      expect(offers.priceCurrency).toBeUndefined()
      expect(offers.priceSpecification).toBeUndefined()
    })

    it('still says how it arrives and whether it can come back', () => {
      const offers = hidden().offers
      expect(offers.availability).toBe('https://schema.org/InStock')
      expect(offers.shippingDetails).toHaveLength(1)
      expect(offers.hasMerchantReturnPolicy).toBeDefined()
    })

    it('hides the range on a variations listing too', () => {
      const offers = hidden({ price: null, lowPrice: '73.00', highPrice: '156.00', offerCount: 9 }).offers
      expect(offers['@type']).toBe('AggregateOffer')
      expect(offers.lowPrice).toBeUndefined()
      expect(offers.highPrice).toBeUndefined()
      expect(offers.offerCount).toBeUndefined()
    })
  })

  it('publishes the strikethrough a page is showing', () => {
    const spec = build({ strikethrough: '187.00' }).offers.priceSpecification
    expect(spec.priceType).toBe('https://schema.org/StrikethroughPrice')
    expect(spec.price).toBe('187.00')
    expect(spec.priceCurrency).toBe('GBP')
  })
})

describe('a listing published as a ProductGroup', () => {
  const variant = (over: Partial<ShopProductVariantInput> = {}): ShopProductVariantInput => ({
    name: 'Eclipse Plus Task Chair - Loop Arms, Black',
    choices: [
      { option: 'Arm Option', value: 'Loop Arms' },
      { option: 'Upholstery Colour', value: 'Black' },
      { option: 'Back Colour', value: 'Grey' },
    ],
    url: 'https://example.test/chair?arm-option=loop-arms&upholstery-colour=black&back-colour=grey',
    sku: 'EP-LA-BLK',
    images: ['https://example.test/loop-black.webp'],
    price: '151.20',
    availability: 'https://schema.org/InStock',
    ...over,
  })
  const grouped = (over: Partial<ShopProductJsonLdInput> = {}, variants = [variant()]) =>
    build({
      url: 'https://example.test/chair',
      price: null,
      lowPrice: '120.00',
      highPrice: '160.00',
      offerCount: 2,
      variantGroup: { groupId: 'prod_1', options: ['Arm Option', 'Upholstery Colour', 'Back Colour'], variants },
      ...over,
    })

  it('is a ProductGroup with an id, variesBy and its variants', () => {
    const out = grouped()
    expect(out['@type']).toBe('ProductGroup')
    expect(out['@id']).toBe('https://example.test/chair#product')
    expect(out.productGroupID).toBe('prod_1')
    expect(out.variesBy).toEqual(['https://schema.org/color'])
    expect(out.hasVariant).toHaveLength(1)
  })

  it('carries no url and no offers of its own - those live on the variants', () => {
    const out = grouped()
    expect(out.url).toBeUndefined()
    expect(out.offers).toBeUndefined()
  })

  it('publishes each variant as a Product with its own price, address and code', () => {
    const v = grouped().hasVariant[0]
    expect(v['@type']).toBe('Product')
    expect(v['@id']).toBe(`${variant().url}#product`)
    expect(v.name).toBe('Eclipse Plus Task Chair - Loop Arms, Black')
    expect(v.sku).toBe('EP-LA-BLK')
    expect(v.url).toBe(variant().url)
    expect(v.image).toEqual(['https://example.test/loop-black.webp'])
    expect(v.inProductGroupWithID).toBe('prod_1')
    expect(v.offers).toEqual({
      '@type': 'Offer',
      price: '151.20',
      priceCurrency: 'GBP',
      availability: 'https://schema.org/InStock',
      url: variant().url,
    })
  })

  it('maps the first colour option onto color and keeps the rest as additional properties', () => {
    const v = grouped().hasVariant[0]
    expect(v.color).toBe('Black')
    expect(v.additionalProperty).toEqual([
      { '@type': 'PropertyValue', name: 'Arm Option', value: 'Loop Arms' },
      { '@type': 'PropertyValue', name: 'Back Colour', value: 'Grey' },
    ])
  })

  it('omits variesBy when no option is one Google recognises', () => {
    const out = grouped(
      { variantGroup: { groupId: 'prod_1', options: ['Arm Option'], variants: [variant({ choices: [{ option: 'Arm Option', value: 'Loop Arms' }] })] } },
    )
    expect(out.variesBy).toBeUndefined()
    expect(out.hasVariant[0].additionalProperty).toEqual([{ '@type': 'PropertyValue', name: 'Arm Option', value: 'Loop Arms' }])
  })

  it('writes the delivery services out once and points every other offer at them', () => {
    const out = grouped(
      {
        shipping: [{ label: 'Standard', price: '0.00', handlingDays: 1, transitDays: 3 }],
        shippingCountry: 'GB',
        nonReturnableNote: 'Made to order.',
      },
      [variant(), variant({ url: 'https://example.test/chair?arm-option=no-arms' })],
    )
    const [first, second] = out.hasVariant
    expect(first.offers.shippingDetails[0]['@id']).toBe('https://example.test/chair#shipping-1')
    expect(first.offers.shippingDetails[0]['@type']).toBe('OfferShippingDetails')
    expect(first.offers.hasMerchantReturnPolicy).toMatchObject({ '@id': 'https://example.test/chair#returns', '@type': 'MerchantReturnPolicy' })
    expect(second.offers.shippingDetails).toEqual([{ '@id': 'https://example.test/chair#shipping-1' }])
    expect(second.offers.hasMerchantReturnPolicy).toEqual({ '@id': 'https://example.test/chair#returns' })
  })

  it('publishes a variant strikethrough beside its own price', () => {
    const v = grouped({}, [variant({ strikethrough: '168.00' })]).hasVariant[0]
    expect(v.offers.priceSpecification).toEqual({
      '@type': 'UnitPriceSpecification',
      priceType: 'https://schema.org/StrikethroughPrice',
      price: '168.00',
      priceCurrency: 'GBP',
    })
  })

  it('withholds every variant price where the shop hides its prices', () => {
    const v = grouped({ hidePrices: true }, [variant({ strikethrough: '168.00' })]).hasVariant[0]
    expect(v.offers.price).toBeUndefined()
    expect(v.offers.priceCurrency).toBeUndefined()
    expect(v.offers.priceSpecification).toBeUndefined()
    expect(v.offers.availability).toBe('https://schema.org/InStock')
  })

  it('repeats brand on a variant only where it differs from the group', () => {
    const out = grouped({ identifiers: { brand: 'Dynamic', condition: 'NewCondition' } }, [
      variant({ identifiers: { brand: 'Dynamic', gtin: '5012345678900', condition: 'NewCondition' } }),
      variant({ identifiers: { brand: 'Other', mpn: 'X1' } }),
    ])
    expect(out.brand).toEqual({ '@type': 'Brand', name: 'Dynamic' })
    expect(out.hasVariant[0].brand).toBeUndefined()
    expect(out.hasVariant[0].itemCondition).toBeUndefined()
    expect(out.hasVariant[0].gtin).toBe('5012345678900')
    expect(out.hasVariant[1].brand).toEqual({ '@type': 'Brand', name: 'Other' })
    expect(out.hasVariant[1].mpn).toBe('X1')
  })

  it('stays a plain Product, unchanged, with no variants or an empty list', () => {
    const plain = build({ url: 'https://example.test/chair' })
    expect(build({ url: 'https://example.test/chair', variantGroup: null })).toEqual(plain)
    expect(build({ url: 'https://example.test/chair', variantGroup: { groupId: 'x', options: [], variants: [] } })).toEqual(plain)
    expect(plain['@type']).toBe('Product')
    expect(plain.hasVariant).toBeUndefined()
  })
})

describe('variantPropertiesFor', () => {
  it('claims each property once, first option wins, whole words only', () => {
    const map = variantPropertiesFor(['Seat Colour', 'Back Color', 'Frame Size', 'Colourway', 'Fabric Material', 'Arms'])
    expect(Object.fromEntries(map)).toEqual({ 'Seat Colour': 'color', 'Frame Size': 'size', 'Fabric Material': 'material' })
  })
})

describe('capVariantMembers', () => {
  const m = (id: string, inStock: boolean) => ({ id, inStock })
  const members = [m('a', false), m('b', true), m('c', true), m('d', false)]

  it('puts buyable combinations first, each half in listing order', () => {
    expect(capVariantMembers(members, { hideOutOfStock: false }).map((x) => x.id)).toEqual(['b', 'c', 'a', 'd'])
  })

  it('drops sold-out combinations where the shop hides them', () => {
    expect(capVariantMembers(members, { hideOutOfStock: true }).map((x) => x.id)).toEqual(['b', 'c'])
  })

  it('cuts at the cap', () => {
    expect(capVariantMembers(members, { hideOutOfStock: false, max: 3 }).map((x) => x.id)).toEqual(['b', 'c', 'a'])
  })
})
