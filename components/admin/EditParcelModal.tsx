'use client'

import { useState } from 'react'
import {
  ParcelDetailsFields,
  parcelDetailsPayload,
  type CourierOption,
  type ParcelDetails,
} from '@/modules/shop/components/admin/ParcelDetailsFields'
import { dpdFollowLink } from '@/modules/shop/lib/tracking/dpd-follow-link'
import { clearsCourierBooking, courierPrefill, prefillUsed, withoutUntouchedPrefill } from '@/modules/shop/lib/courier-booking-prefill'
import type { ConsignmentParcel } from '@/modules/shop/lib/consignment-parcels'

// Filling in a parcel after it has gone.
//
// The case this exists for: a courier that books the DAY when it collects and
// confirms the four-hour WINDOW the evening before. By the time the window is
// known there is nothing left to dispatch, so the only honest thing to do is
// edit the parcel that already went - recording a second one would tell the
// customer their order had been split in two.
//
// What is in the parcel is not editable here on purpose. Those quantities are
// what every cap in createShipment polices, under a lock, against refunds
// landing at the same moment; changing them means undoing the dispatch and
// recording it again so all of that runs.

export type EditableParcel = {
  id: string
  courierId: string | null
  carrier: string | null
  trackingNumber: string | null
  trackingUrl: string | null
  trackingShortCode: string | null
  deliveryDate: string | null
  deliverySlotStart: string | null
  deliverySlotEnd: string | null
  notes: string | null
  /** Set once the customer has been told the window. */
  slotNotifiedAt: string | null
  /** Which window that email carried, 'YYYY-MM-DD HH:MM-HH:MM' (migration
   *  072). Optional so a response from an older deployment still renders. */
  slotNotifiedWindow?: string | null
  /** The day and window the customer reads now, typed in or the courier's
   *  own. Optional for the same reason. */
  booking?: { date: string; slotStart: string | null; slotEnd: string | null }
  /** The booking as an email would word it: no courier times where their
   *  tracking page shows a holding window (AIT). Optional for the same
   *  reason; `booking` stands in when it is missing. */
  emailBooking?: { date: string; slotStart: string | null; slotEnd: string | null }
  /** Set once the customer has been told tracking the parcel went out without.
   *  Optional so a response from an older deployment still renders. */
  trackingNotifiedAt?: string | null
  /** Recorded from a supplier's tracking while the shop was set to "record
   *  only": the customer has been told nothing about it, and nothing that
   *  follows from it tells them. Optional for the same reason as above. */
  quietCustomerEmails?: boolean
  /** A delay reported on this parcel and still open (lib/delivery-delay.ts),
   *  from the dispatch GET. A new day saved here answers it, and sends the
   *  'new date' email rather than the ordinary ones. Optional for the same
   *  reason as above. */
  delayOpen?: 'today' | 'rebooking' | null
  /** The boxes a DPD delivery travels as (migration 074). Optional so a
   *  response from an older deployment still renders. */
  consignmentNumber?: string | null
  consignmentParcels?: ConsignmentParcel[] | null
  /** Links saved while DPD would not place them (migration 078). */
  pendingParcelLinks?: string[]
}

export function EditParcelModal({ orderId, parcel, couriers, onClose, onDone }: {
  orderId: string
  parcel: EditableParcel
  couriers: CourierOption[]
  onClose: () => void
  onDone: () => void
}) {
  // The link as the form opens with it, which is the link the parcel's boxes
  // were found from. Changed in the form, it is another delivery.
  const openingLink = parcel.trackingShortCode?.trim()
    ? dpdFollowLink(parcel.trackingShortCode.trim())
    : parcel.trackingUrl ?? ''
  // The day and window the order page shows, where tracking found them and the
  // parcel has none of its own (lib/courier-booking-prefill.ts). Left as filled,
  // they go back blank on save and the parcel keeps following the courier.
  // The page's booking, not the email wording: a holding window (AIT) is shown
  // here as the page shows it (order DW000288, 19 November 2026: the form
  // opened with the day and no times beside a window the page was showing).
  // Its times still never reach an email unless somebody changes them, since
  // untouched filled values go back blank on save.
  const [prefill] = useState(() => courierPrefill(parcel, parcel.booking ?? parcel.emailBooking))
  const fromTracking = prefillUsed(parcel, prefill)
  // The window filled is one the courier treats as a placeholder until they
  // email the real one (lib/tracking/provisional-window.ts).
  const provisionalWindow = Boolean(prefill.deliverySlotStart && !parcel.deliverySlotStart
    && parcel.emailBooking && !parcel.emailBooking.slotStart)
  const [details, setDetails] = useState<ParcelDetails>({
    courierId: parcel.courierId ?? '',
    carrier: parcel.carrier ?? '',
    trackingNumber: parcel.trackingNumber ?? '',
    // A parcel recorded before the follow-my-parcel link had a box of its own
    // to leave - its code saved separately, beside a long tracking address -
    // shows the link the code stands for, since that is now the one to keep.
    trackingUrl: openingLink,
    deliveryDate: prefill.deliveryDate,
    deliverySlotStart: prefill.deliverySlotStart,
    deliverySlotEnd: prefill.deliverySlotEnd,
    notes: parcel.notes ?? '',
    parcelLinks: [],
  })
  const [emailCustomer, setEmailCustomer] = useState(true)
  const [emailTracking, setEmailTracking] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // What a save would send, which is what every email decision below is judged
  // on: the courier's own values, untouched, are not a booking by the shop.
  const sent = withoutUntouchedPrefill(details, parcel, prefill)
  // The courier's day emptied out: saving cannot remove it (see
  // clearsCourierBooking), so the form says what will.
  const clearedCourierDay = clearsCourierBooking(details, parcel, prefill)

  // The email only goes out on the save that first completes a window, and only
  // once per parcel. Saying so here stops an owner tidying up a typo and
  // wondering whether they have just emailed the customer all over again.
  const alreadyTold = Boolean(parcel.slotNotifiedAt)
  // ...unless this save moves it. A customer told one window whose courier has
  // since rebooked them needs the new one; the server sends it only when the
  // day or times the customer would read have really changed.
  // Judged the way the server judges it (windowMovedSinceTold): against the
  // window the email carried where that is recorded, otherwise against what
  // the customer reads now - so the box never offers an email that will not go.
  // With the time boxes empty, the window saved is the courier's own for the
  // parcel's day, which may have moved since the email (maybeSendSlotEmail) -
  // except on a courier whose page shows a holding window, which is never
  // emailed, so emailBooking carries no times for it.
  const booking = parcel.emailBooking ?? parcel.booking
  const courierWindow = !sent.deliverySlotStart && !sent.deliverySlotEnd
    && booking?.slotStart && booking.slotEnd
    && sent.deliveryDate === booking.date && sent.deliveryDate === (parcel.deliveryDate ?? '')
    ? `${booking.date} ${booking.slotStart}-${booking.slotEnd}`
    : ''
  const formWindow = sent.deliveryDate && sent.deliverySlotStart && sent.deliverySlotEnd
    ? `${sent.deliveryDate} ${sent.deliverySlotStart}-${sent.deliverySlotEnd}`
    : courierWindow
  const shownWindow = booking
    ? (booking.date && booking.slotStart && booking.slotEnd
      ? `${booking.date} ${booking.slotStart}-${booking.slotEnd}`
      : '')
    : `${parcel.deliveryDate ?? ''} ${parcel.deliverySlotStart ?? ''}-${parcel.deliverySlotEnd ?? ''}`
  const windowMoved = alreadyTold && Boolean(formWindow)
    && formWindow !== (parcel.slotNotifiedWindow || shownWindow)
  // A new day on a delayed parcel is the news the delay promised, and goes
  // whatever was told about the window that fell through.
  const answersDelay = Boolean(parcel.delayOpen) && Boolean(sent.deliveryDate)
    && sent.deliveryDate !== (parcel.deliveryDate ?? '')
  // The times still in the form were for the day that was missed. Saved
  // against the new day unchanged, the customer would be told them for it.
  const staleTimes = answersDelay && Boolean(sent.deliverySlotStart || sent.deliverySlotEnd)
    && sent.deliverySlotStart === (parcel.deliverySlotStart ?? '')
    && sent.deliverySlotEnd === (parcel.deliverySlotEnd ?? '')
  const windowComplete = Boolean(sent.deliveryDate && sent.deliverySlotStart && sent.deliverySlotEnd)
  // Until the window is in, the day alone is worth an email whenever it is new
  // or has moved - the window email follows once the times are filled in.
  // The courier's day with no times, filled in above and saved back blank, is
  // told on this save when nobody has been told anything yet - judged as the
  // server judges it (maybeSendUntoldCourierDay). Order DW000284: the box was
  // ticked over the courier's day and the save had nothing to send.
  const untoldCourierDay = !alreadyTold && !parcel.deliveryDate && Boolean(prefill.deliveryDate)
    && !sent.deliveryDate && !sent.deliverySlotStart && !sent.deliverySlotEnd && !prefill.deliverySlotStart
  const dayChanged = (Boolean(sent.deliveryDate) && sent.deliveryDate !== (parcel.deliveryDate ?? '')) || untoldCourierDay
  // A new day with no times, on a parcel whose window was already told: the
  // email named a day that no longer stands, so the day email is offered -
  // judged as the server judges it (maybeSendDayEmail, `rebooking`). Order
  // DW000285: moved from Friday to Thursday, and the form said it had nothing
  // to send.
  const toldDay = parcel.slotNotifiedWindow ? parcel.slotNotifiedWindow.slice(0, 10) : null
  const dayMovedAfterTold = alreadyTold && !windowMoved && dayChanged && !windowComplete
    && sent.deliveryDate !== toldDay
  const emailHint = windowComplete
    ? ''
    : dayChanged
      ? ' (the day now, the time once you have it)'
      : ' (needs a new day, or a date and both times)'

  // The tracking half, which is a different question asked on a different day.
  // Offered only on a parcel that went out WITHOUT anything to follow: one
  // dispatched with its number already on it said so in its dispatch note, and
  // a second email repeating it is noise. A courier name is not tracking - it
  // is who has the box - so it does not count towards either side of this.
  const hadTracking = Boolean(parcel.trackingNumber?.trim() || parcel.trackingUrl?.trim() || parcel.trackingShortCode?.trim())
  const hasTrackingNow = Boolean(details.trackingNumber.trim() || details.trackingUrl.trim())
  const trackingAlreadyTold = Boolean(parcel.trackingNotifiedAt)
  const offerTrackingEmail = !hadTracking && !trackingAlreadyTold

  const quiet = Boolean(parcel.quietCustomerEmails)
  const [sendingNote, setSendingNote] = useState(false)
  // Saving a day on a quiet parcel tells nobody, which left no way to say
  // "and email them" at the point of saving. Ticked, the save is followed by
  // the dispatch note, which carries the delivery day and takes the parcel off
  // quiet. Unticked by default: quiet was a choice, so telling is too.
  const [sendNoteWithSave, setSendNoteWithSave] = useState(false)

  // A quiet parcel's customer has been told nothing. This tells them - the
  // dispatch note a parcel recorded by hand would have sent - and from then on
  // the parcel behaves like any other.
  async function postDispatchNote(): Promise<string | null> {
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/dispatch/send-note`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shipmentId: parcel.id }),
    })
    if (res.ok) return null
    return (await res.json().catch(() => ({}))).error ?? 'Could not send the dispatch note'
  }

  async function sendDispatchNote() {
    setSendingNote(true)
    setError(null)
    const failure = await postDispatchNote()
    setSendingNote(false)
    if (failure) {
      setError(failure)
      return
    }
    onDone()
  }

  async function save() {
    setSaving(true)
    setError(null)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/dispatch`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shipmentId: parcel.id, ...parcelDetailsPayload(sent), emailCustomer, emailTracking }),
    })
    if (!res.ok) {
      setSaving(false)
      setError((await res.json().catch(() => ({}))).error ?? 'Could not save this parcel')
      return
    }
    if (quiet && sendNoteWithSave) {
      const failure = await postDispatchNote()
      if (failure) {
        setSaving(false)
        setError(`Parcel saved, but the customer was not emailed: ${failure}`)
        return
      }
    }
    setSaving(false)
    onDone()
  }

  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'var(--color-overlay)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div style={{ background: 'var(--color-surface)', borderRadius: 8, width: '90vw', maxWidth: 560, maxHeight: '85vh', display: 'flex', flexDirection: 'column', boxShadow: '0 25px 50px -12px rgba(0,0,0,.25)' }}>
        <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid var(--color-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>Parcel details</h3>
          <button type="button" aria-label="Close" onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1.25rem', color: 'var(--color-text-secondary)' }}>×</button>
        </div>

        <div style={{ padding: '1.25rem', overflowY: 'auto', display: 'grid', gap: '0.75rem' }}>
          <p style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}>
            For a courier that confirms the delivery day and the time window separately, or that
            issues a tracking number after it has collected. What is in the parcel cannot be changed
            here - undo the dispatch and record it again for that.
          </p>
          {error && <p style={{ color: 'var(--color-danger)', fontSize: '0.875rem' }}>{error}</p>}

          {quiet && (
            <div style={{ fontSize: '0.8125rem', background: 'var(--color-bg-subtle)', borderRadius: 6, padding: '0.5rem 0.75rem', display: 'grid', gap: '0.5rem' }}>
              <span>
                Recorded from your supplier&rsquo;s tracking while the shop was set to record it without telling anybody,
                so the customer has not been told about this parcel - and will not be, by email, until you send its
                dispatch note. Saving here changes the details only.
              </span>
              <span>
                <button type="button" className="btn btn-secondary btn-sm" disabled={sendingNote} onClick={sendDispatchNote}>
                  {sendingNote ? 'Sending…' : 'Send dispatch note'}
                </button>
              </span>
            </div>
          )}

          <ParcelDetailsFields
            couriers={couriers}
            value={details}
            onChange={setDetails}
            consignment={{ number: parcel.consignmentNumber ?? null, parcels: parcel.consignmentParcels ?? null, pendingLinks: parcel.pendingParcelLinks?.length ?? 0 }}
            consignmentLink={openingLink}
          />

          {clearedCourierDay && (
            <p style={{ fontSize: '0.8125rem', background: 'var(--color-bg-subtle)', borderRadius: 6, padding: '0.5rem 0.75rem' }}>
              That day is the courier&rsquo;s own, from their tracking, so clearing it here will not remove
              it - it shows again as soon as you save. If the delivery did not happen, close this and use
              {' '}<strong>Report a delay</strong> instead: the courier&rsquo;s day is then treated as missed, and the
              new day shows once you give it or the courier books one.
            </p>
          )}

          {fromTracking && !clearedCourierDay && (
            <p style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}>
              The delivery day{prefill.deliverySlotStart && !parcel.deliverySlotStart ? ' and window' : ''} above
              came from the courier&rsquo;s tracking. Leave it as it is and the parcel keeps following their
              tracking; change it and yours stands instead.
              {provisionalWindow && ' The courier counts that window as provisional until they email the real one, so it is not emailed to the customer as it stands.'}
            </p>
          )}

          {offerTrackingEmail && !quiet && (
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <input type="checkbox" checked={emailTracking} onChange={(e) => setEmailTracking(e.target.checked)} />
              Let the customer know the tracking{hasTrackingNow ? '' : ' (needs a number or a link)'}
            </label>
          )}

          {trackingAlreadyTold && (
            <p style={{ fontSize: '0.8125rem', background: 'var(--color-bg-subtle)', borderRadius: 6, padding: '0.5rem 0.75rem' }}>
              The customer has already been sent this parcel&rsquo;s tracking, so saving again will not
              send it a second time.
            </p>
          )}

          {staleTimes && (
            <p style={{ fontSize: '0.8125rem', background: 'var(--color-bg-subtle)', borderRadius: 6, padding: '0.5rem 0.75rem' }}>
              The window times above are still the ones for the day that was missed. Change or clear
              them, or the customer will be told them for the new day.
            </p>
          )}

          {quiet ? (
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <input type="checkbox" checked={sendNoteWithSave} onChange={(e) => setSendNoteWithSave(e.target.checked)} />
              {sent.deliveryDate
                ? 'Email the customer after saving - the dispatch note, with this delivery day'
                : 'Email the customer after saving - the dispatch note'}
            </label>
          ) : answersDelay ? (
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <input type="checkbox" checked={emailCustomer} onChange={(e) => setEmailCustomer(e.target.checked)} />
              Email the customer their new delivery date
            </label>
          ) : windowMoved ? (
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <input type="checkbox" checked={emailCustomer} onChange={(e) => setEmailCustomer(e.target.checked)} />
              Email the customer their new delivery window
            </label>
          ) : dayMovedAfterTold ? (
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <input type="checkbox" checked={emailCustomer} onChange={(e) => setEmailCustomer(e.target.checked)} />
              Email the customer their new delivery day (the time follows once you have it)
            </label>
          ) : alreadyTold ? (
            <p style={{ fontSize: '0.8125rem', background: 'var(--color-bg-subtle)', borderRadius: 6, padding: '0.5rem 0.75rem' }}>
              The customer has already been told this delivery window, so saving again will not email
              them a second time. Change the day or times and they will be offered the new one.
            </p>
          ) : (
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <input type="checkbox" checked={emailCustomer} onChange={(e) => setEmailCustomer(e.target.checked)} />
              Email the customer their delivery day and time{emailHint}
            </label>
          )}
        </div>

        <div style={{ padding: '0.75rem 1.25rem', borderTop: '1px solid var(--color-border)', display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={save}>
            {saving ? 'Saving…' : 'Save parcel'}
          </button>
        </div>
      </div>
    </div>
  )
}
