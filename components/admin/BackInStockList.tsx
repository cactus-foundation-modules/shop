'use client'

// Who has asked to be told when something is back in stock: the list behind the
// "Back in stock" filter on the Product questions screen, and the whole of the
// standalone back-in-stock page a product's "N waiting" link opens. One list, so
// the two places cannot drift apart.
//
// "Still waiting" is the default view - the people the shop owes an email - with
// "Everyone" beside it for the ones already told.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useProductUrlStyle } from '@/modules/shop/components/admin/use-product-url-style'
import { productHref } from '@/modules/shop/lib/product-url'

type Subscription = {
  id: string
  productId: string
  email: string
  notifiedAt: string | null
  createdAt: string
  // The variation asked about, where there is one: its own name carries the
  // combination ("Desk - 160cm / Walnut"). Null for the product as a whole.
  variantProductId: string | null
  productName: string | null
  productSlug: string | null
  variantName: string | null
}

const PER_PAGE = 50

const dateFormat = (value: string) =>
  new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export function BackInStockList({ productId, onWaitingTotal }: { productId?: string; onWaitingTotal?: (n: number) => void }) {
  const urlStyle = useProductUrlStyle()
  const [waitingOnly, setWaitingOnly] = useState(true)
  const [page, setPage] = useState(1)
  const [rows, setRows] = useState<Subscription[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // Only the newest load may answer, so a quick switch between views cannot
  // leave the list showing the one that is no longer lit.
  const loadSeq = useRef(0)

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    const params = new URLSearchParams({ page: String(page) })
    if (productId) params.set('productId', productId)
    if (waitingOnly) params.set('waiting', '1')
    try {
      const res = await fetch(`/api/m/shop/admin/back-in-stock?${params}`)
      if (!res.ok) throw new Error('load failed')
      const data = (await res.json()) as { subscriptions: Subscription[]; total: number; waitingTotal: number }
      if (seq !== loadSeq.current) return
      setRows(data.subscriptions)
      setTotal(data.total)
      setError('')
      onWaitingTotal?.(data.waitingTotal)
    } catch {
      if (seq === loadSeq.current) setError('The back-in-stock requests could not be loaded.')
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }, [page, productId, waitingOnly, onWaitingTotal])

  // eslint-disable-next-line react-hooks/set-state-in-effect -- delegating to an async helper; every setState is after an await
  useEffect(() => { void load() }, [load])

  const pages = Math.max(1, Math.ceil(total / PER_PAGE))

  return (
    <div>
      <p style={{ color: 'var(--color-text-secondary)', marginTop: 0 }}>
        Shoppers who left their email on a sold-out product. Each is emailed automatically when what they asked for is
        back, so there is nothing to do here but watch the list.
      </p>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', margin: '0 0 1rem' }}>
        {([[true, 'Still waiting'], [false, 'Everyone']] as const).map(([value, label]) => (
          <button
            key={label}
            type="button"
            className={`btn btn-sm ${waitingOnly === value ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => { setWaitingOnly(value); setPage(1) }}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <div className="alert alert-danger" style={{ marginBottom: '1rem' }}>{error}</div>}

      {loading ? (
        <p style={{ color: 'var(--color-text-secondary)' }}>Loading…</p>
      ) : rows.length === 0 ? (
        <p style={{ color: 'var(--color-text-secondary)' }}>
          {waitingOnly ? 'Nobody is waiting for anything to come back.' : 'Nobody has asked yet.'}
        </p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
            <thead>
              <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--color-border)' }}>
                <th style={{ padding: '0.5rem' }}>Waiting for</th>
                <th style={{ padding: '0.5rem' }}>Email</th>
                <th style={{ padding: '0.5rem' }}>Asked</th>
                <th style={{ padding: '0.5rem' }}>Told</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '0.5rem' }}>
                    {s.productSlug ? (
                      <a href={productHref(s.productSlug, urlStyle)} target="_blank" rel="noreferrer">{s.variantName ?? s.productName}</a>
                    ) : (
                      s.variantName ?? s.productName ?? 'A product since deleted'
                    )}
                  </td>
                  <td style={{ padding: '0.5rem' }}><a href={`mailto:${s.email}`}>{s.email}</a></td>
                  <td style={{ padding: '0.5rem', whiteSpace: 'nowrap' }}>{dateFormat(s.createdAt)}</td>
                  <td style={{ padding: '0.5rem', whiteSpace: 'nowrap' }}>
                    {s.notifiedAt ? dateFormat(s.notifiedAt) : <span className="badge">Waiting</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 && (
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginTop: '1rem' }}>
          <button type="button" className="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span style={{ color: 'var(--color-text-secondary)', fontSize: '0.875rem' }}>Page {page} of {pages}</span>
          <button type="button" className="btn btn-secondary btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </div>
  )
}
