'use client'

import { useEffect, useState } from 'react'

// Sidebar card on a DRAFT product: an optional password that lets people
// without an account (a supplier, a partner) see the draft's page. Saves on
// its own, apart from the main Save button - see the admin preview-password
// route for why. lib/supplier-preview.ts has the storefront half.

const MIN = 6
// No 0/O, 1/l/I: this gets read out over the phone and typed from an email.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function generatePassword(): string {
  const bytes = new Uint32Array(10)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (n) => ALPHABET[n % ALPHABET.length]).join('')
}

export function SupplierPreviewCard({ productId, pageUrl }: { productId: string; pageUrl: string | null }) {
  const [saved, setSaved] = useState<string | null | undefined>(undefined)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let live = true
    fetch(`/api/m/shop/admin/products/${productId}/preview-password`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((body: { password: string | null }) => {
        if (!live) return
        setSaved(body.password)
        setDraft(body.password ?? '')
      })
      .catch(() => live && setError('Could not load the preview password.'))
    return () => {
      live = false
    }
  }, [productId])

  async function store(password: string | null) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/m/shop/admin/products/${productId}/preview-password`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      const body = (await res.json().catch(() => null)) as { password?: string | null; error?: string } | null
      if (!res.ok) {
        setError(body?.error ?? 'Could not save the password.')
      } else {
        const next = body?.password ?? null
        setSaved(next)
        setDraft(next ?? '')
        setCopied(false)
      }
    } catch {
      setError('Could not reach the site. Please try again.')
    }
    setBusy(false)
  }

  async function copy() {
    if (!saved || !pageUrl) return
    try {
      await navigator.clipboard.writeText(`${pageUrl}\nPassword: ${saved}`)
      setCopied(true)
    } catch {
      setError('Could not copy. Select the link and password by hand instead.')
    }
  }

  if (saved === undefined && !error) return null

  const trimmed = draft.trim()
  const changed = trimmed !== (saved ?? '')
  const tooShort = trimmed.length > 0 && trimmed.length < MIN

  return (
    <div className="spe-card">
      <h2 className="spe-card-title">Supplier preview</h2>
      <p className="spe-hint" style={{ marginBottom: '0.75rem' }}>
        {saved
          ? 'Anyone with the link and this password can see this draft. It stays hidden from search engines and cannot be bought.'
          : 'Add a password to let a supplier see this draft before it goes on sale. Everyone else still gets a page-not-found.'}
      </p>
      <div className="spe-field">
        <label htmlFor="spe-preview-password" className="spe-hint">Password</label>
        <input
          id="spe-preview-password"
          className="spe-control"
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-invalid={tooShort ? true : undefined}
          placeholder="No password set"
        />
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.625rem' }}>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDraft(generatePassword())} disabled={busy}>
          Make one up
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => void store(trimmed)}
          disabled={busy || !changed || trimmed.length < MIN}
        >
          {busy ? 'Saving…' : saved ? 'Change password' : 'Set password'}
        </button>
        {saved && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void store(null)} disabled={busy}>
            Turn off
          </button>
        )}
      </div>
      {tooShort && <p className="spe-hint" style={{ marginTop: '0.5rem' }}>Use at least {MIN} characters.</p>}
      {saved && pageUrl && (
        <div style={{ marginTop: '0.75rem' }}>
          <p className="spe-hint" style={{ wordBreak: 'break-all' }}>{pageUrl}</p>
          <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: '0.5rem' }} onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy link and password'}
          </button>
        </div>
      )}
      {saved && (
        <p className="spe-hint" style={{ marginTop: '0.75rem' }}>
          Changing or turning off the password locks out everyone you gave the old one to.
        </p>
      )}
      {error && <p className="spe-error" role="alert" style={{ marginTop: '0.5rem' }}><span aria-hidden>⚠</span>{error}</p>}
    </div>
  )
}
