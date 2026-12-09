'use client'

// What stands where the quantity stepper and the buy button would be, once the
// thing has sold out: the heading, the day it is due back (if anybody has said
// and the day is still ahead), and an email box for an alert when it returns.
//
// Drawn by shop's own buy row for a plain product, and by any module that owns
// the purchase area for its products (shop-variations draws it for the chosen
// combination, passing that combination's child row as `variantProductId`). One
// component, so the wording and the date rule are the same everywhere. The view
// comes from lib/sold-out.ts, worked out on the server from the shop's settings.

import { useId, useState, useSyncExternalStore } from 'react'
import { restockSentence, type SoldOutView } from '@/modules/shop/lib/sold-out'

const CSS = `
.ssop{margin-top:22px;display:grid;gap:10px}
.ssop-h{margin:0;font-weight:600;color:var(--color-text-muted)}
.ssop-date{margin:0;font-weight:600;color:var(--color-fg)}
.ssop-p{margin:0;font-size:14px;color:var(--color-text-muted)}
.ssop-row{display:flex;gap:10px;flex-wrap:wrap}
.ssop-input{flex:1;min-width:200px;height:52px;padding:0 18px;border-radius:9999px;border:1px solid var(--color-border);background:var(--color-surface);color:var(--color-fg);font:inherit;font-size:16px}
.ssop-input:focus{outline:2px solid var(--color-primary);outline-offset:0;border-color:var(--color-primary)}
.ssop-btn{height:52px;padding:0 26px;border:none;border-radius:9999px;font:inherit;font-weight:600;font-size:16px;cursor:pointer}
.ssop-btn:disabled{opacity:.6;cursor:not-allowed}
.ssop-ok{margin:0;font-size:14px;color:var(--color-success)}
.ssop-err{margin:0;font-size:14px;color:var(--color-danger)}
`

// The browser's own calendar day, to drop a date that went by while the page
// sat in a cache. Read through useSyncExternalStore so hydration uses the
// server's day (the two renders agree) and the browser's takes over after.
const noSubscribe = () => () => {}
function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export type SoldOutPanelProps = {
  view: SoldOutView
  // The listing the page is for.
  productId: string
  // The variation the shopper has chosen, where the listing has them.
  variantProductId?: string | null
  // 'YYYY-MM-DD' or null. The panel decides whether it is worth saying.
  restockDate?: string | null
}

// A caller drawing this for a chosen combination keys it by the combination,
// so picking another one starts the form afresh: a different alert.
export function SoldOutPanel({ view, productId, variantProductId, restockDate }: SoldOutPanelProps) {
  const inputId = useId()
  const today = useSyncExternalStore(noSubscribe, localToday, () => view.today)
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState<'idle' | 'submitting' | 'submitted' | 'error'>('idle')

  const dateLine = restockSentence({ ...view, today: today > view.today ? today : view.today }, restockDate)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!email.trim() || status === 'submitting') return
    setStatus('submitting')
    try {
      const res = await fetch('/api/m/shop/public/back-in-stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId, variantProductId: variantProductId ?? null, email: email.trim() }),
      })
      setStatus(res.ok ? 'submitted' : 'error')
    } catch {
      setStatus('error')
    }
  }

  return (
    <div className="ssop">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <p className="ssop-h">{view.heading}</p>
      {dateLine && <p className="ssop-date">{dateLine}</p>}
      {view.signup && (status === 'submitted' ? (
        <p className="ssop-ok" role="status">{view.thanks}</p>
      ) : (
        <form onSubmit={submit} className="ssop" style={{ marginTop: 0 }}>
          {view.prompt && <label className="ssop-p" htmlFor={inputId}>{view.prompt}</label>}
          <div className="ssop-row">
            <input
              id={inputId}
              type="email"
              required
              autoComplete="email"
              className="ssop-input"
              placeholder={view.placeholder}
              aria-label={view.prompt ? undefined : view.placeholder}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            {/* Inherits the site's primary button fill, like Add to basket. */}
            <button type="submit" className="ssop-btn" disabled={status === 'submitting'}>{view.button}</button>
          </div>
          {status === 'error' && <p className="ssop-err" role="alert">That did not go through. Please check the address and try again.</p>}
        </form>
      ))}
    </div>
  )
}
