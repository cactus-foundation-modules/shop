'use client'

import { useState } from 'react'
import { PREVIEW_LINK_PARAM, PREVIEW_LINK_VALUE } from '@/modules/shop/lib/supplier-preview-link'

// What a visitor sees on a draft product's address when the owner has set a
// preview password and this browser has not typed it yet. Deliberately says
// nothing about the product itself - not its name, not its picture - since the
// whole point of a draft is that it is not public.

export function SupplierPreviewPasswordForm({ slug }: { slug: string }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!password.trim()) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/m/shop/public/products/preview-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, password }),
      })
      if (res.ok) {
        // Land on the address carrying the cache-skipping key rather than
        // reloading this one: a CDN may hold a copy of this very form at the
        // plain address, and it does not look at cookies.
        const url = new URL(window.location.href)
        url.searchParams.set(PREVIEW_LINK_PARAM, PREVIEW_LINK_VALUE)
        window.location.replace(url.toString())
        return
      }
      const body = (await res.json().catch(() => null)) as { error?: string } | null
      setError(body?.error ?? 'That did not work. Please try again.')
    } catch {
      setError('Could not reach the site. Please check your connection and try again.')
    }
    setBusy(false)
  }

  return (
    <div style={{ maxWidth: 420, margin: '0 auto', padding: '4rem 1.5rem' }}>
      <h1 style={{ fontSize: '1.5rem', margin: '0 0 0.5rem', color: 'var(--color-text)' }}>Preview</h1>
      <p style={{ margin: '0 0 1.5rem', color: 'var(--color-text-muted)' }}>
        This product is not on sale yet. If you have been given a password to preview it, enter it below.
      </p>
      <form onSubmit={submit}>
        <label htmlFor="shop-preview-password" style={{ display: 'block', marginBottom: '0.375rem', color: 'var(--color-text)' }}>
          Password
        </label>
        <input
          id="shop-preview-password"
          type="password"
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'shop-preview-password-error' : undefined}
          style={{
            width: '100%',
            padding: '0.625rem 0.75rem',
            border: '1px solid var(--color-border)',
            borderRadius: 6,
            background: 'var(--color-bg)',
            color: 'var(--color-text)',
            font: 'inherit',
          }}
        />
        {error && (
          <p id="shop-preview-password-error" role="alert" style={{ margin: '0.5rem 0 0', color: 'var(--color-danger)' }}>
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy || !password.trim()} style={{ marginTop: '1rem' }}>
          {busy ? 'Checking…' : 'View product'}
        </button>
      </form>
    </div>
  )
}
