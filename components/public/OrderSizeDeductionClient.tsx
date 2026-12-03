'use client'

// The order-size deduction line, kept in step with the combination the shopper
// has settled on.
//
// The page is server-rendered against the LISTING, and on a shop that sells
// variations the listing's own row is very nearly never the combination the
// shopper lands on - so the sentence the page opens with is the listing's, and
// this replaces it the moment a real combination is known.
//
// The seam is deliberately a plain browser one, with no import in either
// direction: shop must not import from '@/modules/shop-variations/...' (that path
// does not exist on an install without it, and a static import would break the
// build there), and the variations module must not know this exists. So it reads
// the documented window event the picker already publishes - see
// shop-variations/lib/selection-broadcast.ts, which is written up as exactly this
// seam - plus the latest state parked on `window` for a block that mounts late.
//
// The SENTENCE is never worked out here. The browser is handed finished wording
// by /api/m/shop/public/order-size-deduction, composed by the same code that
// composed the server-rendered one, so the two can never word it differently.
// The one sum done here is the quantity totals' multiplication, because the
// quantity is the shopper's and moves with every click - and it multiplies
// prices the server handed over, never ones it works out for itself.

import { useEffect, useState } from 'react'
import { tidyMoney, type OrderSizeDeductionFigures, type OrderSizeDeductionLineView, type OrderSizeDeductionQuantity, type SupplierLink } from '@/modules/shop/lib/order-size-deduction'
import { TaxViewText } from '@/modules/shop/components/public/TaxViewText'
import { SupplierLinkText } from '@/modules/shop/components/public/SupplierLinkText'
import { PURCHASE_QUANTITY_EVENT, getPurchaseQuantity, type PurchaseQuantityDetail } from '@/modules/shop/components/public/purchase-quantity'

// Mirrors VariantSelectionDetail in shop-variations. Declared rather than
// imported for the reason above; only the three fields this needs are named, so
// a field added there needs no change here.
type VariantSelection = {
  slug: string
  productId: string | null
  allOptionsChosen: boolean
}

const VARIANT_SELECTION_EVENT = 'cactus-shop-variant-selection'

function currentSelection(): VariantSelection | null {
  if (typeof window === 'undefined') return null
  const parked = (window as unknown as { __cactusVariantSelection?: VariantSelection }).__cactusVariantSelection
  return parked ?? null
}

// One answer per variation, kept for the visit and shared by every island on
// the page: the box under the price and the totals under Add to basket both
// want the same view, and a shopper flicking between two colours should not
// re-ask the server about a combination it has already priced. `null` is a real
// answer (this combination carries nothing) and is cached like any other. The
// promise is what is cached, so two islands asking at once share one request.
const viewCache = new Map<string, Promise<OrderSizeDeductionLineView | null>>()

function fetchView(productId: string): Promise<OrderSizeDeductionLineView | null> {
  let pending = viewCache.get(productId)
  if (!pending) {
    pending = fetch(`/api/m/shop/public/order-size-deduction?productId=${encodeURIComponent(productId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { line?: OrderSizeDeductionLineView | null } | null) => data?.line ?? null)
      .catch(() => {
        // Chrome. A line that fails to load simply does not appear - it must
        // never take the product page down with it. Forgotten, so a later pick
        // of the same combination tries again.
        viewCache.delete(productId)
        return null
      })
    viewCache.set(productId, pending)
  }
  return pending
}

/** The view for whatever combination the shopper has settled on, or the
 *  page's own seed until they have. */
function useDeductionView(slug: string, seed: OrderSizeDeductionLineView | null): OrderSizeDeductionLineView | null {
  const [line, setLine] = useState<OrderSizeDeductionLineView | null>(seed)

  useEffect(() => {
    let cancelled = false
    // Which request is the live one. A shopper clicking through options faster
    // than the network answers would otherwise land on whichever reply arrived
    // last rather than the one they actually chose.
    let ticket = 0

    const apply = (selection: VariantSelection | null) => {
      // Not this page's picker. Two product pages never share a document, but the
      // event is a window one and being strict costs nothing.
      if (selection && selection.slug !== slug) return
      const mine = ++ticket
      // No combination settled yet: back to whatever the listing itself said.
      if (!selection?.productId || !selection.allOptionsChosen) {
        setLine(seed)
        return
      }
      void fetchView(selection.productId).then((answer) => {
        if (cancelled || mine !== ticket) return
        setLine(answer)
      })
    }

    apply(currentSelection())
    const onSelection = (event: Event) => apply((event as CustomEvent<VariantSelection>).detail)
    window.addEventListener(VARIANT_SELECTION_EVENT, onSelection)
    return () => {
      cancelled = true
      window.removeEventListener(VARIANT_SELECTION_EVENT, onSelection)
    }
  }, [slug, seed])

  return line
}

export function OrderSizeDeductionClient({
  slug,
  seed,
}: {
  /** This page's product slug, so a stray event from somewhere else is ignored. */
  slug: string
  /** The line the page was server-rendered with, shown until a combination is
   *  settled. Null where the listing itself carries nothing. */
  seed: OrderSizeDeductionLineView | null
}) {
  const line = useDeductionView(slug, seed)
  if (!line) return null
  // The box arrives already broken into its parts, so nothing here composes or
  // searches - it only dresses what the server worked out. The second line is
  // always shown where there is one: the count on the first is only true of a
  // basket of this one item, and the second is the rule as it actually stands.
  //
  // Where the shopper's VAT switch is on, the figured parts are printed once per
  // side of tax and the stylesheet shows one (lib/tax-view-shared.ts).
  const sides = line.taxSides
  return (
    <div className="spd-osd-box">
      <p className="spd-osd-line">
        {line.lead}
        {sides
          ? <TaxViewText defaultSide={sides.defaultSide} excluding={<LineFigures figures={sides.ex} supplierLink={line.supplierLink} />} including={<LineFigures figures={sides.inc} supplierLink={line.supplierLink} />} />
          : <LineFigures figures={line} supplierLink={line.supplierLink} />}
      </p>
      {line.mix && (
        <p className="spd-osd-mix">
          {sides
            ? <TaxViewText defaultSide={sides.defaultSide} excluding={<MixLine text={sides.ex.mix} supplierLink={line.supplierLink} />} including={<MixLine text={sides.inc.mix} supplierLink={line.supplierLink} />} />
            : <MixLine text={line.mix} supplierLink={line.supplierLink} />}
        </p>
      )}
    </div>
  )
}

// The supplier's name sits in the tail only on the fallback wording ("once your
// Dynamic Office Solutions offers come to £389 or more at the lower prices");
// with a count it sits in the second line instead. Linked to their page where
// the shop publishes one, wherever it lands.
function LineFigures({ figures, supplierLink }: { figures: OrderSizeDeductionFigures; supplierLink?: SupplierLink | null }) {
  return (
    <>
      <span className="spd-osd-amount">{figures.now}</span>
      <SupplierLinkText text={figures.tail} link={supplierLink} className="spd-osd-supplier" />
    </>
  )
}

function MixLine({ text, supplierLink }: { text: string | null; supplierLink?: SupplierLink | null }) {
  if (!text) return null
  return <SupplierLinkText text={text} link={supplierLink} className="spd-osd-supplier" />
}

// ---------------------------------------------------------------------------
// Quantity totals, under Add to basket
// ---------------------------------------------------------------------------
//
// The stepper's figure arrives over the purchase-quantity seam
// (purchase-quantity.ts) - the stepper lives in shop's own AddToCartButton on a
// plain product and in shop-variations' purchase slot on one with options, and
// this reads neither. The prices arrive in the same view the box above uses,
// so the totals can never disagree with the line under the price.

function useStepperQuantity(listingId: string): number {
  const [quantity, setQuantity] = useState(1)
  useEffect(() => {
    const take = (detail: PurchaseQuantityDetail | null) => {
      if (detail && detail.productId === listingId) setQuantity(detail.quantity)
    }
    take(getPurchaseQuantity())
    const onQuantity = (event: Event) => take((event as CustomEvent<PurchaseQuantityDetail>).detail)
    window.addEventListener(PURCHASE_QUANTITY_EVENT, onQuantity)
    return () => window.removeEventListener(PURCHASE_QUANTITY_EVENT, onQuantity)
  }, [listingId])
  return quantity
}

export function OrderSizeQuantityClient({
  slug,
  listingId,
  seed,
  currencySymbol,
}: {
  slug: string
  /** The listing's own id - the one the stepper announces itself under. */
  listingId: string
  seed: OrderSizeDeductionLineView | null
  currencySymbol: string
}) {
  const line = useDeductionView(slug, seed)
  const quantity = useStepperQuantity(listingId)
  const figures = line?.quantity
  if (!figures) return null
  const sides = figures.taxSides
  return (
    <div className="spd-osq">
      {sides
        ? <TaxViewText defaultSide={sides.defaultSide} excluding={<Totals q={quantity} units={figures.units} pair={sides.ex} currencySymbol={currencySymbol} />} including={<Totals q={quantity} units={figures.units} pair={sides.inc} currencySymbol={currencySymbol} />} />
        : <Totals q={quantity} units={figures.units} pair={figures} currencySymbol={currencySymbol} />}
    </div>
  )
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/**
 * Below the count, what this many costs today and what the count costs once
 * reduced - with "only £21 more" when the gap is less than one more item at
 * today's price, and "£X less" when going up to the count is actually cheaper.
 * At or over the count, the reduced total and what has come off it.
 */
function Totals({ q, units, pair, currencySymbol }: {
  q: number
  units: number
  pair: Pick<OrderSizeDeductionQuantity, 'current' | 'reduced'>
  currencySymbol: string
}) {
  const money = (n: number) => tidyMoney(round2(n), currencySymbol)
  if (q >= units) {
    return (
      <span className="spd-osq-row">
        {q} × <strong className="spd-osd-amount">{money(pair.reduced)}</strong> = {money(q * pair.reduced)}
        <span className="spd-osq-muted"> · {money(q * (pair.current - pair.reduced))} off</span>
      </span>
    )
  }
  const now = round2(q * pair.current)
  const then = round2(units * pair.reduced)
  const gap = round2(then - now)
  const compare = gap > 0
    ? (gap < pair.current ? `, only ${money(gap)} more` : '')
    : gap < 0 ? `, ${money(-gap)} less` : ', the same'
  return (
    <>
      <span className="spd-osq-row">{q} × {money(pair.current)} = {money(now)}</span>
      <span className="spd-osq-row spd-osq-muted">{units} × {money(pair.reduced)} = {money(then)}{compare}</span>
    </>
  )
}
