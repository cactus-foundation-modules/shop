// What a courier's page says about the delivery itself, beyond where it has
// got to: whose lorry is bringing it and how to reach them, what is on it, and
// the courier's own best guess at the time it will arrive.
//
// Palletways print all of it on the open tracking page, and until December 2026
// none of it reached the customer, who had to go to the courier's site to find
// the delivering depot's phone number - the one number that can actually move
// a pallet on the day. Kept as one jsonb column (migration 090) rather than six,
// because every field is something most couriers never give, and a reader that
// learns a seventh should not need a migration for it.
//
// Everything is nullable for the same reason as in reading.ts: a missing fact
// is one we were not told, never one to fill in.

import { z } from 'zod'

export type CarrierDetails = {
  /** The courier's own number for the consignment, beside the tracking ID. */
  consignmentNumber: string | null
  /** Pallets (or boxes) travelling, and their total weight. */
  units: number | null
  weightKg: number | null
  /** The depot doing the delivery, and their phone number as a UK number
   *  ('01634 270999'), where the courier prints one. */
  depotName: string | null
  depotPhone: string | null
  /** The courier's estimated arrival, as an ISO instant. Only ever set off a
   *  plan for the day it is due, so yesterday's ETA does not survive a missed
   *  attempt. */
  etaAt: string | null
}

export const EMPTY_CARRIER_DETAILS: CarrierDetails = {
  consignmentNumber: null,
  units: null,
  weightKg: null,
  depotName: null,
  depotPhone: null,
  etaAt: null,
}

/** Whether a reading told us anything at all. A read that learned nothing is
 *  not written, so the last good facts stay on the parcel. */
export function hasCarrierDetails(details: CarrierDetails | null | undefined): details is CarrierDetails {
  return Boolean(details && Object.values(details).some((v) => v !== null))
}

/** Checked on the way out of the database, like the history: a row of unknown
 *  shape reads as nothing known. */
const carrierDetailsSchema = z.object({
  consignmentNumber: z.string().nullable().catch(null),
  units: z.number().nullable().catch(null),
  weightKg: z.number().nullable().catch(null),
  depotName: z.string().nullable().catch(null),
  depotPhone: z.string().nullable().catch(null),
  etaAt: z.string().nullable().catch(null),
}).partial()

export function parseCarrierDetails(value: unknown): CarrierDetails | null {
  const parsed = carrierDetailsSchema.safeParse(value)
  if (!parsed.success) return null
  const details = { ...EMPTY_CARRIER_DETAILS, ...parsed.data }
  return hasCarrierDetails(details) ? details : null
}

/**
 * A phone number as a UK caller would dial it.
 *
 * Palletways print "0044 01634270999" - the international prefix with the
 * trunk 0 left in, which dials nowhere. Anything that is not, once tidied, a
 * ten or eleven digit UK number is given back as printed, trimmed, so a foreign
 * depot's number is not mangled into a wrong one.
 */
export function ukPhone(raw: string | null | undefined): string | null {
  const printed = (raw ?? '').replace(/\s+/g, ' ').trim()
  if (!printed || !/^[\d\s()+-]+$/.test(printed)) return null
  let digits = printed.replace(/\D/g, '')
  if (digits.startsWith('0044')) digits = digits.slice(4)
  else if (digits.startsWith('44') && printed.startsWith('+')) digits = digits.slice(2)
  if (!digits.startsWith('0')) digits = `0${digits}`
  if (!/^0\d{9,10}$/.test(digits)) return printed
  if (digits.length === 11 && digits.startsWith('02')) {
    return `${digits.slice(0, 3)} ${digits.slice(3, 7)} ${digits.slice(7)}`
  }
  if (digits.length === 11) return `${digits.slice(0, 5)} ${digits.slice(5)}`
  return `${digits.slice(0, 4)} ${digits.slice(4)}`
}

/** The tel: link for a number ukPhone tidied; '' for one it could not. */
export function telHref(phone: string | null | undefined): string {
  const digits = (phone ?? '').replace(/\s+/g, '')
  return /^0\d{9,10}$/.test(digits) ? `tel:+44${digits.slice(1)}` : ''
}
