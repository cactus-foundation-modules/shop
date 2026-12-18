// Reading a Palletways consignment.
//
// Palletways are a pallet network: the collecting depot hands to a hub, the hub
// to the delivering depot, and the delivering depot's own lorry brings it.
// Their track and trace is two pages.
//
// tt_basic.php is open: no postcode, no session, nothing personal on it. One
// row: tracking ID, the day it is currently due, the consignment number, units
// and weight, and a status in their capitals ("AT DELIVERY DEPOT").
//
// tt2.php is the full details, and the only place the proof of delivery lives:
// every scan, the due-by TIME, who signed and when, a photograph of the pallet
// where it was left, and the signed delivery note. It wants the delivery
// postcode - the same thing their own page asks the customer for - and turns
// away a request that did not come from their own page ("Direct access not
// permitted"), which in practice means one without their page as the Referer.
// We are the sender asking about our own consignment with the address we sent
// it to, so it is read the way their page reads it. Where there is no postcode
// to give, or the details page will not answer, the basic table is read
// instead and the time comes from the courier's settings: Palletways sell by
// service, and the service is what fixes the time ("BY 1700" on a standard
// next-day pallet), not the parcel.
//
// Late November 2026 they rebuilt it. tt_basic.php and tt2.php now redirect to
// index.php, which is the only page: a status card (their words in a heading,
// "Delivered", with a modifier class saying which of delivered, out, held or
// problem it is), a journey timeline, and a box for the delivery postcode.
// Posting the postcode to index.php answers 303 to the same page with a signed,
// expiring `access` token in the query string, and that page carries the old
// notes table - same six columns, same picture links - under "Full history".
// Both shapes are read here, whichever comes back: an install may meet either
// (an old cached page, a rollback on their side), and the old one cost nothing
// to keep.
//
// Server-rendered PHP, plain markup, parsed with regular expressions for the
// same reason the GFS reader is. Anything it cannot make sense of comes back as
// no stage, which the caller treats as nothing learned.

import { ukPhone, type CarrierDetails } from '@/modules/shop/lib/tracking/carrier-details'
import { courierInstant } from '@/modules/shop/lib/tracking/courier-clock'
import { textOf } from '@/modules/shop/lib/tracking/html-text'
import { EMPTY_READING, type TrackingEvent, type TrackingReading } from '@/modules/shop/lib/tracking/reading'

const ORIGIN = 'https://track2.palletways.com'

/** Where to ask about one consignment, openly. */
export function palletwaysStatusUrl(id: string): string {
  return `${ORIGIN}/tt_basic.php?dc_syscon=${encodeURIComponent(id.trim())}`
}

/** Where the full details are, for the consignment and its delivery postcode. */
export function palletwaysDetailsUrl(id: string, postcode: string): string {
  return `${ORIGIN}/tt2.php?dc_syscon=${encodeURIComponent(id.trim())}&postcode=${encodeURIComponent(postcode.trim())}`
}

/** The rebuilt site's way in to the full details: their own postcode form,
 *  posted. The answer is a 303 to index.php with an access token, which a
 *  following fetch turns into the page itself. The postcode travels in the
 *  body, never in an address. */
export function palletwaysUnlockRequest(id: string, postcode: string): { url: string; body: string } {
  const body = new URLSearchParams({ dc_syscon: id.trim(), postcode: postcode.trim() }).toString()
  return { url: `${ORIGIN}/index.php`, body }
}

/** What the details page and its pictures expect to have been asked from:
 *  their own public page for the consignment, which is where the customer's
 *  browser would have come from. */
export function palletwaysRequestHeaders(id: string): Record<string, string> {
  return { referer: `${ORIGIN}/index.php?dc_syscon=${encodeURIComponent(id.trim())}` }
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
const ROW = /<tr[^>]*>([\s\S]*?)<\/tr>/gi
const CELL = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi

/** Their 'D/M/YYYY' as 'YYYY-MM-DD', day first - see parseGfsScanDate for why
 *  `new Date` is not allowed near it. Null for anything that is not a date. */
export function parsePalletwaysDate(value: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim())
  if (!m) return null
  const day = Number(m[1])
  const month = Number(m[2])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  return `${m[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** Which of their four card colours the rebuilt page wears. Anything else (or
 *  no modifier) is a consignment simply on its way. */
export type PalletwaysTone = 'delivered' | 'out' | 'held' | 'problem'

export type PalletwaysStatus = {
  status: string
  dueDate: string | null
  dueTime: string | null
  /** The rebuilt page's card colour; null on the old table. */
  tone: PalletwaysTone | null
  /** When it was done, wall-clock 'YYYY-MM-DDTHH:MM:00', off a delivered card. */
  doneAt: string | null
  /** "Signed by Hannah" off a delivered card - the full details only. */
  signedBy: string | null
}

/** The status, off whichever of their page shapes this is. */
export function parsePalletwaysStatus(html: string): PalletwaysStatus | null {
  return parseStatusTable(html) ?? parseStatusCard(html)
}

/** The rebuilt page's status card.
 *
 *  Delivered, the line under the heading is when, and on the full details who
 *  signed: "26/11/2026, 10:12 · Signed by Hannah". Before that, nobody has seen
 *  the line on a live pallet yet; a date on it is taken as the day due only
 *  when the line says "due", so a "last updated" stamp can never become a
 *  delivery window. */
function parseStatusCard(html: string): PalletwaysStatus | null {
  const heading = /<h1[^>]*class=["'][^"']*\bstatus__title\b[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i.exec(html)
  const status = heading ? textOf(heading[1] ?? '') : ''
  if (!status) return null

  const modifier = /class=["'][^"']*\bstatus--(delivered|out|held|problem)\b/i.exec(html)?.[1]?.toLowerCase()
  const tone = (modifier ?? null) as PalletwaysTone | null

  const whenHtml = /<p[^>]*class=["'][^"']*\bstatus__when\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i.exec(html)?.[1] ?? ''
  const when = textOf(whenHtml).replace(/&middot;|&#183;/g, '·')
  const stamp = /(\d{1,2}\/\d{1,2}\/\d{4})(?:,?\s*(?:-\s*)?(\d{2}:\d{2}))?/.exec(when)
  const day = stamp ? parsePalletwaysDate(stamp[1] ?? '') : null
  const time = stamp?.[2] && HHMM.test(stamp[2]) ? stamp[2] : null

  if (tone === 'delivered') {
    const signedBy = /signed by\s+(.+?)\s*$/i.exec(when)?.[1]?.trim() || null
    return { status, dueDate: null, dueTime: null, tone, doneAt: day && time ? `${day}T${time}:00` : null, signedBy }
  }
  const due = /\bdue\b/i.test(when)
  return { status, dueDate: due ? day : null, dueTime: due ? time : null, tone, doneAt: null, signedBy: null }
}

/** The old status row, by its header names rather than its column positions:
 *  the two pages they served ordered the same columns differently. */
function parseStatusTable(html: string): PalletwaysStatus | null {
  let header: string[] | null = null
  for (const row of html.matchAll(ROW)) {
    const cells: string[] = []
    for (const cell of (row[1] ?? '').matchAll(CELL)) cells.push(textOf(cell[1] ?? '').trim())
    if (!header) {
      if (cells.some((c) => /^status$/i.test(c))) header = cells
      continue
    }
    const at = (pattern: RegExp) => {
      const index = (header as string[]).findIndex((c) => pattern.test(c))
      return index >= 0 ? cells[index] ?? '' : ''
    }
    const status = at(/^status$/i)
    if (!status) continue
    // 'Currently Due' on the basic table, 'Currently Due By' on the full page
    // with a time after it ('12/11/2026 - 17:00').
    const [day = '', time = ''] = at(/^currently due/i).split(/\s+-\s+/)
    return {
      status,
      dueDate: parsePalletwaysDate(day),
      dueTime: HHMM.test(time.trim()) ? time.trim() : null,
      tone: null,
      doneAt: null,
      signedBy: null,
    }
  }
  return null
}

/** The rebuilt page's journey timeline, newest first, as their own words.
 *  The time is read off the text they show ('26/11/2026<br>10:12'), not the
 *  datetime attribute, whose offset would make it something other than the
 *  courier's wall clock - see TrackingEvent.at.
 *
 *  Anything from today or yesterday is shown as 'Today<br>09:25', with no
 *  date. Until December 2026 those rows were dropped, which left the history
 *  missing exactly the scans a customer looks for. Their day comes off the
 *  datetime attribute instead: its own date where its clock agrees with the
 *  one shown (so it is the courier's wall clock, whatever offset it claims),
 *  else the attribute's instant read in the shop's timezone. */
function timelineEvents(html: string, timezone: string): TrackingEvent[] {
  const events: TrackingEvent[] = []
  for (const item of html.matchAll(/<li[^>]*class=["'][^"']*\btimeline__item\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi)) {
    const body = item[1] ?? ''
    const title = textOf(/class=["'][^"']*\btimeline__title\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(body)?.[1] ?? '')
    const place = textOf(/class=["'][^"']*\btimeline__place\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(body)?.[1] ?? '')
    const timeTag = /<time([^>]*)>([\s\S]*?)<\/time>/i.exec(body)
    const shown = textOf(timeTag?.[2] ?? '')
    const dated = /^(\d{1,2}\/\d{1,2}\/\d{4})\s+(\d{2}:\d{2})$/.exec(shown)
    const relative = /^(?:today|yesterday)\s+(\d{2}:\d{2})$/i.exec(shown)
    const at = dated
      ? noteAt(dated[1] ?? '', dated[2] ?? '')
      : relative
        ? relativeAt(relative[1] ?? '', timeTag?.[1] ?? '', timezone)
        : null
    if (!title || !at) continue
    events.push({ at, location: place, text: title })
  }
  return events
}

/** A 'Today 09:25' row's wall clock, dated off its datetime attribute. */
function relativeAt(time: string, attributes: string, timezone: string): string | null {
  if (!HHMM.test(time)) return null
  const stamp = /datetime=["'](\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?([^"']*)["']/i.exec(attributes)
  if (!stamp) return null
  const [, day = '', clock = '', offset = ''] = stamp
  if (clock === time) return `${day}T${time}:00`
  const instant = new Date(`${day}T${clock}:00${offset || 'Z'}`)
  if (Number.isNaN(instant.getTime())) return null
  const local = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant)
  return /^\d{4}-\d{2}-\d{2}$/.test(local) ? `${local}T${time}:00` : null
}

/**
 * What the page says about the delivery itself (carrier-details.ts): the
 * consignment number, how many pallets and what they weigh, and the depot
 * bringing it with their phone number. All on the open page, the rebuilt one
 * and the old table both, so it is read whichever page came back.
 */
export function parsePalletwaysFacts(html: string): Omit<CarrierDetails, 'etaAt'> {
  const meta = textOf(/<p[^>]*class=["'][^"']*\bstatus__meta\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i.exec(html)?.[1] ?? '')
  const table = statusTableCells(html)

  const consignment = /Consignment Number:\s*(\d+)/i.exec(meta)?.[1]
    ?? (/^\d+$/.test(table.consignment) ? table.consignment : null)

  // 'Units: 1 · 392 kg' on the rebuilt page, '5 @ 1528.00kg' on the old one.
  const load = /Units:\s*(\d+)\s*(?:·|&middot;|-)?\s*([\d.,]+)\s*kg/i.exec(meta)
    ?? /^(\d+)\s*@\s*([\d.,]+)\s*kg$/i.exec(table.units)
  const units = load ? Number(load[1]) : null
  const weight = load ? Number((load[2] ?? '').replace(/,/g, '')) : null

  const help = /<section[^>]*class=["'][^"']*\bhelp\b[^"']*["'][^>]*>([\s\S]*?)<\/section>/i.exec(html)?.[1] ?? ''
  const depot = textOf(/class=["'][^"']*\bhelp__depot\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i.exec(help)?.[1] ?? '')
  const phone = textOf(/<a[^>]*href=["']tel:[^"']*["'][^>]*>([\s\S]*?)<\/a>/i.exec(help)?.[1] ?? '')

  return {
    consignmentNumber: consignment || null,
    units: units !== null && Number.isFinite(units) && units > 0 ? units : null,
    weightKg: weight !== null && Number.isFinite(weight) && weight > 0 ? Math.round(weight) : null,
    depotName: depot || null,
    depotPhone: ukPhone(phone),
  }
}

/** The old status table's consignment and units cells, by header name. */
function statusTableCells(html: string): { consignment: string; units: string } {
  let header: string[] | null = null
  for (const row of html.matchAll(ROW)) {
    const cells: string[] = []
    for (const cell of (row[1] ?? '').matchAll(CELL)) cells.push(textOf(cell[1] ?? '').trim())
    if (!header) {
      if (cells.some((c) => /^status$/i.test(c))) header = cells
      continue
    }
    const at = (pattern: RegExp) => {
      const index = (header as string[]).findIndex((c) => pattern.test(c))
      return index >= 0 ? cells[index] ?? '' : ''
    }
    return { consignment: at(/^consignment number$/i), units: at(/^units$/i) }
  }
  return { consignment: '', units: '' }
}

/**
 * One reading off their status table.
 *
 * The due day becomes a window ending at the page's own due-by time where it
 * prints one (the full details do), else at `dueBy` (their service's cut-off
 * from the courier's settings, 'HH:MM'), and starting at midnight, which every surface words as "by 5pm".
 * With no dueBy it is the whole day, which reads as the day alone. The stage
 * is their status in their own words; on the old table, which of those mean
 * "on a lorry today" or "delivered" is the owner's setting, as for every
 * courier who reports nothing but words. The rebuilt page's card colour says
 * delivered, or out, outright, and that wins over the words (an owner's list
 * written for "JOB COMPLETE" would never match "Delivered"); held and problem
 * are left to the words, since neither is a delivery or a van.
 */
export function readPalletwaysStatus(html: string, timezone: string, dueBy: string): TrackingReading {
  const row = parsePalletwaysStatus(html)
  if (!row) return { ...EMPTY_READING }
  const end = row.dueTime ?? (HHMM.test(dueBy.trim()) ? dueBy.trim() : '23:59')
  const windowFrom = row.dueDate ? courierInstant(`${row.dueDate}T00:00:00`, timezone) : null
  const windowTo = row.dueDate ? courierInstant(`${row.dueDate}T${end}:00`, timezone) : null
  const delivered = row.tone === 'delivered'
  return {
    ...EMPTY_READING,
    stage: row.status,
    events: timelineEvents(html, timezone),
    windowFrom: windowFrom && windowTo ? windowFrom : null,
    windowTo: windowFrom && windowTo ? windowTo : null,
    delivered: delivered ? true : null,
    outForDelivery: row.tone === 'out' ? true : null,
    receivedBy: delivered ? row.signedBy : null,
    receivedAt: delivered && row.doneAt ? courierInstant(row.doneAt, timezone) : null,
  }
}

/** A picture their page links to, as the full-size address to fetch. */
export type PalletwaysProofImage = { url: string; label: 'delivery-photo' | 'delivery-note' }

export type PalletwaysDetails = TrackingReading & {
  /** The photograph of the pallet where it was left. */
  photo: PalletwaysProofImage | null
  /** The delivery note with the receiver's name and signature on it - the
   *  signed paperwork, which is what "proof of delivery" means to a haulier. */
  deliveryNote: PalletwaysProofImage | null
  /** Their estimated arrival ("Estimated Delivery Time: 10:17"), off the
   *  newest ETA note for the day it is due. */
  etaAt: Date | null
}

/** One row of their notes table: the type, the comments cell as HTML (it
 *  holds the picture links), and the date and time columns. */
type NoteRow = { type: string; commentsHtml: string; date: string; time: string }

/** Their notes table: `id="tbl_notes"` on the old details page, `class="notes"`
 *  on the rebuilt one. */
const NOTES_TABLE = /<table[^>]*(?:id=['"]tbl_notes['"]|class=['"]notes['"])[^>]*>([\s\S]*?)<\/table>/i

/** Whether this page is the full details - the history and the proof - rather
 *  than the open status alone, which the rebuilt site serves to a request it
 *  will not unlock, at the same address. */
export function palletwaysPageHasHistory(html: string): boolean {
  return NOTES_TABLE.test(html)
}

function noteRows(html: string): NoteRow[] {
  const table = NOTES_TABLE.exec(html)?.[1]
  if (!table) return []
  const rows: NoteRow[] = []
  for (const row of table.matchAll(ROW)) {
    const cells: string[] = []
    for (const cell of (row[1] ?? '').matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)) cells.push(cell[1] ?? '')
    // Type, Number, Barcode, Comments, Date, Time. The header row has no <td>.
    if (cells.length < 6) continue
    rows.push({
      type: textOf(cells[0] ?? ''),
      commentsHtml: cells[3] ?? '',
      date: textOf(cells[4] ?? ''),
      time: textOf(cells[5] ?? ''),
    })
  }
  return rows
}

/** The file one of their picture rows links to. Their own name for it, which
 *  is all show_pod.php wants. */
function podFile(commentsHtml: string): string | null {
  const m = /show_pod\.php\?[^"'>\s]*?file=([^"'&>\s]+)/i.exec(commentsHtml)
  if (!m?.[1]) return null
  try {
    return decodeURIComponent(m[1])
  } catch {
    return null
  }
}

/** The full-size picture, which they serve as a JPEG whatever the file is
 *  called - the delivery note is "….tif" and arrives as a JPEG. The bytes
 *  decide the type when it is kept (signature-capture.ts), not this name. */
export function palletwaysPodImageUrl(file: string): string {
  return `${ORIGIN}/show_pod.php?fullsize=true&file=${encodeURIComponent(file)}`
}

/** 'D/M/YYYY' and 'HH:MM' as their wall-clock 'YYYY-MM-DDTHH:MM:00'. */
function noteAt(date: string, time: string): string | null {
  const day = parsePalletwaysDate(date)
  return day && HHMM.test(time.trim()) ? `${day}T${time.trim()}:00` : null
}

/**
 * Everything the full-details page says.
 *
 * The status and due-by come off the same table the basic page has (with a
 * time this time). The notes table is their history, newest first: scans at
 * depots and hubs, the ETA they texted, and, once it is done, three rows that
 * are the proof of delivery - a "… POD" row with the receiver ("Alan @ 09:34
 * 2026-11-12" on a CLEAN POD; a damaged or short delivery is a different word
 * before POD), a "POD Photo" linking the photograph, and an "IMAGE SCANNED"
 * linking the signed delivery note.
 *
 * `delivered` stays null: which status words mean delivered is the owner's
 * setting, exactly as on the basic page. The proof is kept whenever that
 * setting says it has arrived.
 */
export function readPalletwaysDetails(html: string, timezone: string, dueBy: string): PalletwaysDetails | null {
  const base = readPalletwaysStatus(html, timezone, dueBy)
  if (!base.stage) return null

  const events: TrackingEvent[] = []
  let receivedBy: string | null = null
  let receivedAt: Date | null = null
  let photo: PalletwaysProofImage | null = null
  let deliveryNote: PalletwaysProofImage | null = null

  for (const row of noteRows(html)) {
    const at = noteAt(row.date, row.time)
    const file = podFile(row.commentsHtml)
    const comments = file ? '' : textOf(row.commentsHtml)

    if (file && /pod_photo/i.test(file)) {
      // Several photographs come numbered; the first one listed is kept.
      photo ??= { url: palletwaysPodImageUrl(file), label: 'delivery-photo' }
    } else if (file) {
      deliveryNote ??= { url: palletwaysPodImageUrl(file), label: 'delivery-note' }
    }

    // The receipt row. The name is the part before " @ HH:MM".
    if (/\bPOD$/i.test(row.type) && comments && receivedBy === null) {
      const name = comments.split(/\s+@\s+/)[0]?.trim() ?? ''
      if (name) {
        receivedBy = name
        receivedAt = at ? courierInstant(at, timezone) : null
      }
    }

    if (!at) continue
    events.push({ at, location: '', text: comments ? `${row.type}: ${comments}` : row.type })
  }

  // Their own window for the drop, once the delivering depot has planned the
  // round, which says far more than the service's "by 17:00".
  const eta = latestPalletwaysEta(html)
  const due = parsePalletwaysStatus(html)?.dueDate ?? null
  const etaFrom = eta && (!due || eta.date >= due) ? courierInstant(`${eta.date}T${eta.from}:00`, timezone) : null
  const etaTo = eta && etaFrom ? courierInstant(`${eta.date}T${eta.to}:00`, timezone) : null
  const window = etaFrom && etaTo ? { windowFrom: etaFrom, windowTo: etaTo } : {}

  // The rebuilt page's timeline is the history the customer reads: their own
  // plain words ("Arrived at the delivering depot", with the depot's name).
  // The notes are depot scans ("Baychecked at depot 95 B005E2EC5F by user
  // D095-RF8") and stand in only where there is no timeline - the old details
  // page. The receipt row's name wins over the card's "Signed by", which is
  // the same name with no row behind it.
  return {
    ...base,
    ...window,
    events: base.events.length > 0 ? base.events : events,
    receivedBy: receivedBy ?? base.receivedBy,
    receivedAt: receivedBy !== null ? receivedAt : base.receivedAt,
    etaAt: eta && etaFrom ? courierInstant(`${eta.date}T${eta.time}:00`, timezone) : null,
    photo,
    deliveryNote,
  }
}

/**
 * The newest "ETA" note: "Estimated Delivery Time: 09:24 on 12/11/2026Delivery
 * Window: 08:24 - 10:24" (no space before "Delivery", as served). The depot
 * texts the customer the same thing; it comes in on the morning of delivery,
 * and again if the round is replanned, newest first like every other note.
 *
 * Only the newest is read, and the caller ignores it when it is for an earlier
 * day than the one now due: that is the plan for an attempt that did not
 * happen, still sitting in the history.
 */
export function latestPalletwaysEta(html: string): { date: string; time: string; from: string; to: string } | null {
  for (const row of noteRows(html)) {
    if (!/^ETA$/i.test(row.type)) continue
    const m = /Estimated Delivery Time:\s*(\d{2}:\d{2})\s+on\s+(\d{1,2}\/\d{1,2}\/\d{4})\s*Delivery Window:\s*(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})/i
      .exec(textOf(row.commentsHtml))
    if (!m) return null
    const [, time = '', day = '', from = '', to = ''] = m
    const date = parsePalletwaysDate(day)
    if (!date || ![time, from, to].every((t) => HHMM.test(t)) || from >= to) return null
    return { date, time, from, to }
  }
  return null
}
