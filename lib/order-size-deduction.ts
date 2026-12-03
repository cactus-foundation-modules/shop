// Order-size deduction: the whole commercial rule, in one pure file.
//
// A product may carry a per-unit amount already inside its shelf price. Once the
// basket holds enough of that supplier's OFFER items - the lines carrying an
// amount, counted at the price they are charged once it is off - the amount comes
// off every one of them.
//
// Why offers only, and why at the reduced price: the threshold exists so the
// supplier's own minimum order is met whenever the money is given away. Judged
// on shelf prices with full-price items counted in, a basket could qualify while
// the purchase order behind it fell well short of that minimum, and the shop
// paid the supplier's small-order surcharge out of a margin it had just handed
// to the customer. Counted this way, a threshold set at the right figure
// guarantees the supplier's minimum by construction: full-price items on top can
// only add to the purchase order, never stand in for it.
//
// It is NOT delivery, and must never be described as carriage. Delivery is a
// service the shop sells and prices; this is money already inside the goods
// price that stops being charged. The two live on the same product page, and
// conflating them is the single easiest way to get this wrong.
//
// Deliberately dependency-free (bar formatMoney, which is itself pure), so the
// storefront islands can import it without dragging the server-only data layer
// into the browser bundle - the same arrangement lib/min-order.ts has.

import { formatMoney } from '@/modules/shop/lib/money'
import type { TaxViewSide } from '@/modules/shop/lib/tax-view-shared'

/** A supplier's rule: how much of their goods the basket needs. `threshold` is
 *  in stored price terms, matching the amounts on the products. */
export type OrderSizeDeductionRule = {
  supplier: string
  threshold: number
}

/** One basket line, as the rule sees it. Structural rather than the checkout's
 *  own type so the pure tests can build one in a line and the client island can
 *  pass what it has. */
export type OrderSizeDeductionLine = {
  /** The supplier name on the product. A line with none never qualifies and
   *  never deducts - there is no rule for it to answer to. */
  supplier: string | null
  unitPrice: number
  quantity: number
  lineSubtotal: number
  /** What a cart-line resolver attributes to a named charge rather than to the
   *  goods, as LINE totals (see CartLineCharge). Subtracted from the qualifying
   *  subtotal: a delivery service inside a line's price is not goods, and a
   *  basket that clears the threshold only because of it never reached it. */
  charges?: ReadonlyArray<{ label: string; amount: number }> | null
  /**
   * The stored per-unit amount on the product. Null/0/negative all mean none.
   *
   * It says how much of the price the shopper is being charged TODAY was put
   * there for this rule to take back off - whichever of a product's prices that
   * happens to be. The amount used to be ignored on anything not currently on
   * sale, which sounded like a guard against a stale stamp and was really a
   * guard against the ordinary case: a supplier whose amount sits inside the
   * NORMAL price could only be made to work by inventing a sale price for the
   * product, and the storefront then advertised that invention as an offer. The
   * stamp is the owner's statement about the current price; keeping it in step
   * with the price is the job of whatever sets the two, not of this file.
   */
  deduction: number | null | undefined
}

/** Where one supplier stands in this basket, for the copy and for the tests. */
export type OrderSizeDeductionState = {
  supplier: string
  /** Whether the offer subtotal reached the threshold. */
  qualified: boolean
  /**
   * This supplier's OFFER items in the basket, at the price they come to once
   * the amount is off, charges already taken out. Full-price lines are not in
   * it, and a line's own amount never is - so this is the figure the shopper
   * would actually pay for those items on a qualifying basket.
   */
  offerSubtotal: number
  threshold: number
  /** How much more of this supplier's offer items is needed. 0 once qualified. */
  shortfall: number
  /** What comes off the basket for this supplier, per unit x quantity across
   *  every carrying line. The figure a qualified basket has saved, or the one a
   *  short basket stands to save if it reaches the threshold as it is. */
  saving: number
  /**
   * On a short basket, the cheapest way over the line in whole items: which of
   * this supplier's offer lines to add more of, and how many. Null once
   * qualified, and wherever no line can be priced per unit.
   *
   * It exists because "add £56 more" is true and misleading at once. The
   * shortfall is counted at offer prices, so a shopper with three £141 items
   * reads it, sees £423 in the basket, and cannot see why £389 was not enough.
   * One more item - and what the basket comes to with it - is the sentence they
   * can act on.
   */
  nudge: OrderSizeDeductionNudge | null
}

/** One whole-item route over a supplier's threshold. Goods only, stored terms. */
export type OrderSizeDeductionNudge = {
  /** Index into the lines the states were worked out from. */
  lineIndex: number
  /** How many more of that line clear the threshold. Always at least 1. */
  unitsNeeded: number
  /** That line's quantity now. */
  lineQuantity: number
  /** How many of this supplier's lines carry an amount. 1 means every offer
   *  item in the basket is this one line, and the copy can say "they all". */
  carryingLines: number
  /** One of that line's items at today's price, goods only. */
  shelfUnit: number
  /** And once the amount is off. */
  offerUnit: number
  /** This supplier's offer lines as charged today, goods only. */
  currentTotal: number
  /** The same lines plus the added items, once everything is reduced. */
  newTotal: number
  /** newTotal less currentTotal. Can be zero or negative: adding an item can
   *  leave the basket cheaper than it is now. */
  extra: number
  /** What comes off once the items are added - more than `saving`, because the
   *  added items carry an amount too. */
  newSaving: number
}

/**
 * How many items at `offerUnit` it takes to reach `threshold`, or null when
 * that is not a question with an answer (nothing per item to count with).
 *
 * Judged on the penny-rounded total, the same way the basket rounds a line,
 * so the count can never be one short of what the checkout actually tests.
 */
export function unitsToReach(threshold: number, offerUnit: number): number | null {
  if (!Number.isFinite(threshold) || threshold < 0) return null
  if (!Number.isFinite(offerUnit) || offerUnit <= 0) return null
  let units = Math.max(1, Math.ceil(round2(threshold) / offerUnit - 1e-9))
  while (round2(units * offerUnit) < threshold) units++
  return units
}

/** Round to the penny. Local rather than imported from lib/checkout so this file
 *  stays free of the server-only money path - same two lines, same result. */
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/**
 * A stored amount, read as a usable per-unit deduction.
 *
 * Null, zero, negatives and anything non-finite all come back as null - "no
 * amount". A recorded 0 is a different thing from a blank in the database (one
 * is a decision, the other is silence) but they behave identically here, and a
 * negative would otherwise ADD money to a price, which is not a thing this
 * feature is allowed to do.
 */
export function deductionAmount(stored: number | string | null | undefined): number | null {
  if (stored == null || stored === '') return null
  const n = Number(stored)
  if (!Number.isFinite(n) || n <= 0) return null
  return round2(n)
}

/** This line's goods value: its subtotal less anything a resolver attributes to
 *  a named charge. Never below zero. */
function goodsValue(line: OrderSizeDeductionLine): number {
  const charged = (line.charges ?? []).reduce((sum, c) => sum + (Number.isFinite(c.amount) ? c.amount : 0), 0)
  const subtotal = Number.isFinite(line.lineSubtotal) ? line.lineSubtotal : 0
  return Math.max(0, subtotal - charged)
}

/** What this line would lose, per unit, if its supplier qualified. Null unless
 *  the line carries an amount: a line carrying none counts towards the threshold
 *  and loses nothing, which is the whole asymmetry of the rule and the easiest
 *  part of it to get wrong. */
function lineDeduction(line: OrderSizeDeductionLine): number | null {
  const amount = deductionAmount(line.deduction)
  if (amount == null) return null
  // A deduction may never take a line below nothing. Capped at the unit price
  // rather than refused outright: a mis-stamped row should charge zero, not a
  // negative, and the admin report beside this flags it either way.
  const unit = Number.isFinite(line.unitPrice) ? line.unitPrice : 0
  const capped = Math.min(amount, Math.max(0, unit))
  return capped > 0 ? round2(capped) : null
}

/**
 * Where every supplier in the basket stands.
 *
 * The test is on what the offer items come to AFTER their amounts are off, and
 * it is worked out directly from that - never by applying the deduction and then
 * looking at the result - so it still cannot oscillate: a line's reduced value
 * is the same figure whether or not the basket qualifies. One pass, no fixed
 * point to hunt for, nothing to guard against.
 *
 * Only lines carrying an amount count. A full-price line from the same supplier
 * is charged in full and adds nothing towards the threshold either: the point of
 * the threshold is that the supplier's minimum order is met by the offer items
 * alone.
 *
 * Suppliers are scored separately - two suppliers' goods do not add up to one
 * supplier's threshold - and a line with no supplier at all is simply not in any
 * of these sums.
 */
export function orderSizeDeductionStates(
  lines: readonly OrderSizeDeductionLine[],
  rules: readonly OrderSizeDeductionRule[],
): OrderSizeDeductionState[] {
  const byName = new Map<string, OrderSizeDeductionRule>()
  for (const rule of rules) {
    if (!Number.isFinite(rule.threshold) || rule.threshold < 0) continue
    byName.set(rule.supplier.trim().toLowerCase(), rule)
  }
  if (byName.size === 0) return []

  // Goods and potential saving per supplier, in one pass over the basket, plus
  // each offer line's per-item figures for the whole-item nudge.
  type Carrying = { index: number; quantity: number; shelfUnit: number; offerUnit: number; per: number }
  const tally = new Map<string, { rule: OrderSizeDeductionRule; goods: number; saving: number; carrying: Carrying[] }>()
  for (const [index, line] of lines.entries()) {
    const name = line.supplier?.trim()
    if (!name) continue
    const rule = byName.get(name.toLowerCase())
    if (!rule) continue
    const per = lineDeduction(line)
    // A line carrying no amount is not an offer: it counts for nothing here, and
    // a supplier with no offers in the basket has no standing to report.
    if (per == null) continue
    let row = tally.get(rule.supplier)
    if (!row) {
      row = { rule, goods: 0, saving: 0, carrying: [] }
      tally.set(rule.supplier, row)
    }
    // Per unit, not per line: five chairs at £6 is £30.
    const quantity = Math.max(0, line.quantity)
    const off = per * quantity
    const goods = goodsValue(line)
    row.goods += Math.max(0, goods - off)
    row.saving += off
    if (quantity > 0) {
      const shelfUnit = round2(goods / quantity)
      row.carrying.push({ index, quantity, shelfUnit, offerUnit: round2(Math.max(0, shelfUnit - per)), per })
    }
  }

  return [...tally.values()].map(({ rule, goods, saving, carrying }) => {
    const offerSubtotal = round2(goods)
    const qualified = offerSubtotal >= rule.threshold
    const shortfall = qualified ? 0 : round2(rule.threshold - offerSubtotal)
    return {
      supplier: rule.supplier,
      qualified,
      offerSubtotal,
      threshold: rule.threshold,
      shortfall,
      saving: round2(saving),
      nudge: qualified ? null : cheapestNudge(carrying, offerSubtotal, round2(saving), rule.threshold),
    }
  })
}

/**
 * The line whose added items cost the shopper least, and what the basket comes
 * to with them. Ties go to the earlier line, so the answer is stable as the
 * basket is re-validated.
 */
function cheapestNudge(
  carrying: ReadonlyArray<{ index: number; quantity: number; shelfUnit: number; offerUnit: number; per: number }>,
  offerSubtotal: number,
  saving: number,
  threshold: number,
): OrderSizeDeductionNudge | null {
  let best: OrderSizeDeductionNudge | null = null
  const currentTotal = round2(offerSubtotal + saving)
  for (const line of carrying) {
    const unitsNeeded = unitsToReach(round2(threshold - offerSubtotal), line.offerUnit)
    if (unitsNeeded == null) continue
    const newTotal = round2(offerSubtotal + unitsNeeded * line.offerUnit)
    const extra = round2(newTotal - currentTotal)
    if (best && extra >= best.extra) continue
    best = {
      lineIndex: line.index,
      unitsNeeded,
      lineQuantity: line.quantity,
      carryingLines: carrying.length,
      shelfUnit: line.shelfUnit,
      offerUnit: line.offerUnit,
      currentTotal,
      newTotal,
      extra,
      newSaving: round2(saving + unitsNeeded * line.per),
    }
  }
  return best
}

/** A line after the rule has run: what came off each unit, and what the line is
 *  worth now. `orderSizeDeduction` is per unit and display-only downstream - it
 *  has already been taken off `unitPrice`, and subtracting it again anywhere is
 *  a bug. Null on every line that lost nothing. */
export type DeductedLine<T> = T & {
  unitPrice: number
  lineSubtotal: number
  orderSizeDeduction: number | null
}

/**
 * The whole rule, applied to a basket: reduced lines, plus where each supplier
 * stands.
 *
 * Only lines that actually carry an amount lose anything, and only they count
 * towards the threshold. Lines from the same supplier carrying none are charged
 * in full and left out of the sum.
 */
export function applyOrderSizeDeduction<T extends OrderSizeDeductionLine>(
  lines: readonly T[],
  rules: readonly OrderSizeDeductionRule[],
): { lines: DeductedLine<T>[]; states: OrderSizeDeductionState[] } {
  const states = orderSizeDeductionStates(lines, rules)
  const qualified = new Set(
    states.filter((s) => s.qualified).map((s) => s.supplier.trim().toLowerCase()),
  )

  const out = lines.map((line): DeductedLine<T> => {
    const name = line.supplier?.trim().toLowerCase()
    const per = name && qualified.has(name) ? lineDeduction(line) : null
    if (per == null) return { ...line, unitPrice: line.unitPrice, lineSubtotal: line.lineSubtotal, orderSizeDeduction: null }
    const unitPrice = round2(Math.max(0, line.unitPrice - per))
    return {
      ...line,
      unitPrice,
      lineSubtotal: round2(unitPrice * line.quantity),
      orderSizeDeduction: per,
    }
  })

  return { lines: out, states }
}

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------
//
// Shop composes these from figures and the supplier's own name. Nothing here
// says discount, saving, carriage or delivery - all four are a different thing,
// and three of them are somebody else's feature.

/** Money as this copy prints it: whole pounds bare, pence only where there are
 *  any. "£350" reads as a threshold; "£350.00" reads as a bill. */
export function tidyMoney(amount: number, currencySymbol = '£'): string {
  const formatted = formatMoney(amount, currencySymbol)
  return formatted.endsWith('.00') ? formatted.slice(0, -3) : formatted
}

/**
 * The finished product-page box. Composed server-side - by the detail block as
 * the page opens, and by the public route once the shopper picks a combination
 * - so the browser is handed wording rather than figures to assemble, and the
 * two paths can never word it differently.
 */
export type OrderSizeDeductionLineView = {
  /**
   * The whole box as plain text, both lines, exactly as it reads on screen.
   * Kept alongside the parts below so anything that cannot render markup - a
   * fallback path, a future surface, a test - has one string to print rather
   * than reassembling the pieces and risking a different sentence.
   */
  text: string
  /** "Some options drop to " on a listing; empty on a definite product, where
   *  the figure opens the line; "Get it for just " where no count applies. */
  lead: string
  /** What one costs once the basket clears the threshold. */
  now: string
  /** " each when you buy 4 or more", or the spend wording where no count applies. */
  tail: string
  /**
   * The second line, always shown under the first where there is a count:
   * "Or mix and match: they all drop once your Dynamic Office Solutions offers
   * come to £389 or more at the lower prices." The count is only true of a basket of this one item;
   * this is the rule as it actually stands. Null where there is no count, since
   * the first line then states the rule itself.
   */
  mix: string | null
  /**
   * The figured parts on each side of tax, where the shopper's VAT switch is on
   * (lib/tax-view-shared.ts) - every figure in them, the threshold included,
   * moves together. Null or absent where the switch is off, and then the parts
   * above are the whole story. The lead-in carries no figure and is the same on
   * both sides; so is the count, which is worked out in stored terms (the terms
   * the basket tests in) and cannot differ by side.
   */
  taxSides?: {
    defaultSide: TaxViewSide
    inc: OrderSizeDeductionFigures
    ex: OrderSizeDeductionFigures
  } | null
  /**
   * The supplier named in `mix` (or `tail`), with their page, where the shop
   * publishes one. Null or absent otherwise, and the name stays plain text.
   */
  supplierLink?: SupplierLink | null
  /**
   * What the quantity totals block under Add to basket needs, on a DEFINITE
   * product only - a listing whose combination is not yet chosen has no one
   * price to multiply. Null wherever there is no count to sell.
   */
  quantity?: OrderSizeDeductionQuantity | null
}

/**
 * The figures behind the live totals beside the stepper: "3 × £141 = £423",
 * then "4 × £111 = £444, only £21 more". Numbers rather than wording, because
 * the quantity is the shopper's and changes with every click; the arithmetic
 * is one multiplication and the formatting is tidyMoney, the same as here.
 */
export type OrderSizeDeductionQuantity = {
  /** How many of this item alone clear the threshold. Always at least 2. */
  units: number
  /** One today, and one once the basket qualifies, on the shop's display side. */
  current: number
  reduced: number
  /** The same pair on each side of tax, where the VAT switch is on. */
  taxSides?: { defaultSide: TaxViewSide; inc: { current: number; reduced: number }; ex: { current: number; reduced: number } } | null
}

/**
 * The supplier's name as it appears in a sentence, and where their page lives.
 * Only ever handed over where that page is actually published (see
 * supplierPageHref in lib/supplier-url.ts), so a renderer that finds one links
 * it and one that finds none prints the name as plain text.
 */
export type SupplierLink = { name: string; href: string }

/** The parts of the box that carry money, on one side of tax. */
export type OrderSizeDeductionFigures = Pick<OrderSizeDeductionLineView, 'now' | 'tail' | 'mix'>

/**
 * The product page's box, in the parts a renderer needs to dress it:
 *
 *   £111  each when you buy 4 or more
 *   \now/ \_ tail _________________/
 *   Or mix and match: they all drop once your Dynamic Office Solutions offers come to £389 or more at the lower prices.
 *   \_ mix __________________________________________________________________________________________________________/
 *
 * "At the lower prices" sits beside the figure on purpose. "Counted at their
 * offer prices" read as small print, and shoppers still added the basket up at
 * today's prices and expected the drop at £389. Nothing says "discount": this
 * is part of the price that stops being charged, not a discount.
 *
 * Why a count rather than the spend figure. The threshold is counted at offer
 * prices (see orderSizeDeductionStates), so "spend £389" invited a shopper to
 * put three £141 items in the basket, see £423, and wonder why nothing came
 * off - three at £111 is £333. "Buy 4 or more" is a promise anybody can check
 * against their basket without doing sums. The spend rule stays, on its own
 * line underneath, because a mixed basket is answered by it and not by the
 * count.
 *
 * The count comes from `storedReduced` and `storedThreshold` - stored terms,
 * the ones the basket tests in - so a tax conversion can never round it one
 * way on the page and the other at the till.
 *
 * Where no count applies (nothing per item to count with, or one item clears it
 * alone) the first line falls back to the spend wording and there is no second
 * line.
 *
 * On a listing where only SOME combinations carry an amount the lead-in says
 * so, rather than a qualifier trailing after the sentence. A muted "Selected
 * options" on the end was tried once and rejected in review.
 */
export function orderSizeDeductionLineParts(params: {
  reducedPrice: number
  supplier: string
  threshold: number
  /** The same two figures in stored terms, for the count. Omitted means the
   *  display figures are the stored ones. */
  storedReduced?: number
  storedThreshold?: number
  currencySymbol?: string
  someOptionsOnly?: boolean
}): { lead: string; now: string; tail: string; mix: string | null; units: number | null; text: string } {
  const { reducedPrice, supplier, threshold, currencySymbol, someOptionsOnly } = params
  const now = tidyMoney(reducedPrice, currencySymbol)
  const spend = tidyMoney(threshold, currencySymbol)
  const units = unitsToReach(params.storedThreshold ?? threshold, params.storedReduced ?? reducedPrice)
  if (units == null || units < 2) {
    // "Offer prices" is what tells the shopper the threshold is counted at the
    // reduced figure, and only on the items that carry one.
    const lead = someOptionsOnly ? 'Some options drop to ' : 'Get it for just '
    const tail = ` once your ${supplier} offers come to ${spend} or more at the lower prices`
    return { lead, now, tail, mix: null, units: null, text: `${lead}${now}${tail}` }
  }
  const lead = someOptionsOnly ? 'Some options drop to ' : ''
  const tail = ` each when you buy ${units} or more`
  const mix = `Or mix and match: they all drop once your ${supplier} offers come to ${spend} or more at the lower prices.`
  return { lead, now, tail, mix, units, text: `${lead}${now}${tail}\n${mix}` }
}

/**
 * The same box as one plain string, for anywhere that cannot dress the parts.
 * Built from the parts above rather than beside them, so the two can never word
 * it differently.
 */
export function orderSizeDeductionLine(params: {
  reducedPrice: number
  supplier: string
  threshold: number
  currencySymbol?: string
}): string {
  return orderSizeDeductionLineParts(params).text
}

/** The listing wording, as one plain string. */
export function orderSizeDeductionRangeLine(params: {
  reducedPrice: number
  supplier: string
  threshold: number
  currencySymbol?: string
}): string {
  return orderSizeDeductionLineParts({ ...params, someOptionsOnly: true }).text
}

/**
 * The basket's nudge, for a supplier the shopper is short of:
 *
 *   "Add £44 more of Dynamic Office Solutions offers and £120 comes off."
 *
 * The saving quoted is what would come off the basket AS IT STANDS. Adding
 * another carrying item raises it, so the sentence under-promises and can never
 * over-promise.
 */
export function orderSizeDeductionShortfallNote(state: OrderSizeDeductionState, currencySymbol = '£'): string {
  return `Add ${tidyMoney(state.shortfall, currencySymbol)} more of ${state.supplier} offers and ${tidyMoney(state.saving, currencySymbol)} comes off.`
}

/**
 * And once they are over it:
 *
 *   "£120 has come off - your Dynamic Office Solutions offers are over £339."
 */
export function orderSizeDeductionQualifiedNote(state: OrderSizeDeductionState, currencySymbol = '£'): string {
  return `${tidyMoney(state.saving, currencySymbol)} has come off - your ${state.supplier} offers are over ${tidyMoney(state.threshold, currencySymbol)}.`
}

/**
 * The whole-item version of the shortfall note, where one can be worked out.
 *
 * Where every offer item in the basket is one line:
 *
 *   "Add 1 more and they all drop to £111."
 *   "4 for £444, only £21 more than the 3 you've got for £423."
 *
 * Where there are several, the line to add to is named, and the second line
 * says what it does to the bill rather than restating each line's price:
 *
 *   "Add another Impulse Pedestal and £150 comes off your Dynamic Office Solutions offers."
 *   "Add 3 more of Office Chair and £70 comes off your Dynamic Office Solutions offers."
 *   "Your basket goes up by only £21."
 *
 * "Only" appears when the difference costs less than one more item at today's
 * price - the point at which it is genuinely a bargain and not a sales pitch.
 * The difference can be nothing or less than nothing (adding an item can leave
 * the basket cheaper than it is now), and the wording says so.
 *
 * Null when there is no nudge, or several lines and no name for the one to add
 * to - the caller then prints the spend-based note instead.
 */
export function orderSizeDeductionNudgeNote(
  state: OrderSizeDeductionState,
  currencySymbol = '£',
  lineName?: string | null,
): { text: string; amounts: string[]; detail: string } | null {
  const nudge = state.nudge
  if (!nudge) return null
  const money = (n: number) => tidyMoney(n, currencySymbol)
  const k = nudge.unitsNeeded
  const diff = Math.abs(nudge.extra)
  if (nudge.carryingLines === 1) {
    const offer = money(nudge.offerUnit)
    const have = nudge.lineQuantity === 1 ? 'the one' : `the ${nudge.lineQuantity}`
    const comparison = nudge.extra > 0
      ? `${nudge.extra < nudge.shelfUnit ? 'only ' : ''}${money(diff)} more than`
      : nudge.extra < 0 ? `${money(diff)} less than` : 'the same as'
    return {
      text: `Add ${k} more and they all drop to ${offer}.`,
      amounts: [offer],
      detail: `${nudge.lineQuantity + k} for ${money(nudge.newTotal)}, ${comparison} ${have} you've got for ${money(nudge.currentTotal)}.`,
    }
  }
  const name = lineName?.trim()
  if (!name) return null
  const saving = money(nudge.newSaving)
  const detail = nudge.extra > 0
    ? `Your basket goes up by ${nudge.extra < nudge.shelfUnit ? 'only ' : ''}${money(diff)}.`
    : nudge.extra < 0 ? `Your basket goes down by ${money(diff)}.` : 'Your basket stays the same.'
  return {
    // Product names do not pluralise, so several of one are "of" it.
    text: `${k === 1 ? `Add another ${name}` : `Add ${k} more of ${name}`} and ${saving} comes off your ${state.supplier} offers.`,
    amounts: [saving],
    detail,
  }
}

/** One basket note, ready to draw. `detail` is the quieter second line. */
export type OrderSizeDeductionNote = {
  id: string
  text: string
  amounts: string[]
  detail: string | null
  link: SupplierLink | null
}

/**
 * Every note the basket should print, in supplier order.
 *
 * A short basket gets the whole-item nudge where one can be worked out, and
 * the spend-based sentence otherwise.
 *
 * Silent in four cases, all of which are "there is nothing to say" rather than
 * "something went wrong": no supplier rule at all; nothing in the basket
 * carrying an amount; qualified but with nothing to take off; and a shortfall
 * against a supplier the shopper has no carrying items from. The last is the one
 * worth spelling out - telling somebody to spend another £62 to save nothing is
 * worse than saying nothing at all.
 */
export function orderSizeDeductionNotes(
  states: readonly OrderSizeDeductionState[],
  currencySymbol = '£',
  /** Where a supplier's page lives, or null where it has none published. The
   *  basket links the name in the sentence to it. Omitted means no links. */
  supplierHref?: (supplier: string) => string | null,
  /** The shopper-facing name of the line at this index in the basket the
   *  states were worked out from. Omitted means no names, and a basket with
   *  several offer lines falls back to the spend-based sentence. */
  lineName?: (lineIndex: number) => string | null,
): OrderSizeDeductionNote[] {
  return states
    .filter((s) => s.saving > 0)
    .map((s) => {
      const id = `shop-order-size-deduction:${s.supplier}`
      const link = supplierLinkFor(s.supplier, supplierHref)
      if (s.qualified) {
        return {
          id,
          text: orderSizeDeductionQualifiedNote(s, currencySymbol),
          // The money inside the sentence, formatted exactly as it appears
          // there, so the basket can set the figures apart without going
          // looking for them.
          amounts: [tidyMoney(s.saving, currencySymbol), tidyMoney(s.threshold, currencySymbol)],
          detail: null,
          link,
        }
      }
      const nudge = orderSizeDeductionNudgeNote(s, currencySymbol, s.nudge ? lineName?.(s.nudge.lineIndex) : null)
      if (nudge) return { id, text: nudge.text, amounts: nudge.amounts, detail: nudge.detail, link }
      return {
        id,
        text: orderSizeDeductionShortfallNote(s, currencySymbol),
        amounts: [tidyMoney(s.shortfall, currencySymbol), tidyMoney(s.saving, currencySymbol)],
        detail: null,
        link,
      }
    })
}

function supplierLinkFor(name: string, supplierHref?: (supplier: string) => string | null): SupplierLink | null {
  const href = supplierHref?.(name) ?? null
  return href ? { name, href } : null
}
