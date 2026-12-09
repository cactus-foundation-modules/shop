// What a product page says in place of the buy button once the thing has sold
// out: the day it is due back, if anybody has said, and a box for an email
// address so the shopper is told when it is.
//
// Pure and client-safe. The server works the view out once per page from the
// shop's settings (soldOutViewFromConfig) and hands it to whichever buy row is
// drawing the page - shop's own, or a module that owns the purchase area for
// its products (shop-variations, per chosen combination). Both draw the same
// SoldOutPanel, so a plain product and a variation can never disagree about the
// wording or the rule.
//
// THE DATE IS A CALENDAR DAY, NEVER A MOMENT. It travels as 'YYYY-MM-DD' from
// the database to the page and is only ever compared with another calendar day,
// so no timezone can move "back on the 15th" to the 14th. See
// lib/delivery-slot.ts for the long version of why.

import type { ShpConfig } from '@/modules/shop/lib/config'

export type SoldOutView = {
  // Say when it is due back, where a date is set and still ahead.
  showRestockDate: boolean
  // Offer the email box in the buy area itself.
  signup: boolean
  heading: string
  // "{date}" is replaced with the day, written out.
  restockText: string
  prompt: string
  placeholder: string
  button: string
  thanks: string
  // The site's calendar date when the page was drawn, 'YYYY-MM-DD'. Decides
  // whether a date is still ahead and whether it needs its year.
  today: string
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function ordinal(day: number): string {
  const tens = day % 100
  if (tens >= 11 && tens <= 13) return `${day}th`
  switch (day % 10) {
    case 1: return `${day}st`
    case 2: return `${day}nd`
    case 3: return `${day}rd`
    default: return `${day}th`
  }
}

/** A real calendar day in 'YYYY-MM-DD', or null. Rejects the 31st of February. */
export function parseCalendarDay(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const m = DATE_RE.exec(value.trim())
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const probe = new Date(Date.UTC(y, mo - 1, d))
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null
  return `${m[1]}-${m[2]}-${m[3]}`
}

/**
 * A day as a spreadsheet or a supplier's stock file writes it: '2026-12-15',
 * '15/12/2026', '15-12-2026', '15.12.2026', or a two-digit year ('15/12/26').
 * Day first, always - these files come from British systems, and "03/04" read
 * the American way would put a delivery a month out. Undefined for a cell that
 * holds something that is not a date at all, so the caller can count it rather
 * than guess; null for an empty cell, which means "no date".
 */
export function parseLooseCalendarDay(raw: string): string | null | undefined {
  const text = raw.trim()
  if (!text) return null
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(text)
  if (iso) return parseCalendarDay(`${iso[1]}-${iso[2]!.padStart(2, '0')}-${iso[3]!.padStart(2, '0')}`) ?? undefined
  const uk = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:\s.*)?$/.exec(text)
  if (uk) {
    const year = uk[3]!.length === 2 ? `20${uk[3]}` : uk[3]!
    return parseCalendarDay(`${year}-${uk[2]!.padStart(2, '0')}-${uk[1]!.padStart(2, '0')}`) ?? undefined
  }
  return undefined
}

/**
 * "Tuesday the 15th of December", with the year added only when it is not
 * this one ("Friday the 8th of January 2027"). Empty for anything that is not a
 * real day, so a bad row prints nothing rather than "Invalid Date".
 */
export function formatRestockDay(date: string, today: string): string {
  const day = parseCalendarDay(date)
  if (!day) return ''
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
  const sameYear = today.slice(0, 4) === day.slice(0, 4)
  return `${weekday} the ${ordinal(d)} of ${MONTHS[m - 1]}${sameYear ? '' : ` ${y}`}`
}

/**
 * The date worth telling a shopper, or null. Only a real day that is today or
 * later: a date left behind after the stock came and went says nothing true, so
 * it says nothing at all. Comparing 'YYYY-MM-DD' strings is a calendar
 * comparison, which is the point of keeping them as strings.
 */
export function upcomingRestockDate(date: string | null | undefined, today: string): string | null {
  const day = parseCalendarDay(date)
  if (!day) return null
  const now = parseCalendarDay(today)
  if (now && day < now) return null
  return day
}

/** The sentence, or '' when there is no date worth saying. */
export function restockSentence(view: Pick<SoldOutView, 'restockText' | 'today' | 'showRestockDate'>, date: string | null | undefined): string {
  if (!view.showRestockDate) return ''
  const day = upcomingRestockDate(date, view.today)
  if (!day) return ''
  const written = formatRestockDay(day, view.today)
  if (!written) return ''
  const template = view.restockText.trim() || DEFAULT_RESTOCK_TEXT
  return template.includes('{date}') ? template.replace(/\{date\}/g, written) : `${template} ${written}`
}

export const DEFAULT_RESTOCK_TEXT = 'Expected back in stock on {date}'

/** The view for a page, from the shop's settings and the site's calendar day. */
export function soldOutViewFromConfig(
  config: Pick<ShpConfig, 'soldOutShowRestockDate' | 'soldOutSignupInBuyArea' | 'soldOutHeading' | 'soldOutRestockText' | 'soldOutSignupPrompt' | 'soldOutSignupPlaceholder' | 'soldOutSignupButton' | 'soldOutSignupThanks'>,
  today: string,
): SoldOutView {
  return {
    showRestockDate: config.soldOutShowRestockDate,
    signup: config.soldOutSignupInBuyArea,
    heading: config.soldOutHeading.trim() || 'Out of stock',
    restockText: config.soldOutRestockText.trim() || DEFAULT_RESTOCK_TEXT,
    prompt: config.soldOutSignupPrompt.trim(),
    placeholder: config.soldOutSignupPlaceholder.trim() || 'Your email',
    button: config.soldOutSignupButton.trim() || 'Notify me',
    thanks: config.soldOutSignupThanks.trim() || 'Thanks - we’ll email you the moment it’s back.',
    today,
  }
}
