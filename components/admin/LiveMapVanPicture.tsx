'use client'

import { useEffect, useState } from 'react'
import { InfoTip } from '@/components/admin/InfoTip'
import { MediaPickerModal } from '@/modules/shop/components/admin/MediaPickerModal'
import type { ShpConfig } from '@/modules/shop/lib/config'

// The picture of the van on the customer's live delivery map.
//
// On the Couriers tab because that is where everything about the van already
// lives. One picture for the whole shop rather than one per courier: it is the
// shop's own mascot on the shop's own page, whoever is actually driving.
//
// Saved the same way the couriers are: the settings are read fresh immediately
// before the write and only this one field is changed on that copy, so a
// courier saved in another tab a minute ago is not quietly put back.

async function writePicture(url: string): Promise<{ url?: string; error?: string }> {
  try {
    const current = await fetch('/api/m/shop/admin/settings')
    if (!current.ok) return { error: `Couldn't load your settings (error ${current.status}). Please try again.` }
    const { config } = (await current.json()) as { config: ShpConfig }
    const res = await fetch('/api/m/shop/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...config, liveMapVanImageUrl: url }),
    })
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null
      return { error: data?.error ?? `Couldn't save (error ${res.status}). Please try again.` }
    }
    const saved = (await res.json()) as { config: ShpConfig }
    return { url: saved.config.liveMapVanImageUrl ?? '' }
  } catch {
    return { error: "Couldn't reach the server. Check your connection and try again." }
  }
}

export function LiveMapVanPicture() {
  const [url, setUrl] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    fetch('/api/m/shop/admin/settings')
      .then(async (res) => {
        if (!res.ok) throw new Error('load')
        const { config } = (await res.json()) as { config: ShpConfig }
        if (live) setUrl(config.liveMapVanImageUrl ?? '')
      })
      .catch(() => live && setError('Could not load the van picture. Refresh the page and try again.'))
    return () => { live = false }
  }, [])

  async function save(next: string) {
    setSaving(true)
    setMessage('')
    setError('')
    const result = await writePicture(next)
    setSaving(false)
    if (result.error) return setError(result.error)
    setUrl(result.url ?? '')
    setMessage(next ? 'Van picture saved.' : 'Back to the plain arrow.')
  }

  if (url === null) return error ? <p className="scr-status scr-status--err" role="alert">{error}</p> : null

  return (
    <div className="scr-van">
      <div className="scr-van-preview" aria-hidden="true">
        {url
          // A media-library address, shown as it is: next/image would want
          // every storage host listed in advance.
          // eslint-disable-next-line @next/next/no-img-element -- media library URL, host not known ahead
          ? <img src={url} alt="" />
          : <span className="scr-van-arrow">&#x27A4;</span>}
      </div>
      <div className="scr-main">
        <div className="scr-name">
          Van on the live map
          <InfoTip>
            While a courier you follow is out with a parcel, the customer&rsquo;s order page shows a map
            with the van on it. Choose a picture to draw instead of the plain arrow - a square one with
            a see-through background looks best. The arrow turns to show which way the van is heading;
            a picture stays upright.
          </InfoTip>
        </div>
        <p className="scr-van-hint">{url ? 'Your own picture.' : 'The plain arrow, turning with the van.'}</p>
        {message && <p className="scr-status scr-status--ok" role="status">{message}</p>}
        {error && <p className="scr-status scr-status--err" role="alert">{error}</p>}
      </div>
      <div className="scr-van-actions">
        <button type="button" className="btn btn-secondary btn-sm" disabled={saving} onClick={() => setPicking(true)}>
          {url ? 'Change picture' : 'Choose picture'}
        </button>
        {url && (
          <button type="button" className="btn btn-secondary btn-sm" disabled={saving} onClick={() => save('')}>
            Use the arrow
          </button>
        )}
      </div>

      {picking && (
        <MediaPickerModal
          onClose={() => setPicking(false)}
          onAdd={(items) => {
            // One picture, so only the first pick counts.
            const first = items[0]
            setPicking(false)
            if (first) void save(first.url)
          }}
        />
      )}
    </div>
  )
}
