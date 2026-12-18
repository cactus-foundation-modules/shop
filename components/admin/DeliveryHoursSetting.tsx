'use client'

import { useEffect, useState } from 'react'
import { InfoTip } from '@/components/admin/InfoTip'
import type { ShpConfig } from '@/modules/shop/lib/config'

// The hours the shop delivers in, which every delivery window a customer is
// told is trimmed to fit (clampToDeliveryHours in lib/delivery-slot.ts).
//
// On the Couriers tab because it is the courier's window it trims. One pair of
// times for the whole shop: it is the shop's promise to its customers, whoever
// is driving.
//
// Saved the same way the couriers are: the settings are read fresh immediately
// before the write and only these two fields are changed on that copy, so a
// courier saved in another tab a minute ago is not quietly put back.

type Hours = { start: string; end: string }

async function writeHours(hours: Hours): Promise<{ hours?: Hours; error?: string }> {
  try {
    const current = await fetch('/api/m/shop/admin/settings')
    if (!current.ok) return { error: `Couldn't load your settings (error ${current.status}). Please try again.` }
    const { config } = (await current.json()) as { config: ShpConfig }
    const res = await fetch('/api/m/shop/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...config, deliveryHoursStart: hours.start, deliveryHoursEnd: hours.end }),
    })
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null
      return { error: data?.error ?? `Couldn't save (error ${res.status}). Please try again.` }
    }
    const saved = (await res.json()) as { config: ShpConfig }
    return { hours: { start: saved.config.deliveryHoursStart ?? '', end: saved.config.deliveryHoursEnd ?? '' } }
  } catch {
    return { error: "Couldn't reach the server. Check your connection and try again." }
  }
}

function describe(hours: Hours): string {
  return hours.start && hours.end
    ? `Windows are trimmed to ${hours.start} to ${hours.end} before a customer sees them.`
    : 'Off: customers are told the courier’s window exactly as given.'
}

export function DeliveryHoursSetting() {
  const [saved, setSaved] = useState<Hours | null>(null)
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    fetch('/api/m/shop/admin/settings')
      .then(async (res) => {
        if (!res.ok) throw new Error('load')
        const { config } = (await res.json()) as { config: ShpConfig }
        if (!live) return
        const hours = { start: config.deliveryHoursStart ?? '', end: config.deliveryHoursEnd ?? '' }
        setSaved(hours)
        setStart(hours.start)
        setEnd(hours.end)
      })
      .catch(() => live && setError('Could not load your delivery hours. Refresh the page and try again.'))
    return () => { live = false }
  }, [])

  async function save(next: Hours) {
    setMessage('')
    setError('')
    if (Boolean(next.start) !== Boolean(next.end)) return setError('Fill in both times, or clear both to switch this off.')
    // 'HH:MM' strings compare correctly as text.
    if (next.start && next.end <= next.start) return setError('The last delivery time has to be after the first.')
    setSaving(true)
    const result = await writeHours(next)
    setSaving(false)
    if (result.error || !result.hours) return setError(result.error ?? 'Couldn’t save. Please try again.')
    setSaved(result.hours)
    setStart(result.hours.start)
    setEnd(result.hours.end)
    setMessage(result.hours.start ? 'Delivery hours saved.' : 'Delivery hours switched off.')
  }

  if (saved === null) return error ? <p className="scr-status scr-status--err" role="alert">{error}</p> : null

  const changed = start !== saved.start || end !== saved.end

  return (
    <div className="scr-van">
      <div className="scr-main">
        <div className="scr-name">
          Delivery hours
          <InfoTip>
            The hours you deliver in. Any delivery window you pass on to a customer - in emails, on their
            order page and from your assistants - is trimmed to fit: with 08:00 to 18:00, a courier&rsquo;s
            07:00 to 10:00 becomes 08:00 to 10:00, and 17:00 to 19:00 becomes 17:00 to 18:00. A window wholly
            outside your hours is passed on as the courier gave it. Leave both empty to pass every window on
            untouched.
          </InfoTip>
        </div>
        <p className="scr-van-hint">{describe(saved)}</p>
        <div className="scr-hours">
          <label>
            <span>From</span>
            <input type="time" value={start} onChange={(e) => setStart(e.target.value)} disabled={saving} />
          </label>
          <label>
            <span>To</span>
            <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} disabled={saving} />
          </label>
        </div>
        {message && <p className="scr-status scr-status--ok" role="status">{message}</p>}
        {error && <p className="scr-status scr-status--err" role="alert">{error}</p>}
      </div>
      <div className="scr-van-actions">
        <button type="button" className="btn btn-primary btn-sm" disabled={saving || !changed} onClick={() => save({ start, end })}>
          Save
        </button>
        {saved.start && (
          <button type="button" className="btn btn-secondary btn-sm" disabled={saving} onClick={() => save({ start: '', end: '' })}>
            Switch off
          </button>
        )}
      </div>
    </div>
  )
}
