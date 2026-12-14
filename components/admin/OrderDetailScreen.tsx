'use client'

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useAdminPath } from '@/components/admin/AdminPathContext'
import { TabStrip } from '@/components/admin/TabStrip'
import { AdminTooltip } from '@/components/admin/Tooltip'
import { OrderMoreMenu } from '@/modules/shop/components/admin/OrderMoreMenu'
import {
  AlertIcon, BackIcon, BanknoteIcon, BellIcon, BooksIcon, CheckCircleIcon, ClockIcon, CopyIcon, CrossIcon, DownloadIcon, EyeIcon,
  HandIcon, MailIcon, NewTabIcon, PenIcon, ReceiptIcon, TickIcon, TruckIcon, UndoIcon, VoidIcon,
} from '@/modules/shop/components/admin/order-icons'
import { RefundModal } from '@/modules/shop/components/admin/RefundModal'
import { useOrdersListQuery } from '@/modules/shop/lib/orders-list-return'
import { OrderChargesPanel } from '@/modules/shop/components/admin/OrderChargesPanel'
import type { ShpRefundNoticeSource } from '@/modules/shop/lib/payments/refund-notice'
import { DispatchModal } from '@/modules/shop/components/admin/DispatchModal'
import { AdminLiveDelivery } from '@/modules/shop/components/admin/AdminLiveDelivery'
import { EditParcelModal } from '@/modules/shop/components/admin/EditParcelModal'
import { consignmentProgressLine, isSplitConsignment, type ConsignmentParcel } from '@/modules/shop/lib/consignment-parcels'
import { DeliveryDelayModal } from '@/modules/shop/components/admin/DeliveryDelayModal'
import { EmailCustomerModal } from '@/modules/shop/components/admin/EmailCustomerModal'
import { ReplacementModal } from '@/modules/shop/components/admin/ReplacementModal'
import { RaiseRequestModal } from '@/modules/shop/components/admin/RaiseRequestModal'
import { orderDetailCss } from '@/modules/shop/components/admin/order-detail-css'
import { ordersScreenCss } from '@/modules/shop/components/admin/orders-screen-css'
import {
  ORDER_STATUS_BADGE,
  PAYMENT_STATUS_BADGE,
  SETTABLE_STATUSES,
  badgeFor,
  fulfilmentBadge,
  formatDate,
  formatDateTime,
  paymentMethodLabel,
  relativeTime,
} from '@/modules/shop/components/admin/order-labels'
import { formatMoney } from '@/modules/shop/lib/money'
import { missingSuffix, reasonLabel } from '@/modules/shop/lib/order-requests'
import { REQUEST_STATUS_DISPLAY, REQUEST_TYPE_LABEL, badgeClass, completedCountsAsSent } from '@/modules/shop/lib/order-display'
import type { ShpMissingKind, ShpOrderRequestStatus, ShpOrderRequestType } from '@/modules/shop/lib/types'
import { DELIVERY_INSTRUCTIONS_MAX_LENGTH } from '@/modules/shop/lib/delivery-instructions'
import { useCurrencySymbol } from '@/modules/shop/components/admin/use-currency-symbol'
import { useAlert, useConfirm, usePrompt } from '@/modules/shop/components/admin/dialogs'
import { safeTrackingUrl } from '@/modules/shop/lib/tracking-url'
import { dpdShortCodeFromUrl } from '@/modules/shop/lib/tracking/dpd'
import { dpdBoxTrackingHref } from '@/modules/shop/lib/tracking/dpd-follow-link'
import { splitOrderLine } from '@/modules/shop/lib/order-line-charges'

type LineMetaField = { label: string; value: string; href?: string }
type OrderItem = {
  id: string; productId: string | null; productName: string; productSku: string | null; productType: string
  quantity: number; unitPrice: string; taxRate: string; taxAmount: string; total: string
  refundedQty: number; isPreOrder: boolean; preOrderDispatchDate: string | null
  // `charges` is the per-unit slice of the price a module attributed to a
  // service of its own - a delivery tier, say. See lib/order-line-charges.ts.
  lineMeta?: { fields: LineMetaField[]; charges?: unknown } | null
}
type Address = { firstName?: string; lastName?: string; company?: string; line1: string; line2?: string; city: string; county?: string; postcode: string; country: string; phone?: string }
type OrderDetail = {
  order: {
    id: string; orderNumber: string; status: string; paymentStatus: string; paymentMethod: string; paymentReference: string | null
    // The method the order was PLACED with, where a later payment attempt moved
    // paymentMethod on. Optional so an older response still renders.
    originalPaymentMethod?: string | null
    memberId: string | null; customerName: string; customerOrganisation: string | null; customerEmail: string; customerPhone: string | null
    // The customer's OWN reference for the order - their purchase order number.
    // Editable here because it routinely arrives after the order does: somebody
    // rings up the next morning with the number their finance team raised.
    customerReference: string | null
    subtotal: string; discountAmount: string; shippingAmount: string; taxAmount: string; total: string
    taxMode: string; currency: string; couponCode: string | null; shippingRateName: string | null
    shippingAddress: Address; billingAddress: Address | null
    // What the customer told us about getting the goods to that door. Read-only
    // here: the place to correct it is the purchase order raised against this
    // order, which is what the driver actually reads and which has its own box
    // for it. Null on an order placed before the shop asked, or by a shopper
    // with nothing to say.
    deliveryInstructions?: string | null
    paidAt: string | null; createdAt: string; updatedAt: string
    // 'SALE' or 'REPLACEMENT'. Optional so a response from an older deployment
    // still renders, and absent reads as a sale - which is what every order
    // placed before replacements existed was.
    kind?: string
    parentOrderId?: string | null
    // What the buyer was asked to tick at checkout, worded as they saw it.
    // Null on an order placed while the shop had no tickboxes switched on -
    // which is a different fact from "asked and ticked nothing", so it renders
    // as no section at all rather than an empty one.
    agreements?: Array<{ id: string; statement: string; linkUrl: string; required: boolean; accepted: boolean; acceptedAt: string | null }> | null
    // Their answer about marketing emails on this order. Null means nobody asked
    // it, which is not the same as a no. Optional for an older response.
    marketingConsent?: boolean | null
    // Whether the completion email may ask for a review. Optional for an older
    // response, and absent reads as yes - what every order did before.
    askForReview?: boolean
  }
  items: OrderItem[]
  /** Product id -> where that product lives on the storefront, site-relative -
   *  for a variation, the parent listing with that combination chosen. A product
   *  deleted since the order is missing. Optional for an older response. */
  storefrontHrefs?: Record<string, string>
  notes: Array<{
    id: string; content: string; isInternal: boolean; createdBy: string | null; createdAt: string
    /** Set only on a note reporting a failed send - the trigger it tried to
     *  send, so a Resend button can appear. Optional so a response from an
     *  older deployment still renders. */
    resendableTrigger?: string | null
    /** On a failed send about one parcel (migration 076): which parcel, which
     *  email, and whether it is still trying on its own or waiting for Resend.
     *  Optional so a response from an older deployment still renders. */
    emailShipmentId?: string | null
    emailTrigger?: string | null
    emailState?: 'retrying' | 'failed' | null
  }>
  emails: Array<{ id: string; subject: string; to: string; sentAt: string; trigger: string }>
  refunds: Array<{ id: string; amount: string; reason: string | null; status: string; createdBy: string; createdAt: string }>
  refundItems: Array<{ id: string; refundId: string; orderItemId: string; quantity: number; amount: string }>
  downloads: Array<{ id: string; token: string; orderItemId: string; downloadCount: number; expiresAt: string | null }>
  customer: { orderCount: number; paidOrderCount: number; totalSpent: string; firstOrderAt: string | null }
  authors: Record<string, string>
  // What this shop calls that reference. Sent with the order so the screen and
  // the checkout call it the same thing.
  customerReferenceLabel?: string
  // And what it calls the delivery instructions. Optional for the same reason
  // as the one above: a response from an older deployment still renders.
  deliveryInstructionsLabel?: string
  // How the provider that took this payment handles refunds, worked out on the
  // server where the provider registry lives. Optional so a response from an
  // older deployment still renders.
  refundNotice?: ShpRefundNoticeSource
  /** Delivery still refundable, tax included. Optional for an older response. */
  refundableDelivery?: number
  /** Parts sent out to put this order right. Empty on almost every order. */
  replacements?: Array<{ id: string; orderNumber: string; status: string; total: string; createdAt: string }>
  /** Those parts, line by line, each naming the line of THIS order it was sent
   *  for. What lets the items table say "gas lift sent" against the chair
   *  rather than leaving the owner to work it out. */
  replacementLines?: Array<{
    orderId: string; orderNumber: string; status: string
    productName: string; quantity: number; replacesOrderItemId: string | null
  }>
  /** On a replacement, the order it is putting right. Null on a sale. */
  parentOrder?: { id: string; orderNumber: string } | null
  /** What the customer has reported or asked for on this order, newest first:
   *  damage reports with their photographs, returns, cancellations. Optional so
   *  a response from an older deployment still renders. */
  requests?: OrderRequest[]
}

type OrderRequest = {
  id: string
  type: ShpOrderRequestType
  status: ShpOrderRequestStatus
  reason: string
  customerNote: string | null
  adminNote: string | null
  returnCharge: string | null
  replacementOrderId: string | null
  createdAt: string
  decidedAt: string | null
  /** Set where staff raised it on the customer's behalf. Optional so an older
   *  response still renders. */
  raisedBy?: string | null
  /** `missing` is set on a "something is missing" report's lines only. */
  items: Array<{ id: string; orderItemId: string; quantity: number; missing?: ShpMissingKind | null }>
  /** The photograph's current address - read off its library item on the
   *  server, so an optimised or re-filed picture shows as it is now. */
  photos: Array<{ id: string; url: string }>
}

// Dispatch progress is worked out from the shipment lines every time it is
// asked for - there is no dispatched status on the order - so it arrives on its
// own call alongside the order.
type DispatchLine = { orderItemId: string; productName: string; quantity: number; refundedQty: number; dispatchedQty: number; outstandingQty: number }
type ShipmentDetail = {
  id: string; shippedAt: string; trackingNumber: string | null; trackingUrl: string | null
  // The follow-my-parcel code, where the courier issued one and somebody has
  // pasted it in. What it unlocks is in lib/tracking/dpd.ts.
  trackingShortCode: string | null
  carrier: string | null; courierId: string | null; notes: string | null
  // The booked delivery, as text: 'YYYY-MM-DD' and 'HH:MM'. Never a timestamp -
  // see modules/shop/lib/delivery-slot.ts.
  deliveryDate: string | null; deliverySlotStart: string | null; deliverySlotEnd: string | null
  slotNotifiedAt: string | null
  /** The day and window the customer is told, typed in or courier-reported.
   *  Optional so a response from an older deployment still renders. */
  booking?: { date: string; slotStart: string | null; slotEnd: string | null }
  /** The same as an email words it - no courier times where their tracking
   *  page shows a holding window (AIT). Optional for the same reason. */
  emailBooking?: { date: string; slotStart: string | null; slotEnd: string | null }
  /** Set once the customer has been sent tracking the parcel went out without.
   *  Optional so a response from an older deployment still renders. */
  trackingNotifiedAt?: string | null
  // What the courier's own tracking last said, and the proof of delivery taken
  // from it. `signatureUrl` is the shop's own copy of their image.
  trackingStage: string | null; deliveredAt: string | null
  /** The courier's stage means the delivery failed, by the shop's own courier
   *  settings. Optional so a response from an older deployment still renders. */
  deliveryFailed?: boolean
  /** Set when staff have recorded that the courier will contact the customer
   *  to rebook. */
  courierRearrangingAt?: string | null
  /** Set when staff have told the customer to contact the courier themselves to
   *  arrange the delivery (migration 073). */
  courierContactAt?: string | null
  /** The courier's settings say they always rebook a failed delivery
   *  themselves. Optional so a response from an older deployment still renders. */
  courierRebooks?: boolean
  /** When the customer was emailed about the current failed attempt. */
  failedNotifiedAt?: string | null
  /** A delay staff reported (migration 070) as it stands today, worked out by
   *  the dispatch GET. Optional so a response from an older deployment still
   *  renders. */
  delayOpen?: 'today' | 'rebooking' | null
  deliveryDelayedAt?: string | null
  deliveryDelayedFrom?: string | null
  deliveryDelayNote?: string | null
  /** Why the delay was reported (migration 082). Optional for the same reason. */
  deliveryDelayReason?: 'ours' | 'missed' | null
  quietCustomerEmails?: boolean
  signedBy: string | null; signedAt: string | null; signatureUrl: string | null
  /** OUR copy of the courier's photograph of the delivery (migration 080).
   *  Optional so a response from an older deployment still renders. */
  deliveryPhotoUrl?: string | null
  /** The boxes a DPD delivery travels as, each with its own tracking
   *  (migration 074). Optional so a response from an older deployment still
   *  renders. */
  consignmentNumber?: string | null
  consignmentParcels?: ConsignmentParcel[] | null
  items: Array<{ id: string; orderItemId: string; quantity: number }>
}
type DispatchDetail = {
  summary: { lines: DispatchLine[]; fullyDispatched: boolean; partiallyDispatched: boolean }
  shipments: ShipmentDetail[]
  /** The shop's configured couriers, for the dispatch and parcel forms. */
  couriers: Array<{ id: string; name: string }>
  // Surfaced only. The shop's hold-everything policy is enforced when the
  // status is changed, not here.
  preOrderHold: { active: boolean; outstandingCount: number; expectedDate: string | null }
}

/** A follow-my-parcel link the staff can open. Same rules as on the customer
 *  order page, but staff see whatever was saved even when it would not be
 *  offered to a shopper. */
/** The emails behind each "customer told" on a parcel. A stamp says an email
 *  was tried; only these say whether it went. */
const SLOT_EMAILS = ['DELIVERY_SLOT_CONFIRMED', 'DELIVERY_NEW_DATE', 'DELIVERY_DELAYED', 'DELIVERY_MISSED', 'DELIVERY_MISSED_NEW_DATE'] as const
const TRACKING_EMAILS = ['TRACKING_ADDED', 'REPLACEMENT_TRACKING_ADDED'] as const
const FAILED_DELIVERY_EMAILS = ['DELIVERY_FAILED'] as const

/** What to say after a parcel's stamp: `told` when the email went, otherwise
 *  where the one that did not go stands. The newest such email decides. */
function toldText(notes: OrderDetail['notes'], shipmentId: string, triggers: readonly string[], told: string): string {
  const unsent = notes.filter((n) => n.emailShipmentId === shipmentId && n.emailState && triggers.includes(n.emailTrigger ?? '')).at(-1)
  if (unsent?.emailState === 'retrying') return ' · email to the customer has not gone yet - trying again on its own'
  if (unsent?.emailState === 'failed') return ' · email to the customer did not go - Resend it from Activity'
  return told
}

function followParcelHref(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? ''
  if (!trimmed) return ''
  const asUrl = safeTrackingUrl(trimmed)
  if (asUrl) return asUrl
  const code = dpdShortCodeFromUrl(trimmed)
  return code ? `https://www.dpd.co.uk/d/${encodeURIComponent(code)}` : ''
}

function AdminShipmentTracking({ shipment }: { shipment: ShipmentDetail }) {
  const trackingUrl = safeTrackingUrl(shipment.trackingUrl)
  const followHref = followParcelHref(shipment.trackingShortCode)
  const number = shipment.trackingNumber?.trim()
  const shortRaw = shipment.trackingShortCode?.trim()
  const hasAny = Boolean(number || trackingUrl || shortRaw)

  if (!hasAny) {
    return (
      <p className="sox-list-sub sox-muted" style={{ marginTop: '0.375rem' }}>
        No tracking recorded yet. Use Edit tracking to add a number, a link or a follow-my-parcel code.
      </p>
    )
  }

  return (
    <dl className="sox-detail" style={{ marginTop: '0.5rem', fontSize: '0.8125rem' }}>
      {number && (
        <div className="sox-detail-row">
          <dt>Tracking number</dt>
          <dd className="sox-mono">{number}</dd>
        </div>
      )}
      {trackingUrl && (
        <div className="sox-detail-row">
          <dt>Tracking link</dt>
          <dd>
            <a href={trackingUrl} target="_blank" rel="noopener noreferrer">{trackingUrl}</a>
          </dd>
        </div>
      )}
      {shortRaw && (
        <div className="sox-detail-row">
          <dt>Follow-my-parcel</dt>
          <dd>
            {followHref ? (
              <a href={followHref} target="_blank" rel="noopener noreferrer">{shortRaw}</a>
            ) : (
              <span className="sox-mono">{shortRaw}</span>
            )}
          </dd>
        </div>
      )}
    </dl>
  )
}

const EMAIL_TRIGGER_LABEL: Record<string, string> = {
  ORDER_CONFIRMED: 'Order confirmation',
  ORDER_PLACED_UNPAID: 'Order placed, how to pay',
  PAYMENT_REMINDER: 'Payment reminder',
  PAYMENT_RECEIVED: 'Payment received',
  STATUS_PROCESSING: 'Status update',
  STATUS_PREPARING: 'Status update',
  STATUS_SHIPPED: 'Dispatch notice',
  STATUS_COMPLETED: 'Status update',
  STATUS_CANCELLED: 'Cancellation',
  PARTIAL_SHIPPED: 'Part dispatched',
  PARTIAL_DELIVERED: 'Part delivered',
  ORDER_DELIVERED: 'Delivered',
  ADMIN_NEW_ORDER: 'Your own new-order alert',
  MANUAL: 'Sent by you',
  REPLY_CATCHER: 'Reply',
}

type TimelineEvent = { id: string; at: string; icon: React.ReactNode; title: string; note?: string; resend?: { noteId: string } }

/** How the invoice panel says when invoices go out, in the words the order
 *  screen already uses for those states. */
const INVOICE_TRIGGER_WORDING: Record<string, string> = {
  PAID: 'paid for',
  DISPATCHED: 'dispatched',
  COMPLETED: 'completed',
}

// The invoice panel's own payload (GET .../invoice). Kept apart from OrderDetail
// because invoicing is switched off on most shops and there is no sense making
// every order screen carry the shape of a feature it does not use.
type InvoiceSinkResult = { id: string; ok: boolean; message: string; at: string }
type OrderInvoice = {
  id: string; invoiceNumber: string; orderNumber: string; status: 'ISSUED' | 'VOID'
  issuedAt: string; taxPointDate: string; dueDate: string | null
  total: string; taxAmount: string; currencySymbol: string
  issuedBy: 'AUTO' | 'MANUAL'; issueTrigger: string | null
  sinkResults: InvoiceSinkResult[]
  voidedAt: string | null; voidReason: string | null
  // Credited in full and replaced, because the company being billed changed.
  // Still ISSUED - it was issued, and a credit note has undone it - so without
  // this the panel would show two Issued invoices and no word about why.
  supersededAt: string | null; supersedeReason: string | null
  // A paid charge's own invoice (a redelivery fee), never the order's.
  orderChargeId?: string | null; chargeReason?: string | null
  viewUrl: string; pdfUrl: string
}
// The proforma, which has no row of its own anywhere: it is drawn live from the
// order every time it is opened (see lib/proforma.ts), so there is nothing to
// list and nothing to raise - only somewhere to go and read it. Null where the
// shop has proformas off or this was never a pay-later order.
type OrderProforma = {
  orderNumber: string
  paid: boolean
  viewUrl: string
  pdfUrl: string
}
type InvoiceState = {
  enabled: boolean
  issueOn: 'MANUAL' | 'PAID' | 'DISPATCHED' | 'COMPLETED'
  pdfEnabled: boolean
  hasBookkeeping: boolean
  invoices: OrderInvoice[]
  // Paid charges with no invoice of their own yet.
  chargesToInvoice?: { id: string; reason: string; total: string }[]
  proforma?: OrderProforma | null
}

// The credit note panel's own payload (GET .../credit-note), kept apart for the
// same reason the invoice one is.
type OrderCreditNote = {
  id: string; creditNoteNumber: string; invoiceNumber: string; orderNumber: string
  refundId: string | null
  issuedAt: string; taxPointDate: string
  total: string; taxAmount: string; currencySymbol: string
  reason: string | null
  issuedBy: 'AUTO' | 'MANUAL'
  sinkResults: InvoiceSinkResult[]
  viewUrl: string; pdfUrl: string
}
type CreditNoteState = {
  enabled: boolean
  pdfEnabled: boolean
  hasBookkeeping: boolean
  creditNotes: OrderCreditNote[]
  /** Refunds that were left off the invoice rather than credited off it. No
   *  document is needed for those, and raising one would relieve the same money
   *  twice. Absent from a server half that predates the field. */
  nettedRefundIds?: string[]
  /** Whether anything has been invoiced yet. */
  invoiced?: boolean
}

/** A button that is only an icon, with the house tooltip saying what it does
 *  and the same words hidden for a screen reader. */
function IconAction({ label, icon, onClick, disabled, quiet }: {
  label: string
  icon: React.ReactNode
  onClick: () => void
  disabled?: boolean
  /** No glass until hovered - for a pair of marks beside a value, not a toolbar. */
  quiet?: boolean
}) {
  return (
    <AdminTooltip body={label}>
      <button type="button" className={quiet ? 'sod-icon-btn sod-icon-btn-quiet' : 'sod-icon-btn'} disabled={disabled} onClick={onClick}>
        {icon}
        <span className="sr-only">{label}</span>
      </button>
    </AdminTooltip>
  )
}

/** The same, as a link: a document to view in a new tab, or a file to save. */
function IconLink({ label, icon, href, newTab }: {
  label: string
  icon: React.ReactNode
  href: string
  newTab?: boolean
}) {
  return (
    <AdminTooltip body={label}>
      <a
        className="sod-icon-btn"
        href={href}
        {...(newTab ? { target: '_blank', rel: 'noreferrer' } : {})}
      >
        {icon}
        <span className="sr-only">{label}</span>
      </a>
    </AdminTooltip>
  )
}

/** A copy button that answers with a tick for a moment once it has worked.
 *  `onCopy` says whether it did - a refusal is already explained by the
 *  caller's own alert, and a tick on top of that would be a lie. */
function CopyAction({ label, onCopy }: { label: string; onCopy: () => Promise<boolean> }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(timer)
  }, [copied])
  return (
    <AdminTooltip body={copied ? 'Copied' : label}>
      <button
        type="button"
        className="sod-icon-btn sod-icon-btn-quiet"
        onClick={async () => { if (await onCopy()) setCopied(true) }}
      >
        {copied ? TickIcon : CopyIcon}
        <span className="sr-only">{label}</span>
      </button>
    </AdminTooltip>
  )
}

/** The customer's email with its copy button straight after it. When the
 *  address is too long for the button to sit on the same line, the button
 *  moves up beside the Email label instead of dropping onto a line of its own.
 *  The one in the value stays in the layout (hidden) while it is up there, so
 *  moving it cannot change the measurement and flip it back. */
function CustomerEmailRow({ email, onCopy }: { email: string; onCopy: () => Promise<boolean> }) {
  const linkRef = useRef<HTMLAnchorElement>(null)
  const buttonRef = useRef<HTMLSpanElement>(null)
  const [wrapped, setWrapped] = useState(false)
  useLayoutEffect(() => {
    const link = linkRef.current
    const button = buttonRef.current
    if (!link || !button) return
    const measure = () => {
      setWrapped(button.getBoundingClientRect().top >= link.getBoundingClientRect().bottom - 1)
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(link.parentElement ?? link)
    return () => observer?.disconnect()
  }, [email])
  const button = <CopyAction label="Copy the email address" onCopy={onCopy} />
  return (
    <div className="sox-detail-row">
      <dt className="sod-dt-icons">
        Email
        {wrapped && <span className="sod-head-icons sox-noprint">{button}</span>}
      </dt>
      <dd>
        <span className="sod-value-row">
          <a ref={linkRef} href={`mailto:${email}`}>{email}</a>
          <span ref={buttonRef} className="sod-head-icons sox-noprint" style={wrapped ? { visibility: 'hidden', height: 0, overflow: 'hidden', marginTop: '-0.25rem' } : undefined}>{button}</span>
        </span>
      </dd>
    </div>
  )
}

export function OrderDetailScreen({ orderId, children, panels }: {
  orderId: string
  children?: React.ReactNode
  /** Cards other modules contribute to the order (Purchasing, say). Drawn to
   *  the left of Totals, half the width each; with none, Totals has the row. */
  panels?: React.ReactNode
}) {
  const adminPath = useAdminPath()
  const currencySymbol = useCurrencySymbol()
  const [alert, alertNode] = useAlert()
  const [confirm, confirmNode] = useConfirm()
  const [prompt, promptNode] = usePrompt()
  // The list this order was opened from, filters and all, so the back arrow
  // does not drop the owner on the unfiltered list.
  const listQuery = useOrdersListQuery()

  const [data, setData] = useState<OrderDetail | null>(null)
  const [dispatch, setDispatch] = useState<DispatchDetail | null>(null)
  const [invoicing, setInvoicing] = useState<InvoiceState | null>(null)
  const [crediting, setCrediting] = useState<CreditNoteState | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [section, setSection] = useState('overview')
  const [pendingCharge, setPendingCharge] = useState(false)
  const [note, setNote] = useState('')
  const [sendEmailOnChange, setSendEmailOnChange] = useState(true)
  const [busy, setBusy] = useState(false)
  const [refundOpen, setRefundOpen] = useState(false)
  const [dispatchOpen, setDispatchOpen] = useState(false)
  // Which parcel is being filled in - the delivery window usually lands a day
  // after the parcel did. Held by id rather than by object so a refresh behind
  // the modal cannot leave it editing a stale copy.
  const [editingParcelId, setEditingParcelId] = useState<string | null>(null)
  const editingParcel = dispatch?.shipments.find((s) => s.id === editingParcelId) ?? null
  const [delayParcelId, setDelayParcelId] = useState<string | null>(null)
  const delayParcel = dispatch?.shipments.find((s) => s.id === delayParcelId) ?? null
  const [emailOpen, setEmailOpen] = useState(false)
  const [replacementOpen, setReplacementOpen] = useState(false)
  const [raiseOpen, setRaiseOpen] = useState(false)
  // The customer's reference, while it is being edited. Null means "not being
  // edited", which is a different state from an empty string - an empty string
  // is somebody deliberately clearing it.
  const [referenceDraft, setReferenceDraft] = useState<string | null>(null)
  // The delivery address while it is being amended; null when it is not.
  const [addressDraft, setAddressDraft] = useState<Address | null>(null)
  // Edited alongside the address: both are "where and how it is delivered".
  const [instructionsDraft, setInstructionsDraft] = useState('')
  const [emailAddressChange, setEmailAddressChange] = useState(false)

  const refresh = useCallback(() => {
    fetch(`/api/m/shop/admin/orders/${orderId}`)
      .then(async (r) => {
        if (!r.ok) { setLoadError('This order could not be loaded.'); return }
        setData(await r.json())
        setLoadError(null)
      })
      .catch(() => setLoadError('This order could not be loaded.'))
    fetch(`/api/m/shop/admin/orders/${orderId}/dispatch`)
      .then(async (r) => { if (r.ok) setDispatch(await r.json()) })
      .catch(() => {})
    // Its own call, like dispatch: the panel is absent on a shop that does not
    // invoice, and a failed read here must not take the order screen with it.
    fetch(`/api/m/shop/admin/orders/${orderId}/invoice`)
      .then(async (r) => { if (r.ok) setInvoicing(await r.json()) })
      .catch(() => {})
    fetch(`/api/m/shop/admin/orders/${orderId}/credit-note`)
      .then(async (r) => { if (r.ok) setCrediting(await r.json()) })
      .catch(() => {})
  }, [orderId])

  useEffect(refresh, [refresh])

  // Asks each parcel's courier as the order opens, as the customer's own page
  // does, rather than showing whatever the hourly job last heard - which left a
  // delivery hour DPD had published since missing for up to an hour. Once per
  // parcel per mount; the server throttles per parcel as well. Re-reads the
  // parcels only if a courier had anything to say.
  const askedCouriers = useRef(new Set<string>())
  useEffect(() => {
    for (const s of dispatch?.shipments ?? []) {
      if (s.deliveredAt || !(s.trackingUrl || s.trackingShortCode) || askedCouriers.current.has(s.id)) continue
      askedCouriers.current.add(s.id)
      fetch(`/api/m/shop/admin/orders/${orderId}/tracking-check?shipment=${encodeURIComponent(s.id)}`, { method: 'POST' })
        .then((r) => (r.ok ? r.json() : null))
        .then(async (body: { refresh?: boolean } | null) => {
          if (!body?.refresh) return
          const res = await fetch(`/api/m/shop/admin/orders/${orderId}/dispatch`)
          if (res.ok) setDispatch(await res.json())
        })
        // A courier that cannot be reached leaves the screen as it was.
        .catch(() => {})
    }
  }, [dispatch, orderId])

  if (loadError) return <div className="alert alert-danger">{loadError}</div>
  if (!data) return <div className="sox-loading">Loading order…</div>

  const { order } = data

  // Who the order was placed on behalf of. The order's own field first, then the
  // two address fallbacks for orders placed while it lived in the delivery
  // address - the same answer the orders list and the invoice give.
  const organisation = order.customerOrganisation?.trim()
    || order.billingAddress?.company?.trim()
    || order.shippingAddress?.company?.trim()
    || null

  // The shop's own wording for the customer's reference, with a sensible name to
  // fall back on for a response from a server half that predates the field.
  const referenceLabel = data.customerReferenceLabel?.trim() || 'Purchase order number'
  const instructionsLabel = data.deliveryInstructionsLabel?.trim() || 'Delivery instructions'

  // Settled refunds with no credit note against them. Worked out here rather
  // than on the server so the panel does not need a second round trip after
  // every refund - both lists are already on the screen.
  // Parts sent out, filed under the line each was for. A part filed under no
  // line at all still shows in the Replacements card below; it simply has
  // nothing to sit beside.
  const replacementsByItem = new Map<string, NonNullable<OrderDetail['replacementLines']>>()
  for (const line of data.replacementLines ?? []) {
    if (!line.replacesOrderItemId) continue
    const existing = replacementsByItem.get(line.replacesOrderItemId)
    if (existing) existing.push(line)
    else replacementsByItem.set(line.replacesOrderItemId, [line])
  }

  const creditedRefundIds = new Set((crediting?.creditNotes ?? []).map((note) => note.refundId).filter(Boolean))
  // Money handed back before the order was ever invoiced. The invoice was raised
  // without it, so there is no credit note to raise and no button to press - the
  // panel says what happened and leaves it there.
  const nettedRefundIds = new Set(crediting?.nettedRefundIds ?? [])
  const settledUncredited = data.refunds.filter((refund) => refund.status === 'COMPLETED' && !creditedRefundIds.has(refund.id))
  const nettedRefunds = settledUncredited.filter((refund) => nettedRefundIds.has(refund.id))
  // Nothing invoiced yet either, so these are on their way to being left off the
  // invoice rather than missing a document.
  const awaitingInvoice = crediting?.invoiced === false
  const uncreditedRefunds = awaitingInvoice
    ? []
    : settledUncredited.filter((refund) => !nettedRefundIds.has(refund.id))
  const preInvoiceRefunds = awaitingInvoice
    ? settledUncredited.filter((refund) => !nettedRefundIds.has(refund.id))
    : []

  async function setStatus(status: string) {
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/status`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      // Courier and tracking belong to a parcel, not to a status: they are
      // typed into Dispatch items, where each parcel carries its own.
      body: JSON.stringify({ status, sendEmail: sendEmailOnChange }),
    })
    setBusy(false)
    if (!res.ok) {
      // The server's refusals (the pre-order hold in particular) are already
      // written for a shop owner, so they are shown as they came back.
      await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That status could not be set.', 'This order was left as it was')
      return
    }
    refresh()
  }

  async function saveReference() {
    if (referenceDraft === null) return
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerReference: referenceDraft.trim() }),
    })
    setBusy(false)
    if (!res.ok) { await alert('That reference could not be saved.'); return }
    setReferenceDraft(null)
    refresh()
  }

  async function saveAddress() {
    if (addressDraft === null) return
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shippingAddress: addressDraft, deliveryInstructions: instructionsDraft, emailCustomer: emailAddressChange }),
    })
    setBusy(false)
    if (!res.ok) {
      await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That address could not be saved.', 'The delivery details were left as they were')
      return
    }
    const result = (await res.json().catch(() => ({}))) as { emailFailed?: boolean }
    setAddressDraft(null)
    setEmailAddressChange(false)
    if (result.emailFailed) await alert('The changes were saved, but the email to the customer could not be sent.', 'Changes saved')
    refresh()
  }

  // Saved the moment it is ticked rather than on the next status change: the
  // order may complete on its own when the courier says it landed, and the
  // email goes then, with nobody pressing anything.
  async function setAskForReview(on: boolean) {
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ askForReview: on }),
    })
    setBusy(false)
    if (!res.ok) { await alert('That could not be saved.'); return }
    refresh()
  }

  async function addNote() {
    if (!note.trim()) return
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/notes`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: note.trim() }),
    })
    setBusy(false)
    // The route's own words where it has some - "too long" is worth saying as
    // such, since the note is still in the box to be trimmed.
    if (!res.ok) { await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That note could not be saved.'); return }
    setNote('')
    refresh()
  }

  async function sendPaymentReminder() {
    const choice = await confirm({
      title: 'Send a payment reminder?',
      message: `This emails ${order.customerEmail} to say the order is still waiting on its payment, with the payment details again. It is recorded in the order's activity.`,
      confirmLabel: 'Send reminder',
      danger: false,
    })
    if (!choice) return
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/payment-reminder`, { method: 'POST' })
    setBusy(false)
    if (!res.ok) { await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That reminder could not be sent.'); return }
    refresh()
  }

  async function confirmPayment() {
    const choice = await confirm({
      title: 'Mark this order as paid?',
      message: 'Only do this once the money has actually landed. It sets the order going: stock comes off and any downloads are released.',
      confirmLabel: 'Payment received',
      danger: false,
      checkbox: {
        label: 'Email the customer to say the payment has arrived',
        hint: 'Sends your Payment received email. Untick if you have already told them.',
        defaultChecked: true,
      },
    })
    if (!choice) return
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/confirm-payment`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sendEmail: choice.checked }),
    })
    setBusy(false)
    if (!res.ok) { await alert('That payment could not be confirmed.'); return }
    refresh()
  }

  // Whether the courier has said THEY will contact the customer about a failed
  // delivery. Flips the customer's page between "get in touch with them" and
  // "wait to hear from them". No email either way: the customer is about to
  // hear from the courier, and a message from the shop saying so first is one
  // more thing to read about a delivery that did not happen.
  async function setCourierRearranging(shipment: ShipmentDetail, on: boolean) {
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/dispatch`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shipmentId: shipment.id, courierRearranging: on, emailCustomer: false, emailTracking: false }),
    })
    setBusy(false)
    if (!res.ok) {
      await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That parcel could not be updated.')
      return
    }
    refresh()
  }

  // Tell the customer to contact the courier themselves to arrange the
  // delivery. Turning it on emails them (the courier's phone, live chat and the
  // tracking number); taking it back says nothing.
  async function setCourierContact(shipment: ShipmentDetail, on: boolean) {
    const courier = shipment.carrier || 'the courier'
    if (on && !(await confirm({
      title: `Ask the customer to contact ${courier}?`,
      message: shipment.quietCustomerEmails
        ? `Their order page will tell them to contact ${courier} to arrange delivery. This parcel is set to send no customer emails, so none will be sent.`
        : `Their order page will tell them to contact ${courier} to arrange delivery, and they will be emailed ${courier}'s phone number and live chat link (set under Couriers in the shop settings) with the tracking number.`,
      confirmLabel: 'Tell the customer',
    }))) return
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/dispatch`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shipmentId: shipment.id, courierContact: on, emailCustomer: false, emailTracking: false }),
    })
    setBusy(false)
    if (!res.ok) {
      await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That parcel could not be updated.')
      return
    }
    refresh()
  }

  // Take back a delay reported by mistake. The customer is not told - and a
  // "new date to follow" delay cleared the booked day, which stays cleared.
  async function clearDelay(shipment: ShipmentDetail) {
    if (!(await confirm({
      title: 'Take back this delay?',
      message: shipment.delayOpen === 'rebooking'
        ? 'Their order page stops saying the delivery is delayed. The customer is not emailed, and the booked day is not put back - add it with Edit tracking.'
        : 'Their order page stops saying the delivery is running late. The customer is not emailed.',
      confirmLabel: 'Take it back',
    }))) return
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/dispatch/delay?shipmentId=${encodeURIComponent(shipment.id)}`, { method: 'DELETE' })
    setBusy(false)
    if (!res.ok) {
      await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That delay could not be taken back.')
      return
    }
    refresh()
  }

  async function undoDispatch(shipment: ShipmentDetail) {
    if (!(await confirm({
      title: 'Undo this dispatch?',
      message: 'The items go straight back to being outstanding, and any stock this parcel took off is put back. The customer is not told.',
      confirmLabel: 'Undo dispatch',
    }))) return
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/dispatch?shipmentId=${shipment.id}`, { method: 'DELETE' })
    setBusy(false)
    if (!res.ok) {
      await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That dispatch could not be undone.')
      return
    }
    refresh()
  }

  async function issueInvoice() {
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/invoice`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'issue' }),
    })
    setBusy(false)
    if (!res.ok) {
      await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That invoice could not be raised.')
      return
    }
    refresh()
  }

  async function issueChargeInvoices() {
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/invoice`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'issue-charges' }),
    })
    setBusy(false)
    if (!res.ok) {
      await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That invoice could not be raised.')
      return
    }
    refresh()
  }

  async function resendInvoice(invoiceId: string) {
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/invoice`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resend', invoiceId }),
    })
    setBusy(false)
    if (!res.ok) {
      await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That invoice could not be sent to the books.')
      return
    }
    refresh()
  }

  // Tries one failed send again, exactly as it was written the first time -
  // not a new email about the order as it stands now. See lib/email.ts.
  async function resendFailedEmail(noteId: string) {
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/resend-email`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ noteId }),
    })
    setBusy(false)
    if (!res.ok) {
      // The note itself has moved on - a fresh five minutes of trying, or
      // already sent by the retry - so it is reloaded either way.
      refresh()
      await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That email could not be sent.')
      return
    }
    refresh()
  }

  async function issueCreditNote(refundId: string) {
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/credit-note`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'issue', refundId }),
    })
    setBusy(false)
    if (!res.ok) {
      await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That credit note could not be raised.')
      return
    }
    refresh()
  }

  async function resendCreditNote(creditNoteId: string) {
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/credit-note`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resend', creditNoteId }),
    })
    setBusy(false)
    if (!res.ok) {
      await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That credit note could not be sent to the books.')
      return
    }
    refresh()
  }

  async function voidTheInvoice(invoice: OrderInvoice) {
    // A reason, not a tickbox. The number stays spent and the document stays
    // readable, so the only thing that explains the gap is what is typed here.
    const reason = await prompt({
      title: `Void invoice ${invoice.invoiceNumber}?`,
      message: 'It stays on file, marked void, and its number is not used again. Say why - this is what an audit reads.',
      placeholder: 'e.g. wrong delivery address, reissued as INV-000124',
      confirmLabel: 'Void this invoice',
    })
    if (!reason) return
    setBusy(true)
    const res = await fetch(`/api/m/shop/admin/orders/${orderId}/invoice`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'void', invoiceId: invoice.id, reason }),
    })
    setBusy(false)
    if (!res.ok) {
      await alert(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That invoice could not be voided.')
      return
    }
    refresh()
  }

  async function copy(text: string, what: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      await alert(`${what} could not be copied - your browser would not allow it. It is: ${text}`)
      return false
    }
  }

  const dispatchByItem = new Map((dispatch?.summary.lines ?? []).map((l) => [l.orderItemId, l]))
  // Units of each line the courier says have arrived. Summed from the parcels
  // rather than stored, for the same reason dispatch is: a parcel undone or
  // re-recorded takes its count with it.
  const deliveredByItem = new Map<string, number>()
  for (const shipment of dispatch?.shipments ?? []) {
    if (!shipment.deliveredAt) continue
    for (const si of shipment.items) {
      deliveredByItem.set(si.orderItemId, (deliveredByItem.get(si.orderItemId) ?? 0) + si.quantity)
    }
  }
  const itemNames = new Map(data.items.map((i) => [i.id, i.productName]))
  // Each line with any service folded into its price (a delivery tier priced per
  // item) taken back out, so the goods, the delivery and the totals each show
  // their own money - the figures the customer saw in the basket.
  const splitLines = new Map(data.items.map((i) => [i.id, splitOrderLine(i)]))
  const hasLineCharges = [...splitLines.values()].some((l) => l.charges.length > 0)
  // The order's own carriage row. On a shop that prices delivery per item it is
  // nought while the lines carry plenty, so it only speaks when there is carriage
  // to speak about - or when nothing else says what delivery cost. The invoice
  // makes the same call (components/puck/invoice-parts.tsx).
  const showCarriage = Number(order.shippingAmount) > 0 || !hasLineCharges
  const requests = data.requests ?? []
  const waitingRequests = requests.filter((r) => r.status === 'PENDING').length
  const replacementNumbers = new Map((data.replacements ?? []).map((r) => [r.id, r.orderNumber]))
  // Something left to hand back: a line not yet refunded, or the delivery charge.
  const hasRefundableItems = data.items.some((i) => i.refundedQty < i.quantity) || (data.refundableDelivery ?? 0) > 0
  const hasOutstandingItems = (dispatch?.summary.lines ?? []).some((l) => l.outstandingQty > 0)
  const hold = dispatch?.preOrderHold
  const totalUnits = data.items.reduce((sum, i) => sum + i.quantity, 0)
  const dispatchedUnits = (dispatch?.summary.lines ?? []).reduce((sum, l) => sum + l.dispatchedQty, 0)
  const outstandingUnits = (dispatch?.summary.lines ?? []).reduce((sum, l) => sum + l.outstandingQty, 0)
  const refundedTotal = data.refunds
    .filter((r) => r.status !== 'FAILED')
    .reduce((sum, r) => sum + Number(r.amount), 0)

  const statusBadge = badgeFor(ORDER_STATUS_BADGE, order.status)
  const paymentBadge = badgeFor(PAYMENT_STATUS_BADGE, order.paymentStatus)
  // Same rule as the orders list, so the badge cannot say "All delivered" there
  // and "All dispatched" here about the same order.
  const parcels = dispatch?.shipments ?? []
  const allDelivered = parcels.length > 0 && parcels.every((s) => Boolean(s.deliveredAt))
  const dispatchBadge = fulfilmentBadge(dispatch ? { dispatchedUnits, outstandingUnits, allDelivered, orderStatus: order.status } : undefined)
  // A completed order with units no parcel was recorded for reads as all
  // dispatched (completedCountsAsSent), so "13 still to go" under it would be
  // the summary arguing with its own badge. Say what actually happened instead.
  const unparcelledComplete = completedCountsAsSent(order.status) && outstandingUnits > 0
  // The method it was PLACED with, not necessarily the one on it now: a customer
  // who started a card payment from their own order page and thought better of
  // it may well have gone and done the transfer instead, and this button is how
  // that gets recorded.
  const placedMethod = order.originalPaymentMethod ?? order.paymentMethod
  const awaitingManualPayment =
    (placedMethod === 'BANK_TRANSFER' || placedMethod === 'CASH') &&
    (order.paymentStatus === 'AWAITING_CONFIRMATION' || order.paymentStatus === 'PENDING')

  // Nothing goes out the door until the money is in, so an unpaid order offers
  // no Dispatch button. Failed payments are the same story.
  const paymentOutstanding = ['PENDING', 'AWAITING_CONFIRMATION', 'FAILED'].includes(order.paymentStatus)

  // Everything that has happened to this order, in one list, newest first.
  // Notes, emails, parcels and refunds each used to have a section of their own,
  // which meant answering "what happened here?" by reading four lists and doing
  // the chronology in your head.
  const events: TimelineEvent[] = [
    { id: 'created', at: order.createdAt, icon: ReceiptIcon, title: 'Order placed', note: `${totalUnits} item${totalUnits === 1 ? '' : 's'} · ${formatMoney(order.total, currencySymbol)}` },
    ...(order.paidAt ? [{
      id: 'paid',
      at: order.paidAt,
      icon: BanknoteIcon,
      title: `Payment received by ${paymentMethodLabel(order.paymentMethod).toLowerCase()}`,
      note: order.paymentReference ? `Reference ${order.paymentReference}` : undefined,
    }] : []),
    ...data.notes.map((n) => ({
      id: `note-${n.id}`,
      at: n.createdAt,
      icon: PenIcon,
      title: n.createdBy ? `Note from ${data.authors[n.createdBy] ?? 'a member of staff'}` : 'Note',
      note: n.content,
      resend: n.resendableTrigger ? { noteId: n.id } : undefined,
    })),
    ...data.emails.map((e) => ({
      id: `email-${e.id}`,
      at: e.sentAt,
      icon: MailIcon,
      title: `Email: ${e.subject}`,
      note: `${EMAIL_TRIGGER_LABEL[e.trigger] ?? e.trigger} · to ${e.to}`,
    })),
    ...(dispatch?.shipments ?? []).map((s) => ({
      id: `parcel-${s.id}`,
      at: s.shippedAt,
      icon: TruckIcon,
      title: 'Parcel dispatched',
      note: [
        s.items.map((si) => `${si.quantity} × ${itemNames.get(si.orderItemId) ?? 'an item no longer on this order'}`).join(', '),
        [s.carrier, s.trackingNumber].filter(Boolean).join(' · '),
        s.notes,
      ].filter(Boolean).join('\n'),
    })),
    // A customer's report is part of what happened to the order, so it sits in
    // the timeline too - raised, and (separately) when it was settled.
    ...requests.map((r) => ({
      id: `request-${r.id}`,
      at: r.createdAt,
      icon: r.type === 'DAMAGE' ? AlertIcon : HandIcon,
      title: `${REQUEST_TYPE_LABEL[r.type]} reported by the customer`,
      note: [
        reasonLabel(r.type, r.reason),
        r.photos.length > 0 ? `${r.photos.length} photo${r.photos.length === 1 ? '' : 's'}` : null,
      ].filter(Boolean).join(' · '),
    })),
    ...requests.filter((r) => r.decidedAt && r.status !== 'PENDING').map((r) => ({
      id: `request-decided-${r.id}`,
      at: r.decidedAt as string,
      icon: CheckCircleIcon,
      title: `${REQUEST_TYPE_LABEL[r.type]} ${REQUEST_STATUS_DISPLAY[r.status].label.toLowerCase()}`,
      note: r.adminNote ?? undefined,
    })),
    ...data.refunds.map((r) => ({
      id: `refund-${r.id}`,
      at: r.createdAt,
      icon: UndoIcon,
      title: r.status === 'FAILED'
        ? `Refund of ${formatMoney(r.amount, currencySymbol)} failed`
        : `Refunded ${formatMoney(r.amount, currencySymbol)}`,
      note: [
        r.reason,
        data.refundItems
          .filter((ri) => ri.refundId === r.id)
          .map((ri) => `${ri.quantity} × ${itemNames.get(ri.orderItemId) ?? 'an item no longer on this order'}`)
          .join(', ') || null,
        r.createdBy ? `By ${data.authors[r.createdBy] ?? 'a member of staff'}` : null,
      ].filter(Boolean).join('\n'),
    })),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())

  // The invoice's icons, drawn beside the card title (one invoice) or beside
  // that invoice's number (several), never on a row of their own.
  function invoiceActions(invoice: NonNullable<typeof invoicing>['invoices'][number]) {
    return (
      <>
        <div className="sod-action-group" role="group" aria-label="The invoice">
          <IconLink label="View the invoice" icon={EyeIcon} href={invoice.viewUrl} newTab />
          {invoicing?.pdfEnabled && <IconLink label="Download as PDF" icon={DownloadIcon} href={invoice.pdfUrl} />}
        </div>
        {(invoicing?.hasBookkeeping || invoice.status === 'ISSUED') && (
          <div className="sod-action-group" role="group" aria-label="The books">
            {/* Voided invoices get the button too, and it says the
                opposite thing: take the sale back out. Without it, an
                invoice voided while the books were down leaves VAT
                standing on a sale that never happened. */}
            {invoicing?.hasBookkeeping && (
              <IconAction
                label={invoice.status === 'VOID' ? 'Tell the books it is void' : 'Send to the books again'}
                icon={BooksIcon}
                disabled={busy}
                onClick={() => resendInvoice(invoice.id)}
              />
            )}
            {invoice.status === 'ISSUED' && (
              <IconAction label="Void the invoice" icon={VoidIcon} disabled={busy} onClick={() => voidTheInvoice(invoice)} />
            )}
          </div>
        )}

      </>
    )
  }

  function creditNoteActions(note: NonNullable<typeof crediting>['creditNotes'][number]) {
    return (
      <>
        <div className="sod-action-group" role="group" aria-label="The credit note">
          <IconLink label="View the credit note" icon={EyeIcon} href={note.viewUrl} newTab />
          {crediting?.pdfEnabled && <IconLink label="Download as PDF" icon={DownloadIcon} href={note.pdfUrl} />}
        </div>
        {crediting?.hasBookkeeping && (
          <div className="sod-action-group">
            <IconAction label="Send to the books again" icon={BooksIcon} disabled={busy} onClick={() => resendCreditNote(note.id)} />
          </div>
        )}
      </>
    )
  }

  function addressLines(address: Address): string[] {
    return [
      [address.firstName, address.lastName].filter(Boolean).join(' '),
      address.company,
      address.line1,
      address.line2,
      address.city,
      address.county,
      address.postcode,
      address.country,
    ].filter((line): line is string => Boolean(line && line.trim()))
  }

  return (
    <div className="sod-app">
      <style dangerouslySetInnerHTML={{ __html: ordersScreenCss + orderDetailCss }} />

      <div className="sox-orderhead">
        <div>
          <div className="sox-orderhead-title">
            {/* The way back to the list, drawn as the inbox draws its own on a
                phone: a chevron in glass, icon only. */}
            <a className="sod-back sox-noprint" href={`/${adminPath}/m/shop/orders${listQuery ? `?${listQuery}` : ''}`} title="Back to orders">
              <span aria-hidden="true">{BackIcon}</span>
              <span className="sr-only">Back to orders</span>
            </a>
            <h1>Order {order.orderNumber}</h1>
            <p className="sox-orderhead-meta">
              Placed {formatDateTime(order.createdAt)} ({relativeTime(order.createdAt)})
            </p>
            <div className="sox-badges">
              <span className={`badge ${statusBadge.cls}`}>{statusBadge.label}</span>
              <span className={`badge ${paymentBadge.cls}`}>{paymentBadge.label}</span>
              <span className={`badge ${dispatchBadge.cls}`}>{dispatchBadge.label}</span>
              {data.items.some((i) => i.isPreOrder) && <span className="badge badge-info">Has a pre-order</span>}
              {order.kind === 'REPLACEMENT' && <span className="badge badge-info">Replacement</span>}
              {waitingRequests > 0 && (
                <a className="badge badge-warning" href="#customer-reports" onClick={() => setSection('overview')}>
                  {waitingRequests === 1 ? 'Customer report waiting' : `${waitingRequests} customer reports waiting`}
                </a>
              )}
            </div>
          </div>
          {/* A replacement read on its own says almost nothing - a part, an
              address, no money. The order it is putting right is the context,
              so it is a link and it is the first thing under the title. */}
          {order.kind === 'REPLACEMENT' && data.parentOrder && (
            <p className="sox-orderhead-meta">
              Replacement for{' '}
              <a href={`/${adminPath}/m/shop/orders/${data.parentOrder.id}`}>{data.parentOrder.orderNumber}</a>
            </p>
          )}
        </div>
        {/* Icons in capsules, the way the inbox draws the actions on a
            conversation: the two that settle a manual payment share one, the
            rest stand alone, and the occasional ones live behind the dots. */}
        <div className="sox-orderhead-actions">
          {awaitingManualPayment && (
            <div className="sod-action-group" role="group" aria-label="Payment">
              <IconAction label="Send a payment reminder" icon={BellIcon} disabled={busy} onClick={sendPaymentReminder} />
              <IconAction label="Mark as paid" icon={BanknoteIcon} disabled={busy} onClick={confirmPayment} />
            </div>
          )}
          {hasOutstandingItems && !paymentOutstanding && (
            <div className="sod-action-group" role="group" aria-label="Dispatch">
              <IconAction label="Dispatch items" icon={TruckIcon} onClick={() => setDispatchOpen(true)} />
            </div>
          )}
          <div className="sod-action-group" role="group" aria-label="Customer">
            <IconAction label="Email the customer" icon={MailIcon} onClick={() => setEmailOpen(true)} />
          </div>
          <div className="sod-action-group sox-noprint">
            <OrderMoreMenu
              items={[
                ...(order.kind !== 'REPLACEMENT'
                  ? [{ key: 'replacement', label: 'Send a replacement', onSelect: () => setReplacementOpen(true) }]
                  : []),
                // A cancellation, return or issue report the customer asked for
                // by phone or email rather than from their order page.
                { key: 'raise-request', label: 'Raise a request for the customer', onSelect: () => setRaiseOpen(true) },
                { key: 'print', label: 'Print', onSelect: () => window.print() },
                // Money going back out, a step apart from the rest.
                ...(hasRefundableItems
                  ? [{ key: 'refund', label: 'Refund', separated: true, onSelect: () => setRefundOpen(true) }]
                  : []),
              ]}
            />
          </div>
        </div>
      </div>

      <dl className="sod-summary" aria-label="Order at a glance">
        <div><dt>Order total</dt><dd>{formatMoney(order.total, currencySymbol)}<small>{order.currency} · {totalUnits} item{totalUnits === 1 ? '' : 's'}</small></dd></div>
        <div><dt>Customer</dt><dd>{organisation || order.customerName}<small>{organisation ? order.customerName : order.customerEmail}</small></dd></div>
        <div><dt>Payment</dt><dd>{paymentBadge.label}<small>{paymentMethodLabel(order.paymentMethod)}</small></dd></div>
        <div><dt>Delivery</dt><dd>{dispatchBadge.label}<small>{!dispatch ? 'Checking parcels…' : unparcelledComplete ? `${dispatchedUnits} sent by parcel · ${outstandingUnits} marked complete without one` : `${dispatchedUnits} sent · ${outstandingUnits} still to go`}</small></dd></div>
        <div className="sod-summary-status sox-noprint">
          <dt>Status</dt>
          <dd>
            <select className="sox-select" aria-label="Order status" value={order.status} disabled={busy} onChange={(e) => setStatus(e.target.value)}>
              {/* A refunded order's status is set by the refund, so it is
                  shown when it applies but never offered as a choice. */}
              {!(SETTABLE_STATUSES as readonly string[]).includes(order.status) && (
                <option value={order.status}>{badgeFor(ORDER_STATUS_BADGE, order.status).label}</option>
              )}
              {SETTABLE_STATUSES.map((s) => <option key={s} value={s}>{ORDER_STATUS_BADGE[s]?.label ?? s}</option>)}
            </select>
            <label className="sod-summary-check">
              <input type="checkbox" checked={sendEmailOnChange} onChange={(e) => setSendEmailOnChange(e.target.checked)} />
              Email the customer
            </label>
          </dd>
        </div>
      </dl>

      {hold?.active && (
        <p className="sox-notice sox-noprint" style={{ marginBottom: '1rem' }}>
          Your shop is set to hold the whole order until every item is in stock.{' '}
          {hold.outstandingCount === 1 ? '1 item is' : `${hold.outstandingCount} items are`} still on pre-order
          {hold.expectedDate
            ? `, ${hold.outstandingCount === 1 ? 'expected' : 'the last of them expected'} on ${formatDate(hold.expectedDate)}`
            : ', with no expected date yet'}
          , so this order is not due to go out yet.
        </p>
      )}

      {pendingCharge && (
        <p className="sox-notice sox-noprint">
          A failed delivery charge is awaiting payment.{' '}
          <button type="button" className="sox-copy" onClick={() => setSection('delivery')}>Review charge</button>
        </p>
      )}
      {parcels.some((parcel) => parcel.deliveryFailed && !parcel.deliveredAt) && (
        <p className="sox-notice sox-noprint">
          A parcel has a failed delivery attempt.{' '}
          <button type="button" className="sox-copy" onClick={() => setSection('delivery')}>Review delivery</button>
        </p>
      )}
      <div className="sod-workspace">
        <div className="sod-main">
          {/* The tabs head the order's own column rather than the whole page:
              the Customer card beside them is the same on every tab, so its
              top lines up with theirs instead of sitting under a strip that
              never changes it. */}
          <TabStrip
            className="sod-navigation sox-noprint"
            items={([
              ['overview', 'Overview'], ['delivery', 'Delivery'],
              ['payment', 'Payment & documents'], ['activity', 'Activity'],
            ] as const).map(([key, label]) => ({ key, label, active: section === key, onClick: () => setSection(key) }))}
          />
          <section className="sod-panel" id="order-overview" aria-label="Order overview" hidden={section !== 'overview'}>
            {/* What the customer has told us about this order. First in the column
                while anything is still waiting, because a photograph of a broken
                leg is the reason somebody opened the order in the first place; the
                decision itself is made on the requests screen, which carries the
                refund and replacement steps that go with it. */}
            {requests.length > 0 && waitingRequests > 0 && (
              <CustomerReports requests={requests} itemNames={itemNames} replacementNumbers={replacementNumbers} adminPath={adminPath} currencySymbol={currencySymbol} />
            )}

            <section className="sox-card">
              <div className="sox-card-head">
                <h2>Items</h2>
                <span className="sox-muted" style={{ fontSize: '0.8125rem' }}>
                  {totalUnits} item{totalUnits === 1 ? '' : 's'}
                  {dispatch ? ` · ${dispatchedUnits} sent · ${outstandingUnits} still to go` : ''}
                </span>
              </div>
              <div className="sox-card-body is-flush">
                <table className="sox-items">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th className="sox-num">Unit price</th>
                      <th className="sox-num">Qty</th>
                      <th className="sox-num">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((item) => {
                      const line = dispatchByItem.get(item.id)
                      const deliveredQty = deliveredByItem.get(item.id) ?? 0
                      // "Sent" means still on its way once anything has landed,
                      // so a line that has fully arrived reads "1 delivered"
                      // rather than "1 sent" and "1 delivered" side by side.
                      const inTransitQty = Math.max(0, (line?.dispatchedQty ?? 0) - deliveredQty)
                      const split = splitLines.get(item.id) ?? splitOrderLine(item)
                      const storefrontHref = item.productId ? data.storefrontHrefs?.[item.productId] : undefined
                      // Each charge folded into the line (the delivery service
                      // it went by) gets a row of its own under it, with its
                      // own unit price, quantity and total, so the money reads
                      // down the table rather than turning up as a line in
                      // Totals. The detail row naming the service ("Delivery:
                      // Kerbside") moves onto that row, matched on its label.
                      const sameLabel = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
                      const allFields = item.lineMeta?.fields ?? []
                      const fields = allFields.filter((f) => !split.charges.some((c) => sameLabel(c.label, f.label)))
                      return (
                        <Fragment key={item.id}>
                        <tr className={split.charges.length > 0 ? 'sod-has-charges' : undefined}>
                          <td>
                            {/* The page the customer bought it from, in a new tab -
                                not the product editor, which for a variation is
                                only a note saying to edit it somewhere else. */}
                            {storefrontHref ? (
                              <a className="sox-item-name" href={storefrontHref} target="_blank" rel="noopener noreferrer">{item.productName}</a>
                            ) : (
                              <span className="sox-item-name">{item.productName}</span>
                            )}
                            {(item.productSku || deliveredQty > 0 || inTransitQty > 0) && (
                              <div className="sod-sku-row">
                                {item.productSku && <p className="sox-sub sox-mono">{item.productSku}</p>}
                                {deliveredQty > 0 && <span className="badge badge-success">{deliveredQty} delivered</span>}
                                {/* Nothing left to send and nothing landed yet: every
                                    unit is on its way, so say so rather than a count
                                    that just repeats the Qty column. */}
                                {inTransitQty > 0 && (
                                  <span className="badge badge-success">
                                    {line && line.outstandingQty === 0 && deliveredQty === 0 ? 'All sent' : `${inTransitQty} sent`}
                                  </span>
                                )}
                              </div>
                            )}
                            {fields.length > 0 ? (
                              <ul className="sox-meta-list">
                                {fields.map((f, i) => (
                                  <li key={i}>
                                    <b>{f.label}:</b>{' '}
                                    {f.href ? <a href={f.href} target="_blank" rel="noopener noreferrer">{f.value}</a> : f.value}
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                            <div className="sox-linepills">
                              {item.isPreOrder && (
                                <span className="badge badge-info">
                                  Pre-order{item.preOrderDispatchDate ? ` · due ${formatDate(item.preOrderDispatchDate)}` : ''}
                                </span>
                              )}
                              {line && line.outstandingQty > 0 && line.dispatchedQty > 0 && <span className="badge badge-warning">{line.outstandingQty} to go</span>}
                              {item.refundedQty > 0 && <span className="badge badge-warning">{item.refundedQty} refunded</span>}
                            </div>
                            {/* What was sent out to put THIS line right. Against
                                the line rather than only in the card below,
                                because "we sent a gas lift" is an answer about
                                the chair and nothing else on the order. */}
                            {(replacementsByItem.get(item.id) ?? []).map((sent, i) => (
                              <p className="sox-sub" key={`${sent.orderId}-${i}`}>
                                {sent.quantity} × {sent.productName} sent as{' '}
                                <a href={`/${adminPath}/m/shop/orders/${sent.orderId}`}>{sent.orderNumber}</a>
                                {' · '}
                                {badgeFor(ORDER_STATUS_BADGE, sent.status).label.toLowerCase()}
                              </p>
                            ))}
                          </td>
                          <td className="sox-num">{formatMoney(split.goodsUnitPrice, currencySymbol)}</td>
                          <td className="sox-num">{item.quantity}</td>
                          <td className="sox-num">{formatMoney(split.goodsTotal, currencySymbol)}</td>
                        </tr>
                        {split.charges.map((charge, i) => {
                          const field = allFields.find((f) => sameLabel(f.label, charge.label))
                          // Stored per unit; the line total is what was charged
                          // (capped at the line, see order-line-charges), so the
                          // unit figure is worked back from it.
                          const unit = item.quantity > 0 ? Math.round((charge.amount / item.quantity + Number.EPSILON) * 100) / 100 : charge.amount
                          return (
                            <tr key={`${item.id}-charge-${charge.label}`} className={`sod-charge-row${i === split.charges.length - 1 ? ' is-last' : ''}`}>
                              <td>
                                <b>{charge.label}</b>
                                {field?.value ? <>: {field.href ? <a href={field.href} target="_blank" rel="noopener noreferrer">{field.value}</a> : field.value}</> : null}
                              </td>
                              <td className="sox-num">{formatMoney(unit, currencySymbol)}</td>
                              <td className="sox-num">{item.quantity}</td>
                              <td className="sox-num">{formatMoney(charge.amount, currencySymbol)}</td>
                            </tr>
                          )
                        })}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            <div className="sod-pair">
            <div className="sod-panels">{panels}</div>
            <section className="sox-card">
              <div className="sox-card-head"><h2>Totals</h2></div>
              <div className="sox-card-body">
                <dl className="sox-totals">
                  {/* The lines as listed above, delivery rows included - each
                      line's delivery has its own row in Items now, so it is
                      not repeated down here. */}
                  <dt>Subtotal</dt><dd>{formatMoney(order.subtotal, currencySymbol)}</dd>
                  {Number(order.discountAmount) > 0 && (
                    <>
                      <dt>Discount{order.couponCode ? ` (${order.couponCode})` : ''}</dt>
                      <dd>-{formatMoney(order.discountAmount, currencySymbol)}</dd>
                    </>
                  )}
                  {showCarriage && (
                    <>
                      <dt>Delivery{order.shippingRateName ? ` (${order.shippingRateName})` : ''}</dt>
                      <dd>{formatMoney(order.shippingAmount, currencySymbol)}</dd>
                    </>
                  )}
                  <dt>Tax{order.taxMode === 'INCLUSIVE' ? ' (included)' : ''}</dt>
                  <dd>{formatMoney(order.taxAmount, currencySymbol)}</dd>
                  <dt className="sox-total-row">Total</dt>
                  <dd className="sox-total-row">{formatMoney(order.total, currencySymbol)}</dd>
                  {refundedTotal > 0 && (
                    <>
                      <dt>Refunded</dt><dd>-{formatMoney(refundedTotal, currencySymbol)}</dd>
                      <dt style={{ fontWeight: 600 }}>Kept</dt>
                      <dd style={{ fontWeight: 600 }}>{formatMoney(Number(order.total) - refundedTotal, currencySymbol)}</dd>
                    </>
                  )}
                </dl>
              </div>
            </section>
            </div>
            {requests.length > 0 && waitingRequests === 0 && (
              <CustomerReports requests={requests} itemNames={itemNames} replacementNumbers={replacementNumbers} adminPath={adminPath} currencySymbol={currencySymbol} />
            )}

            {/* Replacement orders remain with the original items for context. */}
            {(data.replacements ?? []).length > 0 && (
              <section className="sox-card">
                <div className="sox-card-head"><h2>Replacements sent</h2></div>
                <div className="sox-card-body">
                  <ul className="sox-list">
                    {(data.replacements ?? []).map((replacement) => (
                      <li key={replacement.id} className="sox-list-row">
                        <div>
                          <a className="sox-item-name" href={`/${adminPath}/m/shop/orders/${replacement.id}`}>
                            {replacement.orderNumber}
                          </a>
                          <p className="sox-list-sub">
                            Raised {formatDate(replacement.createdAt)}
                            {' · '}
                            {badgeFor(ORDER_STATUS_BADGE, replacement.status).label}
                            {' · '}
                            {Number(replacement.total) > 0
                              ? formatMoney(replacement.total, currencySymbol)
                              : 'free of charge'}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            )}

            {data.downloads.length > 0 && (
              <section className="sox-card sox-noprint">
                <div className="sox-card-head"><h2>Digital downloads</h2></div>
                <div className="sox-card-body">
                  <ul className="sox-list">
                    {data.downloads.map((d) => (
                      <li key={d.id}>
                        <div className="sox-list-main">
                          <p className="sox-list-title">{itemNames.get(d.orderItemId) ?? 'Download'}</p>
                          <p className="sox-list-sub">
                            Downloaded {d.downloadCount} time{d.downloadCount === 1 ? '' : 's'}
                            {d.expiresAt ? ` · link expires ${formatDate(d.expiresAt)}` : ' · link does not expire'}
                          </p>
                        </div>
                        <CopyAction label="Copy the download link" onCopy={() => copy(`${window.location.origin}/shop/downloads/${d.token}`, 'The download link')} />
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            )}

            {children}
          </section>
          <section className="sod-panel" id="order-delivery" aria-label="Delivery" hidden={section !== 'delivery'}>
            <div className={dispatch ? 'sod-pair' : 'sod-solo'}>
            <section className="sox-card">
              <div className="sox-card-head">
                <h2>Delivery address</h2>
                {addressDraft === null && (
                  <span className="sod-head-icons sox-noprint">
                    <CopyAction label="Copy the address" onCopy={() => copy(addressLines(order.shippingAddress).join('\n'), 'The address')} />
                    <IconAction
                      quiet
                      label={`Edit the address and ${instructionsLabel.toLowerCase()}`}
                      icon={PenIcon}
                      onClick={() => { setEmailAddressChange(false); setAddressDraft({ ...order.shippingAddress }); setInstructionsDraft(order.deliveryInstructions ?? '') }}
                    />
                  </span>
                )}
              </div>
              <div className="sox-card-body">
                {addressDraft !== null ? (
                  <div style={{ display: 'grid', gap: '0.5rem' }}>
                    {([
                      ['firstName', 'First name'],
                      ['lastName', 'Last name'],
                      // Legacy: only offered where the order already carries one.
                      ...(order.shippingAddress.company ? [['company', 'Company'] as const] : []),
                      ['line1', 'Address line 1'],
                      ['line2', 'Address line 2'],
                      ['city', 'Town or city'],
                      ['county', 'County'],
                      ['postcode', 'Postcode'],
                      ['country', 'Country (two letter code, e.g. GB)'],
                      ['phone', 'Phone'],
                    ] as const).map(([key, label]) => (
                      <label key={key} style={{ display: 'grid', gap: '0.125rem', fontSize: '0.75rem' }}>
                        {label}
                        <input
                          className="sox-input"
                          type="text"
                          maxLength={key === 'country' ? 2 : 200}
                          disabled={busy}
                          value={addressDraft[key] ?? ''}
                          onChange={(e) => setAddressDraft({ ...addressDraft, [key]: e.target.value })}
                        />
                      </label>
                    ))}
                    <label style={{ display: 'grid', gap: '0.125rem', fontSize: '0.75rem' }}>
                      {instructionsLabel}
                      <textarea
                        className="sox-input"
                        rows={3}
                        maxLength={DELIVERY_INSTRUCTIONS_MAX_LENGTH}
                        disabled={busy}
                        value={instructionsDraft}
                        onChange={(e) => setInstructionsDraft(e.target.value)}
                      />
                    </label>
                    <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', fontSize: '0.8125rem' }}>
                      <input type="checkbox" checked={emailAddressChange} disabled={busy} onChange={(e) => setEmailAddressChange(e.target.checked)} />
                      Email what changed to the customer
                    </label>
                    <div style={{ display: 'flex', gap: '0.375rem' }}>
                      <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={saveAddress}>Save</button>
                      <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setAddressDraft(null)}>Cancel</button>
                    </div>
                    <span className="sox-muted" style={{ fontSize: '0.75rem' }}>
                      Parcels already booked with a courier keep the address they were booked with.
                    </span>
                  </div>
                ) : (
                  <>
                <address className="sox-address">
                  {addressLines(order.shippingAddress).map((line, i) => <span key={i}>{line}<br /></span>)}
                </address>
                {order.shippingAddress.phone && <p className="sox-sub">{order.shippingAddress.phone}</p>}
                  </>
                )}
                {/* Only where the customer actually said something. Under the
                    address rather than in a card of its own, because it is the
                    rest of that sentence - and set apart, because a gate code
                    read as though it were an address line is a gate code nobody
                    acts on. Kept in the print, unlike the Copy button beside it:
                    a picking list wants it. */}
                {addressDraft === null && order.deliveryInstructions?.trim() && (
                  <div className="sox-instructions">
                    <strong>{instructionsLabel}</strong>
                    <p>{order.deliveryInstructions.trim()}</p>
                  </div>
                )}
              </div>
            </section>

            {dispatch && dispatch.shipments.length > 0 && (
              <section className="sox-card">
                <div className="sox-card-head"><h2>Parcels &amp; tracking</h2></div>
                <div className="sox-card-body">
                  <ul className="sox-list">
                    {dispatch.shipments.map((shipment) => (
                      <li key={shipment.id}>
                        <div className="sox-list-main">
                          <p className="sox-list-title">
                            {formatDate(shipment.shippedAt)}
                            {shipment.carrier ? ` · ${shipment.carrier}` : ''}
                            {/* Only ever set on a parcel that went out with
                                nothing to follow and was given something later,
                                so it says what happened rather than restating
                                what the dispatch note already carried. */}
                            {shipment.trackingNotifiedAt ? toldText(data.notes, shipment.id, TRACKING_EMAILS, ' · tracking sent to the customer') : ''}
                          </p>
                          <AdminShipmentTracking shipment={shipment} />
                          <p className="sox-list-sub">
                            {shipment.items.map((si) => `${si.quantity} × ${itemNames.get(si.orderItemId) ?? 'an item no longer on this order'}`).join(', ')}
                            {shipment.notes ? ` - ${shipment.notes}` : ''}
                          </p>
                          {(shipment.booking?.date || shipment.deliveryDate) && (
                            <p className="sox-list-sub">
                              Delivery booked for {shipment.booking?.date || shipment.deliveryDate}
                              {(shipment.booking?.slotStart ?? shipment.deliverySlotStart)
                                && (shipment.booking?.slotEnd ?? shipment.deliverySlotEnd)
                                ? (shipment.booking?.slotStart ?? shipment.deliverySlotStart) === '00:00'
                                  ? `, by ${shipment.booking?.slotEnd ?? shipment.deliverySlotEnd}`
                                  : `, ${shipment.booking?.slotStart ?? shipment.deliverySlotStart} to ${shipment.booking?.slotEnd ?? shipment.deliverySlotEnd}`
                                : ' - no time window yet'}
                              {shipment.slotNotifiedAt ? toldText(data.notes, shipment.id, SLOT_EMAILS, ' · customer told') : ''}
                            </p>
                          )}
                          {shipment.trackingStage && (
                            <p className="sox-list-sub">
                              Courier says: {shipment.trackingStage}
                              {shipment.deliveredAt ? ` · delivered ${formatDate(shipment.deliveredAt)}` : ''}
                            </p>
                          )}
                          {/* The van, while it is out with this parcel - the
                              same map the customer is watching. Asked about
                              only for a parcel still on its way; the route
                              decides whether there is a van to show. */}
                          {!shipment.deliveredAt && !shipment.deliveryFailed
                            && (shipment.trackingUrl || shipment.trackingShortCode) && (
                            <AdminLiveDelivery orderId={order.id} shipmentId={shipment.id} />
                          )}
                          {/* One delivery the courier carries as several
                              boxes. The parcel is only delivered once every
                              box is, so this is where staff see which one is
                              still out, and which have no follow-my-parcel
                              link yet (edit the parcel to add them). */}
                          {isSplitConsignment(shipment.consignmentParcels) && (
                            <div className="sox-list-sub">
                              <span>
                                {consignmentProgressLine(shipment.consignmentParcels)}
                                {shipment.consignmentNumber ? ` · ref ${shipment.consignmentNumber}` : ''}
                              </span>
                              <ol style={{ margin: '0.25rem 0 0', paddingLeft: '1.25rem', display: 'grid', gap: '0.125rem' }}>
                                {shipment.consignmentParcels.map((box) => {
                                  const boxHref = dpdBoxTrackingHref(box)
                                  return (
                                  <li key={box.code}>
                                    {boxHref ? (
                                      <a href={boxHref} target="_blank" rel="noopener noreferrer" className="sox-mono">{box.number}</a>
                                    ) : (
                                      <span className="sox-mono">{box.number}</span>
                                    )}
                                    {' · '}
                                    {box.delivered
                                      ? `Delivered${box.deliveredAt ? ` ${formatDateTime(box.deliveredAt)}` : ''}${box.receivedBy ? ` to ${box.receivedBy}` : ''}`
                                      : box.stage ?? 'No news yet'}
                                    {box.shortCode ? '' : ' · no follow link yet'}
                                    {box.photoUrl && (
                                      <>
                                        {' · '}
                                        <a href={box.photoUrl} target="_blank" rel="noopener noreferrer">
                                          {(shipment.consignmentParcels ?? []).filter((b) => b.photoUrl === box.photoUrl).length > 1
                                            ? 'photo (shared by this drop)'
                                            : 'photo'}
                                        </a>
                                      </>
                                    )}
                                  </li>
                                  )
                                })}
                              </ol>
                            </div>
                          )}
                          {/* A failed attempt, and what the customer is being
                              told to do about it. The courier sometimes rings
                              the customer themselves once the shop has spoken to
                              them, and the customer should not be chasing a
                              depot that is about to ring them. */}
                          {shipment.deliveryFailed && (
                            <div className="sox-list-sub" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
                              <span>
                                {shipment.courierRebooks || shipment.courierRearrangingAt
                                  ? `Delivery failed · customer told ${shipment.carrier || 'the courier'} will be in touch to rebook`
                                  : `Delivery failed · customer told to contact ${shipment.carrier || 'the courier'} to rebook`}
                                {shipment.failedNotifiedAt ? toldText(data.notes, shipment.id, FAILED_DELIVERY_EMAILS, ' · customer emailed') : ''}
                              </span>
                              {!shipment.courierRebooks && (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm sox-noprint"
                                  disabled={busy}
                                  onClick={() => setCourierRearranging(shipment, !shipment.courierRearrangingAt)}
                                >
                                  {shipment.courierRearrangingAt
                                    ? 'Customer should contact them instead'
                                    : `${shipment.carrier || 'Courier'} will contact the customer`}
                                </button>
                              )}
                            </div>
                          )}
                          {/* The customer has been told to arrange this
                              delivery with the courier themselves, or can be.
                              Not offered once it has arrived, or while a
                              failed attempt has its own instructions. */}
                          {!shipment.deliveredAt && !shipment.deliveryFailed && (
                            <div className="sox-list-sub" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
                              {shipment.courierContactAt && (
                                <span>
                                  Customer told to contact {shipment.carrier || 'the courier'} to arrange delivery
                                  {` · since ${formatDateTime(shipment.courierContactAt)}`}
                                </span>
                              )}
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm sox-noprint"
                                disabled={busy}
                                onClick={() => setCourierContact(shipment, !shipment.courierContactAt)}
                              >
                                {shipment.courierContactAt
                                  ? 'Take back'
                                  : `Ask customer to contact ${shipment.carrier || 'the courier'}`}
                              </button>
                            </div>
                          )}
                          {/* A delay staff have reported, and what the
                              customer's page is saying about it. */}
                          {shipment.delayOpen && !shipment.deliveredAt && (
                            <div className="sox-list-sub" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
                              <span>
                                {shipment.delayOpen === 'today'
                                  ? 'Running late · customer told you are still trying today'
                                  : shipment.deliveryDelayReason === 'missed'
                                    ? 'Missed delivery · customer told it is being rebooked'
                                    : 'Delayed · customer told a new date will follow'}
                                {shipment.deliveryDelayedAt ? ` · reported ${formatDateTime(shipment.deliveryDelayedAt)}` : ''}
                                {shipment.deliveryDelayNote ? ` · "${shipment.deliveryDelayNote}"` : ''}
                              </span>
                              <button type="button" className="btn btn-ghost btn-sm sox-noprint" disabled={busy} onClick={() => clearDelay(shipment)}>
                                Take back
                              </button>
                            </div>
                          )}
                          {!shipment.delayOpen && shipment.deliveryDelayedAt && (
                            <p className="sox-list-sub">{shipment.deliveryDelayReason === 'missed' ? 'Missed delivery' : 'Was delayed'} (reported {formatDateTime(shipment.deliveryDelayedAt)}){shipment.deliveredAt || order.status === 'COMPLETED' ? '' : ' · since given a new date'}</p>
                          )}
                          {shipment.signatureUrl && (
                            <>
                              <p className="sox-list-sub">
                                Signed for
                                {shipment.signedBy ? ` by ${shipment.signedBy}` : ''}
                                {shipment.signedAt ? ` · ${formatDateTime(shipment.signedAt)}` : ''}
                              </p>
                              {/* Linked to full size: Palletways' proof is the whole signed
                                  delivery note, unreadable at a squiggle's size. */}
                              <a href={shipment.signatureUrl} target="_blank" rel="noopener noreferrer" className="sox-signature-link">
                                {/* eslint-disable-next-line @next/next/no-img-element -- a third-party
                                    signature of unknown dimensions; next/image wants a size nobody here
                                    can give it. */}
                                <img
                                  className="sox-signature"
                                  src={shipment.signatureUrl}
                                  alt={shipment.signedBy ? `Proof of delivery, signed for by ${shipment.signedBy}` : 'Proof of delivery'}
                                  loading="lazy"
                                />
                              </a>
                            </>
                          )}
                          {shipment.deliveryPhotoUrl && (
                            <a href={shipment.deliveryPhotoUrl} target="_blank" rel="noopener noreferrer" className="sox-delivery-photo-link">
                              {/* eslint-disable-next-line @next/next/no-img-element -- a third-party
                                  photograph of unknown dimensions; next/image wants a size nobody here
                                  can give it. */}
                              <img
                                className="sox-delivery-photo"
                                src={shipment.deliveryPhotoUrl}
                                alt="The courier's photograph of the delivery"
                                loading="lazy"
                              />
                            </a>
                          )}
                        </div>
                        <div className="sod-action-group sox-noprint" role="group" aria-label="This parcel">
                          {!shipment.deliveredAt && !shipment.signedAt && !shipment.signedBy?.trim() && order.status !== 'COMPLETED' && (
                            <IconAction
                              label={shipment.delayOpen === 'rebooking' ? 'Add the new delivery date' : 'Report a delay'}
                              icon={ClockIcon}
                              disabled={busy}
                              onClick={() => setDelayParcelId(shipment.id)}
                            />
                          )}
                          <IconAction label="Edit tracking" icon={PenIcon} disabled={busy} onClick={() => setEditingParcelId(shipment.id)} />
                          <IconAction label="Undo this dispatch" icon={UndoIcon} disabled={busy} onClick={() => undoDispatch(shipment)} />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            )}
            {dispatch && dispatch.shipments.length === 0 && (
              <p className="sox-notice">No parcels recorded yet. Use Dispatch items when the goods are ready to go.</p>
            )}
            </div>

            {/* Something the customer owes on top of the order - a redelivery
                fee - and their choice of paying it or cancelling instead. */}
            <OrderChargesPanel orderId={orderId} orderStatus={order.status} currencySymbol={currencySymbol} onChanged={refresh} onPendingChange={setPendingCharge} />

          </section>
          <section className="sod-panel" id="order-payment" aria-label="Payment and documents" hidden={section !== 'payment'}>
            <div className={order.billingAddress ? 'sod-pair' : 'sod-solo'}>
            <section className="sox-card">
              <div className="sox-card-head"><h2>Payment</h2></div>
              <div className="sox-card-body">
                <dl className="sox-detail">
                  <div className="sox-detail-row">
                    <dt>Method</dt>
                    <dd>{paymentMethodLabel(order.paymentMethod)}</dd>
                  </div>
                  <div className="sox-detail-row">
                    <dt>State</dt>
                    <dd><span className={`badge ${paymentBadge.cls}`}>{paymentBadge.label}</span></dd>
                  </div>
                  {order.paidAt && (
                    <div className="sox-detail-row">
                      <dt>Paid</dt>
                      <dd>{formatDateTime(order.paidAt)}</dd>
                    </div>
                  )}
                  {order.paymentReference && (
                    <div className="sox-detail-row">
                      <dt>Reference</dt>
                      <dd className="sox-mono" style={{ fontSize: '0.8125rem' }}>{order.paymentReference}</dd>
                    </div>
                  )}
                </dl>
              </div>
            </section>
            {order.billingAddress && (
              <section className="sox-card">
                <div className="sox-card-head"><h2>Billing address</h2></div>
                <div className="sox-card-body">
                  <address className="sox-address">
                    {addressLines(order.billingAddress).map((line, i) => <span key={i}>{line}<br /></span>)}
                  </address>
                </div>
              </section>
            )}
            </div>

            {/* The proforma. Its own card rather than a row on the invoice one,
                because a shop can perfectly well want proformas and not want
                invoices - the two switches are separate and this card follows its
                own. Nothing to press: there is no document to raise, only one to
                read, since it is drawn from the order every time it is opened. */}
            {invoicing?.proforma && (
              <section className="sox-card sox-noprint">
                <div className="sox-card-head">
                  <h2>Proforma</h2>
                  <div className="sod-action-group" role="group" aria-label="The proforma">
                    <IconLink label="View the proforma" icon={EyeIcon} href={invoicing.proforma.viewUrl} newTab />
                    {invoicing.pdfEnabled && <IconLink label="Download as PDF" icon={DownloadIcon} href={invoicing.proforma.pdfUrl} />}
                  </div>
                </div>
                <div className="sox-card-body" style={{ display: 'grid', gap: '0.75rem' }}>
                  <p className="sox-sub" style={{ margin: 0 }}>
                    {invoicing.proforma.paid
                      ? 'This order has been paid, so the proforma now says so. It stays available for the customer\u2019s own records.'
                      : 'What is owed, how to pay it, and how long each line takes once payment reaches us. Not a VAT invoice, and it says so on its face.'}
                  </p>
                </div>
              </section>
            )}

            {/* Invoicing. The whole card is absent on a shop that has not switched
                it on, which is nearly all of them - see the panel's own comment in
                app/api/admin/orders/[id]/invoice/route.ts. */}
            {invoicing?.enabled && (
              <section className="sox-card sox-noprint">
                <div className="sox-card-head">
                  <h2>Invoice</h2>
                  {invoicing.invoices.length === 1 && <div className="sod-actions">{invoiceActions(invoicing.invoices[0]!)}</div>}
                </div>
                <div className="sox-card-body" style={{ display: 'grid', gap: '0.75rem' }}>
                  {invoicing.invoices.every((invoice) => invoice.orderChargeId) && (
                    <>
                      <p className="sox-sub" style={{ margin: 0 }}>
                        {invoicing.issueOn === 'MANUAL'
                          ? 'This shop raises invoices by hand.'
                          : `Raised automatically when an order is ${INVOICE_TRIGGER_WORDING[invoicing.issueOn]}. This one has not been yet.`}
                      </p>
                      <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={issueInvoice}>
                        Raise the invoice now
                      </button>
                    </>
                  )}
                  {/* A paid fee with no invoice of its own yet - paid while the
                      shop raised invoices by hand, or its invoice would not raise
                      at the time. Each gets its own invoice, never a line on the
                      order's. */}
                  {(invoicing.chargesToInvoice ?? []).length > 0 && invoicing.invoices.some((invoice) => !invoice.orderChargeId) && (
                    <>
                      <p className="sox-sub" style={{ margin: 0 }}>
                        {(invoicing.chargesToInvoice ?? []).map((charge) => `${charge.reason} (${formatMoney(charge.total, currencySymbol)})`).join(', ')}
                        {' '}was paid separately and has no invoice of its own yet.
                      </p>
                      <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={issueChargeInvoices}>
                        Raise its invoice
                      </button>
                    </>
                  )}
                  {invoicing.invoices.map((invoice) => (
                    <div key={invoice.id} style={{ display: 'grid', gap: '0.375rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <strong className="sox-mono">{invoice.invoiceNumber}</strong>
                        {invoice.chargeReason && <span className="badge badge-default">{invoice.chargeReason}</span>}
                        {invoice.status === 'VOID'
                          ? <span className="badge badge-default">Void</span>
                          : invoice.supersededAt
                            ? <span className="badge badge-warning">Replaced</span>
                            : <span className="badge badge-success">Issued</span>}
                        <span className="sox-muted">{formatDate(invoice.issuedAt)}</span>
                        {invoicing.invoices.length > 1 && <div className="sod-actions" style={{ marginLeft: 'auto' }}>{invoiceActions(invoice)}</div>}
                      </div>
                      <div className="sox-sub">
                        {formatMoney(invoice.total, invoice.currencySymbol || currencySymbol)}
                        {Number(invoice.taxAmount) > 0 && ` · tax ${formatMoney(invoice.taxAmount, invoice.currencySymbol || currencySymbol)}`}
                        {invoice.issuedBy === 'MANUAL' ? ' · raised by hand' : ''}
                      </div>
                      {invoice.voidReason && <div className="sox-sub">Voided: {invoice.voidReason}</div>}
                      {invoice.supersedeReason && <div className="sox-sub">{invoice.supersedeReason}</div>}
                      {/* What the books made of it. A failure here is the one that
                          otherwise goes unnoticed until the VAT return is due, so
                          it is stated rather than logged. */}
                      {invoice.sinkResults.map((result) => (
                        <div key={result.id} className="sox-sub">
                          {result.ok ? '✓' : '⚠'} {result.id}: {result.message}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Credit notes. Absent unless the shop invoices and has credit notes
                switched on, and quiet until there is something to show - a card
                saying "no refunds" on every order would be noise on the great
                majority of them. */}
            {crediting?.enabled
              && (crediting.creditNotes.length > 0
                || uncreditedRefunds.length > 0
                || nettedRefunds.length > 0
                || preInvoiceRefunds.length > 0) && (
              <section className="sox-card sox-noprint">
                <div className="sox-card-head">
                  <h2>Credit notes</h2>
                  {crediting.creditNotes.length === 1 && <div className="sod-actions">{creditNoteActions(crediting.creditNotes[0]!)}</div>}
                </div>
                <div className="sox-card-body" style={{ display: 'grid', gap: '0.75rem' }}>
                  {crediting.creditNotes.map((note) => (
                    <div key={note.id} style={{ display: 'grid', gap: '0.375rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <strong className="sox-mono">{note.creditNoteNumber}</strong>
                        <span className="badge badge-default">Credited</span>
                        <span className="sox-muted">{formatDate(note.issuedAt)}</span>
                        {crediting.creditNotes.length > 1 && <div className="sod-actions" style={{ marginLeft: 'auto' }}>{creditNoteActions(note)}</div>}
                      </div>
                      <div className="sox-sub">
                        {formatMoney(note.total, note.currencySymbol || currencySymbol)}
                        {Number(note.taxAmount) > 0 && ` · tax ${formatMoney(note.taxAmount, note.currencySymbol || currencySymbol)}`}
                        {note.invoiceNumber ? ` · against ${note.invoiceNumber}` : ''}
                        {note.issuedBy === 'MANUAL' ? ' · raised by hand' : ''}
                      </div>
                      {note.reason && <div className="sox-sub">Reason: {note.reason}</div>}
                      {/* What the books made of it. Same reasoning as the
                          invoice's: a credit that never reached them is VAT the
                          shop hands over on money it gave back, and nobody
                          notices until the return is due. */}
                      {note.sinkResults.map((result) => (
                        <div key={result.id} className="sox-sub">
                          {result.ok ? '✓' : '⚠'} {result.id}: {result.message}
                        </div>
                      ))}
                    </div>
                  ))}
                  {/* Money that went back before the invoice was raised. The
                      invoice went out without those units on it, so there is
                      nothing to credit and nothing to press - said plainly here
                      so an empty credit note panel does not read as a job
                      somebody forgot to do. */}
                  {nettedRefunds.map((refund) => (
                    <div key={refund.id} className="sox-sub">
                      The {formatMoney(refund.amount, currencySymbol)} refund of {formatDate(refund.createdAt)} went back before
                      the invoice was raised, so it was left off the invoice. No credit note needed.
                    </div>
                  ))}
                  {/* The same thing, before the invoice exists. */}
                  {preInvoiceRefunds.map((refund) => (
                    <div key={refund.id} className="sox-sub">
                      The {formatMoney(refund.amount, currencySymbol)} refund of {formatDate(refund.createdAt)} came back before
                      this order was invoiced. It will be left off the invoice when it goes out, so no credit note is needed.
                    </div>
                  ))}
                  {/* A refund whose credit note never got raised - the books were
                      down, credit notes were off at the time, or the refund
                      settled hours later on the reconcile run. Left visible
                      rather than retried silently, because the owner is the one
                      who knows whether it should exist. */}
                  {uncreditedRefunds.map((refund) => (
                    <div key={refund.id} style={{ display: 'grid', gap: '0.375rem' }}>
                      <div className="sox-sub">
                        No credit note for the {formatMoney(refund.amount, currencySymbol)} refund of {formatDate(refund.createdAt)}.
                      </div>
                      <div>
                        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => issueCreditNote(refund.id)}>
                          Raise the credit note
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

          </section>
          <section className="sod-panel" id="order-activity" aria-label="Activity and checkout agreements" hidden={section !== 'activity'}>
            <section className="sox-card">
              <div className="sox-card-head"><h2>History</h2></div>
              <div className="sox-card-body">
                <div className="sox-composer sox-noprint" style={{ marginTop: 0, paddingTop: 0, borderTop: 0 }}>
                  <textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Add a note - only you and your team ever see these."
                    aria-label="Add a note to this order"
                  />
                  <div className="sox-composer-row">
                    <span className="sox-muted" style={{ fontSize: '0.75rem' }}>Notes are never shown to the customer.</span>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !note.trim()} onClick={addNote}>Add note</button>
                  </div>
                </div>
                <ul className="sox-timeline" style={{ marginTop: '1rem' }}>
                  {events.map((event) => (
                    <li key={event.id} className="sox-event">
                      <span className="sox-event-icon" aria-hidden="true">{event.icon}</span>
                      <div className="sox-event-body">
                        <p className="sox-event-title">{event.title}</p>
                        {event.note && <p className="sox-event-note">{event.note}</p>}
                        <p className="sox-event-when">{formatDateTime(event.at)}</p>
                        {event.resend && (
                          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => resendFailedEmail(event.resend!.noteId)}>
                            Resend email
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </section>

            {/* The point of storing what was ticked is being able to look at it, so
                it is on the order rather than buried in an export. The statement is
                the one the shopper actually saw, not today's wording. */}
            {order.agreements && order.agreements.length > 0 && (
              <section className="sox-card">
                <div className="sox-card-head"><h2>Agreed at checkout</h2></div>
                <div className="sox-card-body">
                  <ul className="sox-list">
                    {order.agreements.map((agreement) => (
                      <li key={agreement.id}>
                        <div className="sox-list-main" style={{ display: 'flex', gap: '0.5rem', alignItems: 'baseline' }}>
                          <span aria-hidden="true" style={{ color: agreement.accepted ? 'var(--color-success)' : 'var(--color-text-secondary)' }}>
                            {agreement.accepted ? '✓' : '✗'}
                          </span>
                          <span>
                            {agreement.statement.replace(/\[([^\]]*)\]/g, '$1')}
                            {agreement.required && <span className="sox-muted"> (required)</span>}
                            {agreement.acceptedAt && <span className="sox-muted"> - {formatDateTime(agreement.acceptedAt)}</span>}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            )}

          </section>
        </div>
        <aside className="sod-inspector" aria-label="Customer and order management">
          <section className="sox-card">
            <div className="sox-card-head">
              <h2>Customer</h2>
              {/* Their other orders, in a tab of their own so this one stays
                  where it was - and only once there are other orders to see. */}
              {data.customer.orderCount > 1 ? (
                <AdminTooltip
                  className="sox-noprint"
                  placement="bottom"
                  title={`${data.customer.orderCount} orders`}
                  body={[
                    `${formatMoney(data.customer.totalSpent, currencySymbol)} spent`,
                    data.customer.firstOrderAt ? `since ${formatDate(data.customer.firstOrderAt)}` : null,
                  ].filter(Boolean).join(' · ')}
                >
                  <a
                    className="sod-head-link"
                    href={`/${adminPath}/m/shop/customers/${encodeURIComponent(order.customerEmail)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    All their orders {NewTabIcon}
                  </a>
                </AdminTooltip>
              ) : (
                <span className="sod-head-note">Their first order</span>
              )}
            </div>
            <div className="sox-card-body">
              <dl className="sox-detail">
                <div className="sox-detail-row">
                  <dt>Name</dt>
                  <dd>
                    {order.customerName}
                    {order.memberId ? <span className="badge badge-default" style={{ marginLeft: '0.375rem' }}>Has an account</span> : <span className="badge badge-default" style={{ marginLeft: '0.375rem' }}>Guest</span>}
                  </dd>
                </div>
                {organisation && (
                  <div className="sox-detail-row">
                    <dt>Organisation</dt>
                    <dd>{organisation}</dd>
                  </div>
                )}
                {/* Always shown, unlike the organisation above: a blank one is
                    a box to fill in rather than a fact to hide, because this is
                    the number that gets the invoice paid and it usually turns up
                    after the order does. */}
                <div className="sox-detail-row">
                  <dt>{referenceLabel}</dt>
                  <dd>
                    {referenceDraft === null ? (
                      <span className="sod-value-row">
                        <span>{order.customerReference?.trim() || <span className="sox-muted">Not given</span>}</span>
                        <span className="sod-head-icons sox-noprint">
                          <IconAction
                            quiet
                            label={order.customerReference?.trim() ? `Edit the ${referenceLabel.toLowerCase()}` : `Add the ${referenceLabel.toLowerCase()}`}
                            icon={PenIcon}
                            onClick={() => setReferenceDraft(order.customerReference ?? '')}
                          />
                        </span>
                      </span>
                    ) : (
                      <div style={{ display: 'grid', gap: '0.375rem' }}>
                        <input
                          className="sox-input"
                          type="text"
                          maxLength={120}
                          autoFocus
                          aria-label={referenceLabel}
                          value={referenceDraft}
                          disabled={busy}
                          onChange={(e) => setReferenceDraft(e.target.value)}
                        />
                        <div style={{ display: 'flex', gap: '0.375rem' }}>
                          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={saveReference}>Save</button>
                          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setReferenceDraft(null)}>Cancel</button>
                        </div>
                        {/* Said out loud, because it is the one thing about this
                            box that surprises people: a document already raised
                            took its own copy of the number on the day. */}
                        <span className="sox-muted" style={{ fontSize: '0.75rem' }}>
                          Any invoice already issued keeps the reference it was issued with.
                        </span>
                      </div>
                    )}
                  </dd>
                </div>
                <CustomerEmailRow email={order.customerEmail} onCopy={() => copy(order.customerEmail, 'The email address')} />
                {order.customerPhone && (
                  <div className="sox-detail-row">
                    <dt>Phone</dt>
                    <dd><a href={`tel:${order.customerPhone.replace(/\s+/g, '')}`}>{order.customerPhone}</a></dd>
                  </div>
                )}
                {/* A replacement's last email is its own, and asks for nothing. */}
                {order.kind !== 'REPLACEMENT' && (
                  <div className="sox-detail-row">
                    {/* Kept for a screen reader: a dl row needs its term. */}
                    <dt className="sr-only">Review request</dt>
                    <dd>
                      <label className="sod-summary-check" style={{ marginTop: 0 }}>
                        <span className="sod-check-slot"><input type="checkbox" checked={order.askForReview !== false} disabled={busy} onChange={(e) => setAskForReview(e.target.checked)} /></span>
                        Ask for a review on completion
                      </label>
                    </dd>
                  </div>
                )}
                {/* The tick or cross leads, in the same slot the checkbox above
                    uses, so the words line up with "Ask for a review"; words
                    only for the customer who was never asked. */}
                <div className="sox-detail-row">
                  <dt className="sod-consent">
                    <span className="sod-check-slot">
                      {order.marketingConsent === true && (
                        <span className="sod-consent-yes">{TickIcon}<span className="sr-only">Happy to receive them: </span></span>
                      )}
                      {order.marketingConsent === false && (
                        <span className="sod-consent-no">{CrossIcon}<span className="sr-only">Asked not to receive them: </span></span>
                      )}
                    </span>
                    Marketing emails
                  </dt>
                  {(order.marketingConsent === null || order.marketingConsent === undefined) && (
                    <dd><span className="sox-muted">Not asked</span></dd>
                  )}
                </div>
              </dl>
            </div>
          </section>
        </aside>
      </div>

      {dispatchOpen && dispatch && (
        <DispatchModal
          orderId={orderId}
          lines={dispatch.summary.lines}
          couriers={dispatch.couriers ?? []}
          onClose={() => setDispatchOpen(false)}
          onDone={() => { setDispatchOpen(false); refresh() }}
        />
      )}
      {editingParcel && (
        <EditParcelModal
          orderId={orderId}
          parcel={editingParcel}
          couriers={dispatch?.couriers ?? []}
          onClose={() => setEditingParcelId(null)}
          onDone={() => { setEditingParcelId(null); refresh() }}
        />
      )}
      {delayParcel && (
        <DeliveryDelayModal
          orderId={orderId}
          parcel={delayParcel}
          onClose={() => setDelayParcelId(null)}
          onDone={() => { setDelayParcelId(null); refresh() }}
        />
      )}
      {refundOpen && (
        <RefundModal
          orderId={orderId}
          items={data.items}
          paymentMethod={order.paymentMethod}
          refundNotice={data.refundNotice}
          taxMode={order.taxMode === 'INCLUSIVE' ? 'INCLUSIVE' : 'EXCLUSIVE'}
          subtotal={order.subtotal}
          discountAmount={order.discountAmount}
          refundableDelivery={data.refundableDelivery ?? 0}
          onClose={() => setRefundOpen(false)}
          onDone={() => { setRefundOpen(false); refresh() }}
        />
      )}
      {emailOpen && (
        <EmailCustomerModal
          orderId={orderId}
          orderNumber={order.orderNumber}
          customerEmail={order.customerEmail}
          customerName={order.customerName}
          onClose={() => setEmailOpen(false)}
          onDone={() => { setEmailOpen(false); refresh() }}
        />
      )}

      {replacementOpen && (
        <ReplacementModal
          orderId={orderId}
          orderNumber={order.orderNumber}
          items={data.items.map((item) => ({ id: item.id, productName: item.productName, quantity: item.quantity }))}
          onClose={() => setReplacementOpen(false)}
          onDone={(number) => {
            setReplacementOpen(false)
            refresh()
            void alert(`Replacement ${number} raised. It is waiting in your orders to be dispatched.`)
          }}
        />
      )}

      {raiseOpen && (
        <RaiseRequestModal
          orderId={orderId}
          orderNumber={order.orderNumber}
          lines={dispatch ? dispatch.summary.lines : null}
          onClose={() => setRaiseOpen(false)}
          onDone={(message) => {
            setRaiseOpen(false)
            refresh()
            void alert(message)
          }}
        />
      )}

      {alertNode}
      {confirmNode}
      {promptNode}
    </div>
  )
}

/**
 * Every report and request the customer has raised on this order: what it is,
 * where it stands, which lines it is about, what they said, the photographs they
 * sent (full size behind a click - a thumbnail of a scuff settles nothing) and
 * what the shop said back. Read-only: deciding one means a refund or a part, and
 * those steps live on the requests screen this links to.
 */
function CustomerReports({ requests, itemNames, replacementNumbers, adminPath, currencySymbol }: {
  requests: OrderRequest[]
  itemNames: Map<string, string>
  replacementNumbers: Map<string, string>
  adminPath: string
  currencySymbol: string
}) {
  return (
    <section className="sox-card" id="customer-reports">
      <div className="sox-card-head">
        <h2>Reported by the customer</h2>
        <a className="btn btn-ghost btn-sm sox-noprint" href={`/${adminPath}/m/shop/requests`}>Open the requests screen</a>
      </div>
      <div className="sox-card-body">
        <ul className="sox-list">
          {requests.map((request) => {
            const state = REQUEST_STATUS_DISPLAY[request.status]
            return (
              <li key={request.id}>
                <div className="sox-list-main">
                  <p className="sox-list-title">
                    {REQUEST_TYPE_LABEL[request.type]}
                    {' '}
                    <span className={badgeClass(state.tone)}>{state.label}</span>
                  </p>
                  <p className="sox-list-sub">
                    {reasonLabel(request.type, request.reason)} · {request.raisedBy ? 'raised by staff' : 'reported'} {formatDateTime(request.createdAt)}
                    {request.decidedAt && request.status !== 'PENDING' ? ` · settled ${formatDate(request.decidedAt)}` : ''}
                  </p>
                  {request.items.length > 0 ? (
                    <p className="sox-list-sub">
                      {request.items.map((item) => `${item.quantity} × ${itemNames.get(item.orderItemId) ?? 'an item no longer on this order'}${missingSuffix(item)}`).join(', ')}
                    </p>
                  ) : request.type === 'CANCEL' ? (
                    // A cancellation naming no lines is the whole order.
                    <p className="sox-list-sub">The whole order</p>
                  ) : null}
                  {request.customerNote && (
                    <p className="sox-report-note">&ldquo;{request.customerNote}&rdquo;</p>
                  )}
                  {request.photos.length > 0 && (
                    <div className="sox-report-photos">
                      {request.photos.map((photo, i) => (
                        <a key={photo.id} href={photo.url} target="_blank" rel="noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element -- a customer's upload of unknown size on the media provider's domain, not page furniture the image loader is set up for. */}
                          <img
                            src={photo.url}
                            alt={`Photo ${i + 1} sent with this ${REQUEST_TYPE_LABEL[request.type].toLowerCase()} report`}
                            loading="lazy"
                          />
                        </a>
                      ))}
                    </div>
                  )}
                  {request.returnCharge != null && (
                    <p className="sox-list-sub">{formatMoney(request.returnCharge, currencySymbol)} return charge kept back</p>
                  )}
                  {request.adminNote && request.status !== 'PENDING' && (
                    <p className="sox-list-sub">You replied: {request.adminNote}</p>
                  )}
                  {request.replacementOrderId && (
                    <p className="sox-list-sub">
                      Replacement sent as{' '}
                      <a href={`/${adminPath}/m/shop/orders/${request.replacementOrderId}`}>
                        {replacementNumbers.get(request.replacementOrderId) ?? 'a replacement order'}
                      </a>
                    </p>
                  )}
                </div>
                {request.status === 'PENDING' && (
                  <a className="btn btn-primary btn-sm sox-noprint" href={`/${adminPath}/m/shop/requests`}>Decide</a>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
