'use client'

import { useState } from 'react'
import { formatMoney } from '@/modules/shop/lib/money'
import { useCurrencySymbol } from '@/modules/shop/components/admin/use-currency-symbol'
import { refundNoticeText, type ShpRefundNoticeSource } from '@/modules/shop/lib/payments/refund-notice'
import { paidPerUnitSplit } from '@/modules/shop/lib/request-refund-lines'
import { keepCancellationCharge } from '@/modules/shop/lib/refund-cancellation-charge'

type OrderItem = {
  id: string; productName: string; quantity: number; unitPrice: string; total: string; taxAmount: string; refundedQty: number; isPreOrder: boolean
  /** The line's record, for the per-item delivery priced into it (lineMeta.charges). */
  lineMeta?: { charges?: unknown } | null
}

// What one unit of a line actually cost the customer - VAT included on an
// EXCLUSIVE shop, and less its share of any order-level discount. The same
// figure approving a customer's cancellation sends back (paidPerUnit in
// lib/request-refund-lines.ts has the reasoning). Without the discount, a full
// refund of a discounted order asked for more than the order took, and the
// refund caps turned the whole thing down.

// Per-item refund modal: quantity per item pre-filled against the remaining
// refundable amount, a reason, and provider-aware copy for manual methods.
export function RefundModal({ orderId, items, paymentMethod, refundNotice, taxMode, subtotal, discountAmount, refundableDelivery, onClose, onDone }: {
  orderId: string
  items: OrderItem[]
  paymentMethod: string
  // How the provider that took this payment handles refunds, from the order
  // route. Optional so an older response - or a screen that has not been taught
  // to pass it - still renders: the wording then promises nothing rather than
  // guessing, which is the whole point of the change.
  refundNotice?: ShpRefundNoticeSource
  taxMode: 'INCLUSIVE' | 'EXCLUSIVE'
  /** The order's goods subtotal and discount, which decide each line's share. */
  subtotal: string
  discountAmount: string
  /** How much of the delivery charge is still the customer's to be given back,
   *  tax included. Zero where there was none or it has all gone back. */
  refundableDelivery: number
  onClose: () => void
  onDone: () => void
}) {
  const split = (item: OrderItem) => paidPerUnitSplit(item, { taxMode, subtotal, discountAmount })
  // What one unit sends back: the goods always, and the delivery priced into
  // the line only where the owner has ticked it for that line. A returned chair
  // has usually had its delivery made, so that is never assumed - the same
  // reasoning as the order-wide delivery tick below.
  const perUnit = (item: OrderItem) => {
    const { goods, delivery } = split(item)
    return goods + (lineDelivery[item.id] ? delivery : 0)
  }
  const currencySymbol = useCurrencySymbol()
  const notice = refundNoticeText(paymentMethod, refundNotice ?? null)
  // A refund somebody has to send themselves is the one worth reading, so it
  // keeps the boxed treatment the two hardcoded methods used to get - and now
  // any provider that declares itself manual gets it, as does a method whose
  // provider cannot be found at all, where the owner has something to check.
  const isManualRefund = !refundNotice || refundNotice.mode === 'manual'
  const refundable = items.filter((i) => i.refundedQty < i.quantity)
  const [quantities, setQuantities] = useState<Record<string, number>>(Object.fromEntries(refundable.map((i) => [i.id, 0])))
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The delivery charge, all of what is left of it or none. A cancelled order
  // is owed its delivery back; a single returned chair usually is not - so it
  // is the owner's tick, never assumed.
  const [withDelivery, setWithDelivery] = useState(false)
  // The same choice for each line's own per-item delivery, line by line.
  const [lineDelivery, setLineDelivery] = useState<Record<string, boolean>>({})
  // A refund already made in the provider's own dashboard. The provider never
  // says which items it was for, so this is how the owner tells the shop - and
  // then the stock, the credit note and the books follow as for any refund,
  // without asking the provider for the money a second time.
  const [alreadyRefunded, setAlreadyRefunded] = useState(false)
  // A cancellation charge kept back out of the refund, tax included - typed as
  // the customer would see it. Empty means none. Shared across the lines (and
  // the delivery) by lib/refund-cancellation-charge.ts - here for the preview,
  // on the server for real - so the items still come back and the credit note
  // still names them, for less money, with the charge printed beneath.
  const [chargeText, setChargeText] = useState('')

  const selected = refundable
    .map((item) => ({ item, quantity: quantities[item.id] ?? 0 }))
    .filter((x) => x.quantity > 0)
  const deliveryAmount = withDelivery ? refundableDelivery : 0
  const fullLines = selected.map((x) => ({
    orderItemId: x.item.id,
    quantity: x.quantity,
    amount: Number((perUnit(x.item) * x.quantity).toFixed(2)),
  }))
  const charge = chargeText.trim() === '' ? 0 : Number(chargeText)
  const nothingChosen = selected.length === 0 && !(deliveryAmount > 0)
  const withCharge = nothingChosen ? null : keepCancellationCharge(fullLines, deliveryAmount, charge)
  const chargeError = withCharge && !withCharge.ok ? withCharge.error : null
  const totalAmount = withCharge?.ok
    ? withCharge.refund
    : selected.reduce((sum, x) => sum + perUnit(x.item) * x.quantity, 0) + deliveryAmount
  const kept = withCharge?.ok ? withCharge.kept : 0

  async function submit() {
    if (nothingChosen || !withCharge?.ok) return
    setSaving(true)
    setError(null)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/refund`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reason: reason || null,
        // At full value, with the charge beside them: the server shares it off
        // the lines itself (the same sum this screen previews), records it on
        // the refund, and prints it on the credit note.
        items: fullLines,
        shippingAmount: deliveryAmount > 0 ? Number(deliveryAmount.toFixed(2)) : undefined,
        cancellationCharge: kept > 0 ? kept : undefined,
        alreadyRefunded: alreadyRefunded || undefined,
      }),
    })
    setSaving(false)
    // The catch matters. A 500 does not necessarily carry a JSON body, and
    // without this res.json() throws INSIDE the click handler - so the modal
    // showed nothing at all, which is exactly how a hard failure came to look
    // like "I pressed refund and nothing happened".
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      setError(body.error ?? `Refund failed (${res.status}). Nothing has been refunded.`)
      return
    }
    onDone()
  }

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'var(--color-overlay)', display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div style={{ background: 'var(--color-surface)', borderRadius: 8, width: '90vw', maxWidth: 560, maxHeight: '85vh', display: 'flex', flexDirection: 'column', boxShadow: '0 25px 50px -12px rgba(0,0,0,.25)' }}>
        <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid var(--color-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>Refund order</h3>
          <button type="button" aria-label="Close" onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1.25rem', color: 'var(--color-text-secondary)' }}>×</button>
        </div>
        <div style={{ padding: '1.25rem', overflowY: 'auto', display: 'grid', gap: '0.75rem' }}>
          {isManualRefund ? (
            <p style={{ fontSize: '0.8125rem', background: 'var(--color-bg-subtle)', borderRadius: 6, padding: '0.5rem 0.75rem' }}>{notice}</p>
          ) : (
            <p style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}>{notice}</p>
          )}
          {error && <p style={{ color: 'var(--color-danger)', fontSize: '0.875rem' }}>{error}</p>}
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ textAlign: 'left', borderBottom: '1px solid var(--color-border)' }}><th style={{ padding: '0.375rem' }}>Item</th><th>Remaining</th><th>Refund qty</th><th style={{ textAlign: 'right', padding: '0.375rem' }}>Amount</th></tr></thead>
            <tbody>
              {refundable.map((item) => {
                const remaining = item.quantity - item.refundedQty
                const { goods, delivery } = split(item)
                const qty = quantities[item.id] ?? 0
                return (
                  <tr key={item.id} style={{ borderBottom: '1px solid var(--color-border)', verticalAlign: 'top' }}>
                    <td style={{ padding: '0.375rem' }}>
                      {item.productName}
                      {/* The goods and the delivery priced into the line, each
                          at what was actually paid for it, and the delivery
                          only coming back if it is ticked. */}
                      {delivery > 0 && (
                        <span style={{ display: 'block', fontSize: '0.8125rem', color: 'var(--color-text-secondary)', marginTop: '0.25rem' }}>
                          {formatMoney(goods, currencySymbol)} each, plus {formatMoney(delivery, currencySymbol)} delivery
                          <label style={{ display: 'flex', gap: '0.375rem', alignItems: 'center', marginTop: '0.25rem', color: 'var(--color-text)' }}>
                            <input
                              type="checkbox"
                              checked={Boolean(lineDelivery[item.id])}
                              onChange={(e) => setLineDelivery((prev) => ({ ...prev, [item.id]: e.target.checked }))}
                            />
                            Refund its delivery too
                          </label>
                        </span>
                      )}
                    </td>
                    <td>{remaining}</td>
                    <td>
                      <input
                        type="number" min={0} max={remaining} value={quantities[item.id] ?? 0}
                        onChange={(e) => setQuantities((prev) => ({ ...prev, [item.id]: Math.max(0, Math.min(remaining, Number(e.target.value))) }))}
                        style={{ width: 60, padding: '0.25rem 0.5rem', borderRadius: 6, border: '1px solid var(--color-border)' }}
                      />
                    </td>
                    <td style={{ textAlign: 'right', padding: '0.375rem', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                      {qty > 0 ? formatMoney(perUnit(item) * qty, currencySymbol) : '-'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {refundableDelivery > 0 && (
            <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <input type="checkbox" checked={withDelivery} onChange={(e) => setWithDelivery(e.target.checked)} />
              Refund the delivery charge too ({formatMoney(refundableDelivery, currencySymbol)})
            </label>
          )}
          {!isManualRefund && (
            <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', fontSize: '0.875rem' }}>
              <input type="checkbox" checked={alreadyRefunded} onChange={(e) => setAlreadyRefunded(e.target.checked)} style={{ marginTop: '0.2rem' }} />
              <span>
                Already refunded in {refundNotice?.label ?? 'the payment provider'}&rsquo;s own dashboard - just record it here.
                <span style={{ display: 'block', color: 'var(--color-text-secondary)' }}>
                  No money is sent. The items, stock and credit note follow as for any refund.
                </span>
              </span>
            </label>
          )}
          <label>
            Cancellation charge to keep, in {currencySymbol}, VAT included (optional)
            <input
              type="number" min={0} step="0.01" inputMode="decimal" value={chargeText} placeholder="0.00"
              onChange={(e) => setChargeText(e.target.value)}
              aria-invalid={chargeError ? true : undefined}
              style={{ display: 'block', width: 140, padding: '0.25rem 0.5rem', borderRadius: 6, border: '1px solid var(--color-border)', marginTop: '0.25rem' }}
            />
            <span style={{ display: 'block', fontSize: '0.8125rem', color: 'var(--color-text-secondary)', marginTop: '0.25rem' }}>
              Taken off the refund and kept. The items still come back, and the credit note shows the charge.
            </span>
          </label>
          {chargeError && <p style={{ color: 'var(--color-danger)', fontSize: '0.875rem' }}>{chargeError}</p>}
          <label>Reason (optional)<textarea value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: '100%', padding: '0.5rem', borderRadius: 6, border: '1px solid var(--color-border)', marginTop: '0.25rem' }} /></label>
          {kept > 0 && <p>Cancellation charge kept: {formatMoney(kept, currencySymbol)}</p>}
          <p style={{ fontWeight: 600 }}>Total refund: {formatMoney(totalAmount, currencySymbol)}</p>
        </div>
        <div style={{ padding: '0.75rem 1.25rem', borderTop: '1px solid var(--color-border)', display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={saving || nothingChosen || Boolean(chargeError)} onClick={submit}>{saving ? 'Refunding…' : alreadyRefunded ? 'Record refund' : 'Confirm refund'}</button>
        </div>
      </div>
    </div>
  )
}
