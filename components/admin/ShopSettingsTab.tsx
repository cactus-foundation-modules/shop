'use client'

import { Fragment, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { TabStrip } from '@/components/admin/TabStrip'
import { SettingsHeaderActions, SettingsHeaderStatus } from '@/components/admin/SettingsHeaderActions'
import type { ModuleSettingsTabProps } from '@/lib/modules/hosted-settings'
import type { ShpConfig } from '@/modules/shop/lib/config'
import type { ShpAdminPaymentMethod } from '@/modules/shop/lib/payments/admin-methods'
import { PaymentsSettings, PAYMENT_METHODS_TAB, isHostedPaymentPanelTab } from '@/modules/shop/components/admin/PaymentsSettings'
import { PRICE_TYPES, PRICE_TYPE_META } from '@/modules/shop/lib/pricing'
import { setTabParams, readTabParam } from '@/modules/shop/lib/admin/tab-url'
import { DEFAULT_EXCLUDED_POSTCODE_MESSAGE } from '@/modules/shop/lib/excluded-postcode'
import { FaqListEditor } from '@/modules/shop/components/admin/FaqListEditor'
import { InfoTip } from '@/components/admin/InfoTip'

type SubTab = 'general' | 'checkout' | 'payments' | 'invoices' | 'notifications'

const SUB_TABS: { key: SubTab; label: string }[] = [
  { key: 'general', label: 'General' },
  { key: 'checkout', label: 'Checkout' },
  { key: 'payments', label: 'Payments' },
  { key: 'invoices', label: 'Invoices' },
  { key: 'notifications', label: 'Notifications' },
]

// Two slots this tab publishes for other modules' settings panels (`host` on
// their manifest settingsTabs entry - see lib/modules/hosted-settings.ts):
//
// - 'shop.payments' puts a panel on the Payments sub-tab. Taken as separate
//   labelled panels rather than one merged node, because each payment method
//   now gets a chip of its own there and a tab strip needs the labels up front.
// - 'shop.settings-sub-tabs' gives a panel a sub-tab of its own, labelled from
//   its manifest entry. For an add-on whose settings are nobody else's business
//   and would only be noise inside one of shop's own sub-tabs.
//
// Both are empty on a shop with no add-ons installed, and an empty slot renders
// nothing: no extra tab, no gap, no diff for a shop-only site owner.
// - 'shop.settings-notifications' puts a panel at the foot of the Notifications
//   sub-tab, where the rest of "who gets told, and when" already lives. Taken as
//   one merged node: it sits under a heading of its own, and shop has nothing to
//   say about it.
const HOSTED_SUB_TAB_SLOT = 'shop.settings-sub-tabs'
const HOSTED_PAYMENTS_SLOT = 'shop.payments'
const HOSTED_NOTIFICATIONS_SLOT = 'shop.settings-notifications'


// A stable id for a newly added checkout tickbox. It has to outlive the wording
// it was created with, because it is what an order's recorded agreement points
// back at - so it is never derived from the statement or the row's position.
// The fallback covers a browser that withholds randomUUID outside a secure
// context; a settings screen only ever mints a handful of these.
function newAgreementId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `agr_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}

// Settings panels other modules contribute to this tab's slots, resolved and
// rendered by the core config page and handed down (see HOSTED_SUB_TAB_SLOT
// above, and lib/modules/hosted-settings.ts for the two shapes). Both slots take
// the labelled shape: each contributed panel gets a tab, or a chip on Payments,
// and a tab strip needs the labels up front.
export function ShopSettingsTab({ hostedSettingsPanels, hostedSettingsSlots }: ModuleSettingsTabProps = {}) {
  const router = useRouter()
  const [config, setConfig] = useState<ShpConfig | null>(null)
  // Every payment method registered on this site, shop's own and any a module
  // contributed, for the Payments tab to list and arrange. Null until it lands.
  const [paymentMethods, setPaymentMethods] = useState<ShpAdminPaymentMethod[] | null>(null)
  // Whether the site takes member registrations at all. The post-purchase
  // account prompt needs it, and null (an older cached bundle, or a response
  // that never arrived) means say nothing rather than warn about a state we
  // have not actually been told about.
  const [members, setMembers] = useState<{ enabled: boolean; inviteOnly: boolean } | null>(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [saveError, setSaveError] = useState('')
  const [forbidden, setForbidden] = useState(false)
  // Not SubTab: a contributed sub-tab's key is its manifest id, which shop cannot
  // know the set of.
  const [subTab, setSubTab] = useState<string>('general')


  // Which payment method's own settings the Payments sub-tab is showing.
  // Lifted, because shop's Save button has to stand down while a panel that
  // saves itself is on screen.
  const [paymentTab, setPaymentTab] = useState<string>(PAYMENT_METHODS_TAB)

  useEffect(() => {
    // no-store: the browser must never serve a cached copy of this response, or
    // a reload right after saving shows the pre-save values and reads as "it
    // didn't save".
    fetch('/api/m/shop/admin/settings', { cache: 'no-store' }).then(async (res) => {
      if (res.status === 403) { setForbidden(true); return }
      const data = await res.json()
      setConfig(data.config)
      setPaymentMethods(data.paymentMethods ?? [])
      setMembers(data.members ?? null)
    })
  }, [])

  // Which sub-tab is open - and, on Payments, which method's own panel - rides in
  // the URL, so a refresh comes back to it instead of dropping the admin on
  // General. Read once on mount rather than during render: the core settings page
  // renders this on the server too, and reading the location mid-render would
  // have the two disagree.
  useEffect(() => {
    const wanted = readTabParam('sub')
    const known = [
      ...SUB_TABS.map((t) => t.key as string),
      ...(hostedSettingsPanels?.[HOSTED_SUB_TAB_SLOT] ?? []).map((p) => p.id),
    ]
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot read of the URL's tab on mount
    if (wanted && known.includes(wanted)) setSubTab(wanted)
    const pane = readTabParam('pane')
    if (pane) setPaymentTab(pane)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount only; the contributed panels are fixed for the render
  }, [])

  // Clicking a tab writes it back, so the read above has something to find.
  // General is the default, so it carries no param. The payments panel travels
  // with the tab strip rather than being cleared: leaving Payments and coming
  // back has always returned you to the panel you were in.
  function selectSubTab(next: string) {
    setSubTab(next)
    setTabParams({ sub: next === 'general' ? null : next })
  }

  function selectPaymentTab(next: string) {
    setPaymentTab(next)
    setTabParams({ pane: next === PAYMENT_METHODS_TAB ? null : next })
  }


  async function save() {
    if (!config) return
    setSaving(true)
    setMessage('')
    setSaveError('')
    try {
      const res = await fetch('/api/m/shop/admin/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config) })
      if (res.ok) {
        setConfig((await res.json()).config)
        setMessage('Settings saved.')
        // The sidebar is rendered by the server layout, and switching suppliers
        // on or off adds/removes its link - so ask for a fresh render rather
        // than leaving a stale menu until the next full navigation.
        router.refresh()
      } else {
        // Never fail silently - a swallowed non-2xx is exactly what makes a save
        // look like it did nothing.
        const data = await res.json().catch(() => null)
        setSaveError(data?.error ?? `Couldn't save (error ${res.status}). Please try again.`)
      }
    } catch {
      setSaveError("Couldn't reach the server. Check your connection and try again.")
    } finally {
      setSaving(false)
    }
  }

  if (forbidden) return <div>Only shop managers can view or change shop settings.</div>
  if (!config) return null

  function set<K extends keyof ShpConfig>(key: K, value: ShpConfig[K]) {
    setConfig((c) => (c ? { ...c, [key]: value } : c))
  }

  function setCheckoutStep(id: string, patch: Partial<ShpConfig['checkoutSteps'][number]>) {
    set('checkoutSteps', config!.checkoutSteps.map((step) => (step.id === id ? { ...step, ...patch } : step)))
  }


  // Contributed sub-tabs go after shop's own, in module-load order, so a newly
  // installed add-on never reorders the tabs a site owner already knows.
  const hostedSubTabs = hostedSettingsPanels?.[HOSTED_SUB_TAB_SLOT] ?? []
  const activeHostedSubTab = hostedSubTabs.find((p) => p.id === subTab)
  const hostedPaymentPanels = hostedSettingsPanels?.[HOSTED_PAYMENTS_SLOT] ?? []
  // A payment module's own panel is on the Payments tab now, so the same rule
  // that stands the Save button down for a contributed sub-tab applies there.
  // A panel whose module has since been uninstalled shows the methods list
  // instead (PaymentsSettings falls back), so the Save button has to come back
  // with it rather than stay hidden behind a chip that is no longer there.
  const showingHostedPaymentPanel = subTab === 'payments' && isHostedPaymentPanelTab(paymentTab)
    && hostedPaymentPanels.some((p) => paymentTab === `panel:${p.id}`)

  return (
    <div>
      {/* A contributed sub-tab saves its own settings through its own module's
          API, and puts its own Save button in the same place. Shop's button
          would not save it, so showing both only invites the click that appears
          to do nothing. */}
      {!activeHostedSubTab && !showingHostedPaymentPanel && (
        <SettingsHeaderActions>
          <SettingsHeaderStatus message={message} error={saveError} />
          <button className="btn btn-primary" disabled={saving} onClick={save}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </SettingsHeaderActions>
      )}

      <TabStrip
        items={[
          ...SUB_TABS.map((t) => ({ key: t.key as string, label: t.label })),
          ...hostedSubTabs.map((p) => ({ key: p.id, label: p.label })),
        ].map((t) => ({ key: t.key, label: t.label, active: t.key === subTab, onClick: () => selectSubTab(t.key) }))}
      />

      {message && <div className="alert alert-success" style={{ marginBottom: '1rem' }}>{message}</div>}
      {saveError && <div className="alert alert-danger" style={{ marginBottom: '1rem' }}>{saveError}</div>}

      {subTab === 'general' && (
        <div className="settings-masonry">
          <div className="card">
          <h3 className="card-title">Store</h3>
          <div className="settings-fields">
            <div className="field"><label>Currency code</label><input value={config.currency} onChange={(e) => set('currency', e.target.value)} /></div>
            <div className="field"><label>Currency symbol</label><input value={config.currencySymbol} onChange={(e) => set('currencySymbol', e.target.value)} /></div>
          </div>
          <div className="settings-fields">
            <div className="field"><label>Store email</label><input type="email" value={config.storeEmail} onChange={(e) => set('storeEmail', e.target.value)} /></div>
            <div className="field">
              <label>Order number prefix</label>
              <input value={config.orderNumberPrefix} onChange={(e) => set('orderNumberPrefix', e.target.value)} />
              <span className="field-hint">Order numbers look like {config.orderNumberPrefix || 'ORD-'}1001.</span>
            </div>
          </div>
          <div className="settings-fields">
            <div className="field">
              <label>Weight unit</label>
              <select value={config.weightUnit} onChange={(e) => set('weightUnit', e.target.value as ShpConfig['weightUnit'])}>
                <option value="kg">Kilograms</option>
                <option value="lb">Pounds</option>
              </select>
            </div>
            <div className="field">
              <label>Dimension unit</label>
              <select value={config.dimensionUnit} onChange={(e) => set('dimensionUnit', e.target.value as ShpConfig['dimensionUnit'])}>
                <option value="cm">Centimetres</option>
                <option value="in">Inches</option>
              </select>
            </div>
          </div>
          </div>
          <div className="card">
          <h3 className="card-title">Shop status and listings</h3>
          <div className="field">
            <label>Status</label>
            <select value={config.shopStatus} onChange={(e) => set('shopStatus', e.target.value as ShpConfig['shopStatus'])}>
              <option value="OPEN">Open</option>
              <option value="BROWSE_ONLY">Browse only (no checkout)</option>
              <option value="CLOSED">Closed</option>
            </select>
          </div>
          <div className="field">
            <label>Closed message</label>
            <input value={config.shopClosedMessage} onChange={(e) => set('shopClosedMessage', e.target.value)} />
            <span className="field-hint">Shown to visitors while the shop is browse-only or closed.</span>
          </div>

          <div className="field">
            <label>Products shown on a category page</label>
            <select value={config.categoryProductDisplayMode} onChange={(e) => set('categoryProductDisplayMode', e.target.value as ShpConfig['categoryProductDisplayMode'])}>
              <option value="rollup">The category and all its sub-categories</option>
              <option value="exact">Only products filed directly on the category</option>
            </select>
            <span className="field-hint">The default for every category. Any individual category can override this on the Categories screen.</span>
          </div>
          <div className="field">
            <label>When something sells out <InfoTip>Taking it out of the listings clears it from category pages, collections, product grids, search and your sitemap, while anyone holding a link to it still lands on the product page and can ask to be told when it is back. Hiding it completely gives them a page-not-found instead. Either way it returns on its own the moment there is stock again. Only things you actually count are ever hidden: a product with stock tracking off, taking backorders or on pre-order stays put.</InfoTip></label>
            <select value={config.outOfStockVisibility} onChange={(e) => set('outOfStockVisibility', e.target.value as ShpConfig['outOfStockVisibility'])}>
              <option value="SHOW">Leave it where it is, marked out of stock</option>
              <option value="HIDE_FROM_LISTS">Take it out of the listings, keep its page</option>
              <option value="HIDE_EVERYWHERE">Hide it completely, page and all</option>
            </select>
          </div>
          <label className="settings-check">
            <input type="checkbox" checked={config.draftsInCategoriesForStaff} onChange={(e) => set('draftsInCategoriesForStaff', e.target.checked)} />
            Show draft products to staff on shop pages
            <InfoTip>Anyone signed in with shop access sees your draft products listed on category, supplier, tag and collection pages, badged &quot;Draft&quot;, so you can see a new range where it will live before it goes on sale. Shoppers never see them.</InfoTip>
          </label>
          {config.outOfStockVisibility !== 'SHOW' && (
            <>
              <label className="settings-check">
                <input type="checkbox" checked={config.outOfStockHiddenFromStaff} onChange={(e) => set('outOfStockHiddenFromStaff', e.target.checked)} />
                Hide them from me and my staff as well
                <InfoTip>Leave this off and anyone signed in with shop access still sees hidden products on the storefront, wearing their usual out-of-stock badge, so nothing quietly disappears without you noticing. Tick it to walk your own shop exactly as a shopper sees it.</InfoTip>
              </label>
            </>
          )}
          </div>
          <div className="card">
          <h3 className="card-title">Sold-out products</h3>
          <label className="settings-check">
            <input type="checkbox" checked={config.soldOutShowRestockDate} onChange={(e) => set('soldOutShowRestockDate', e.target.checked)} />
            Say when it is expected back
            <InfoTip>Where a product or variation has an &quot;Expected back in stock&quot; date set (its Stock section, a spreadsheet import, or a stock feed that carries due dates), the product page shows it where the quantity and Add to basket buttons usually sit. A date that has already passed is never shown.</InfoTip>
          </label>
          <label className="settings-check">
            <input type="checkbox" checked={config.soldOutSignupInBuyArea} onChange={(e) => set('soldOutSignupInBuyArea', e.target.checked)} />
            Offer an email alert in place of the buy buttons
            <InfoTip>Shoppers leave their email address and are sent one message when it is back. On a product with variations they are told about the exact combination they picked. Your catalogue list shows how many people are waiting beside each product, and clicking the figure lists them. While this is on, a separate &quot;Back in Stock Form&quot; piece on your product layout steps aside so nobody is offered the same box twice.</InfoTip>
          </label>
          {(config.soldOutShowRestockDate || config.soldOutSignupInBuyArea) && (
            <>
              <div className="field">
                <label>Heading</label>
                <input type="text" value={config.soldOutHeading} onChange={(e) => set('soldOutHeading', e.target.value)} placeholder="Out of stock" />
              </div>
              {config.soldOutShowRestockDate && (
                <div className="field">
                  <label>Expected date line</label>
                  <input type="text" value={config.soldOutRestockText} onChange={(e) => set('soldOutRestockText', e.target.value)} placeholder="Expected back in stock on {date}" />
                  <span className="field-hint">{'{date}'} becomes the day, written out: &quot;Tuesday the 15th of December&quot;.</span>
                </div>
              )}
              {config.soldOutSignupInBuyArea && (
                <>
                  <div className="field">
                    <label>Invitation above the email box</label>
                    <input type="text" value={config.soldOutSignupPrompt} onChange={(e) => set('soldOutSignupPrompt', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Email box placeholder</label>
                    <input type="text" value={config.soldOutSignupPlaceholder} onChange={(e) => set('soldOutSignupPlaceholder', e.target.value)} placeholder="Your email" />
                  </div>
                  <div className="field">
                    <label>Button</label>
                    <input type="text" value={config.soldOutSignupButton} onChange={(e) => set('soldOutSignupButton', e.target.value)} placeholder="Notify me" />
                  </div>
                  <div className="field">
                    <label>Thank-you line</label>
                    <input type="text" value={config.soldOutSignupThanks} onChange={(e) => set('soldOutSignupThanks', e.target.value)} />
                  </div>
                </>
              )}
            </>
          )}
          </div>
          <div className="card">
          <h3 className="card-title">Product FAQs</h3>
          <label className="settings-check">
            <input type="checkbox" checked={config.productFaqsEnabled} onChange={(e) => set('productFaqsEnabled', e.target.checked)} />
            Show frequently asked questions on your shop pages
            <InfoTip>
              They appear on every product, in a section of their own. A category can add its own (Categories screen) and a
              product can add or overrule any of them (its FAQs tab) - the nearest wins. Category, collection and tag
              pages show them too with the <strong>Shop: FAQs</strong> piece in their layout. On a product page they sit
              behind a search box, so thirty questions do not open as thirty headings; search engines still read them all.
            </InfoTip>
          </label>
          {config.productFaqsEnabled && (
            <label className="settings-check">
              <input type="checkbox" checked={config.productQuestionsEnabled} onChange={(e) => set('productQuestionsEnabled', e.target.checked)} />
              Let shoppers ask a question of their own
              <InfoTip>
                Puts a button under the questions on every product page. The shopper leaves an email address, the
                question lands under Catalogue &rarr; Questions, and answering it emails them back <em>and</em> adds the
                question and your answer to that product&apos;s own FAQs - so the next shopper never has to ask.
              </InfoTip>
            </label>
          )}
          {config.productFaqsEnabled && (
            <>
              <div className="field">
                <label>What the product page&apos;s search box says</label>
                <input
                  value={config.productFaqSearchPlaceholder}
                  onChange={(e) => set('productFaqSearchPlaceholder', e.target.value)}
                  placeholder="Search our answers, or ask your own question"
                />
              </div>
              {config.productQuestionsEnabled && (
                <>
                  <div className="field">
                    <label>What the ask-a-question button says</label>
                    <input value={config.productQuestionsButtonLabel} onChange={(e) => set('productQuestionsButtonLabel', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>The line above the form</label>
                    <input value={config.productQuestionsIntro} onChange={(e) => set('productQuestionsIntro', e.target.value)} />
                    <span className="field-hint">This is the place to say how long an answer usually takes.</span>
                  </div>
                  <div className="field">
                    <label>What they are told once it is sent</label>
                    <input value={config.productQuestionsThanks} onChange={(e) => set('productQuestionsThanks', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Email a question to</label>
                    <input type="email" value={config.productQuestionsNotifyEmail} onChange={(e) => set('productQuestionsNotifyEmail', e.target.value)} placeholder="sales@example.com" />
                    <span className="field-hint">Left empty, nothing is sent and the questions wait on the Questions screen.</span>
                  </div>
                </>
              )}
              <FaqListEditor
                items={config.productFaqs}
                onChange={(items) => set('productFaqs', items)}
                emptyNote="No shop-wide questions yet. Nothing appears on a product page until a question here, on its category, or on the product itself has both a question and an answer."
              />
            </>
          )}
          </div>
          <div className="card">
          <h3 className="card-title">Prices <InfoTip>Every product has a price, and that one is not optional. Switch on any of the others you keep track of and they appear on the Pricing tab of each product. Switching one off hides the box but keeps whatever you had typed in it; while a sale price is off, shoppers pay the normal price.</InfoTip></h3>
          {PRICE_TYPES.map((type) => (
            <div key={type}>
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={config.enabledPriceTypes.includes(type)}
                  onChange={(e) => set(
                    'enabledPriceTypes',
                    (e.target.checked
                      ? [...config.enabledPriceTypes, type]
                      : config.enabledPriceTypes.filter((t) => t !== type)) as ShpConfig['enabledPriceTypes'],
                  )}
                />
                {PRICE_TYPE_META[type].label}
              </label>
              <p className="field-hint" style={{ marginBottom: '0.5rem' }}>{PRICE_TYPE_META[type].blurb}</p>
            </div>
          ))}
          {config.enabledPriceTypes.includes('retail') && (
            <>
              <label className="settings-check">
                <input type="checkbox" checked={config.showRetailPrice} onChange={(e) => set('showRetailPrice', e.target.checked)} />
                Show the retail price to shoppers
                <InfoTip>Prints it as &quot;RRP&quot; beside the price, on product pages and cards, whenever it is higher than what you are charging. Leave this off to keep the RRP as your own reference.</InfoTip>
              </label>
              {config.showRetailPrice && (
                <>
                  <label className="settings-check">
                    <input
                      type="checkbox"
                      checked={config.retailPriceInStructuredData}
                      onChange={(e) => set('retailPriceInStructuredData', e.target.checked)}
                    />
                    Send the retail price to search engines too
                    <InfoTip>Adds the RRP to the hidden product details Google and the rest read off your pages, in the slot they print as a crossed-out price. Worth knowing before you tick it: that slot means &quot;what this used to cost here&quot;, so only switch it on if you are content for your RRP to be read that way. Products actually on offer send their own previous price instead.</InfoTip>
                  </label>
                </>
              )}
            </>
          )}
          </div>
          <div className="card">
          <h3 className="card-title">Suppliers and order-size deduction</h3>
          <label className="settings-check">
            <input type="checkbox" checked={config.supplierFieldEnabled} onChange={(e) => set('supplierFieldEnabled', e.target.checked)} />
            Enable suppliers support
            <InfoTip>Adds a Suppliers screen to the menu for keeping their account numbers, discounts and contact details, and a box on each product for picking who you got the thing from. Switching it off later hides both but keeps everything you had recorded.</InfoTip>
          </label>
          <label className="settings-check">
            <input type="checkbox" checked={config.orderSizeDeductionEnabled} onChange={(e) => set('orderSizeDeductionEnabled', e.target.checked)} />
            Take an amount off once a basket is big enough
            <InfoTip>For when a supplier builds a per-item amount into what they charge you and stops charging it once you order enough at once. Set the amount on each product under Prices, and how big the basket has to be on the supplier under Suppliers. It comes off whatever the item is charged at, sale price or not, and nothing at all happens until you have set both.</InfoTip>
          </label>
          {config.orderSizeDeductionEnabled && (
            <label className="settings-check">
              <input type="checkbox" checked={config.orderSizeDeductionShowInBasket} onChange={(e) => set('orderSizeDeductionShowInBasket', e.target.checked)} />
              Say so in the basket
              <InfoTip>A line telling shoppers how much more they need to add, or how much has already come off. Off shows the lower prices with no explanation.</InfoTip>
            </label>
          )}
          {config.supplierFieldEnabled && (
            <>
              <div className="field">
                <label>Call it</label>
                <select value={config.supplierLabelPreset} onChange={(e) => set('supplierLabelPreset', e.target.value as ShpConfig['supplierLabelPreset'])}>
                  <option value="Supplier">Supplier</option>
                  <option value="Manufacturer">Manufacturer</option>
                  <option value="Retailer">Retailer</option>
                  <option value="Importer">Importer</option>
                  <option value="custom">Something else</option>
                </select>
                <span className="field-hint">The wording used wherever the field appears.</span>
              </div>
              {config.supplierLabelPreset === 'custom' && (
                <div className="field">
                  <label>Your wording</label>
                  <input value={config.supplierLabelCustom} onChange={(e) => set('supplierLabelCustom', e.target.value)} placeholder="Supplier" />
                  <span className="field-hint">Leave this empty and it falls back to &quot;Supplier&quot;.</span>
                </div>
              )}
              <label className="settings-check">
                <input type="checkbox" checked={config.supplierShowOnFrontend} onChange={(e) => set('supplierShowOnFrontend', e.target.checked)} />
                Show the supplier&apos;s name to shoppers
                <InfoTip>Off keeps it as your own reference, on prints it on the product page.</InfoTip>
              </label>
              <div className="field">
                <label>Add supplier field to</label>
                <select value={config.supplierFieldScope} onChange={(e) => set('supplierFieldScope', e.target.value as ShpConfig['supplierFieldScope'])}>
                  <option value="PRODUCTS">Products only</option>
                  <option value="PRODUCTS_AND_VARIATIONS">Products and variations</option>
                </select>
                <span className="field-hint">Pick the second one when different variations of the same product come from different places.</span>
              </div>
              <label className="settings-check">
                <input type="checkbox" checked={config.supplierPagesEnabled} onChange={(e) => set('supplierPagesEnabled', e.target.checked)} />
                Give suppliers a page of their own
                <InfoTip>Adds a page per supplier at /shop/suppliers, listing everything of theirs with your filters on it and room for a write-up above. Each supplier still has to be switched on individually on the Suppliers screen, so turning this on publishes nothing by itself.</InfoTip>
              </label>
            </>
          )}
          </div>
          <div className="card">
          <h3 className="card-title">SEO</h3>
          <div className="field"><label>Shop title</label><input value={config.shopTitle} onChange={(e) => set('shopTitle', e.target.value)} /></div>
          <div className="field">
            <label>Product page address <InfoTip>Only the product page itself moves; categories, collections and the cart stay under /shop. The old address keeps working either way, and tells search engines where the page now lives, so switching breaks nothing already shared or indexed. A page with the same address wins the spot - keep product names distinctive.</InfoTip></label>
            <select value={config.productUrlStyle} onChange={(e) => set('productUrlStyle', e.target.value as ShpConfig['productUrlStyle'])}>
              <option value="SHOP">/shop/products/product-name (standard)</option>
              <option value="ROOT">/product-name (site root)</option>
            </select>
          </div>
          <div className="field"><label>Meta description</label><textarea rows={3} value={config.shopMetaDescription} onChange={(e) => set('shopMetaDescription', e.target.value)} /></div>
          </div>
        </div>
      )}

      {subTab === 'checkout' && (
        <div className="settings-masonry">
          <div className="card">
          <h3 className="card-title">Checkout rules</h3>
          <div className="field">
            <label>Tax mode</label>
            <select value={config.taxMode} onChange={(e) => set('taxMode', e.target.value as ShpConfig['taxMode'])}>
              <option value="INCLUSIVE">Inclusive (prices already include tax)</option>
              <option value="EXCLUSIVE">Exclusive (tax added at checkout)</option>
            </select>
          </div>
          <div className="field">
            <label>Baskets mixing pre-orders and stock</label>
            <select value={config.preOrderMixedCartBehaviour} onChange={(e) => set('preOrderMixedCartBehaviour', e.target.value as ShpConfig['preOrderMixedCartBehaviour'])}>
              <option value="HOLD_ALL">Hold the entire order until every item is in stock</option>
              <option value="PROMPT_SPLIT">Offer to split shipping between in-stock and pre-order items</option>
            </select>
          </div>
          <label className="settings-check">
            <input type="checkbox" checked={config.guestCheckoutEnabled} onChange={(e) => set('guestCheckoutEnabled', e.target.checked)} />
            Allow guest checkout
          </label>
          <label className="settings-check">
            <input type="checkbox" checked={config.postPurchaseAccountPrompt} onChange={(e) => set('postPurchaseAccountPrompt', e.target.checked)} />
            Prompt guests to create an account after purchase
          </label>
          {/* Said here, where the switch is, rather than left for the owner to
              work out from a confirmation page that never mentions accounts. */}
          {config.postPurchaseAccountPrompt && members && !members.enabled && (
            <p className="field-hint">
              This is doing nothing at the moment: accounts are switched off for the whole site, so there is none for a
              shopper to create. Turn them on under Settings → Users → Registration.
            </p>
          )}
          {config.postPurchaseAccountPrompt && members?.enabled && members.inviteOnly && (
            <p className="field-hint">
              This is doing nothing at the moment: accounts are invite-only, so a shopper who accepted would only be
              turned away. Change that under Settings → Users → Registration.
            </p>
          )}
          <label className="settings-check">
            <input type="checkbox" checked={config.accountContactDetailsEnabled} onChange={(e) => set('accountContactDetailsEnabled', e.target.checked)} />
            Ask members for their name on their account page
            <InfoTip>Shows a &quot;Your details&quot; box on the member&apos;s account page, so their name (and organisation, if your user settings collect one) is filled in at the checkout for them. Switch off and the box goes; the checkout simply asks for a name on each order instead.</InfoTip>
          </label>
          <label className="settings-check">
            <input type="checkbox" checked={config.requirePhone} onChange={(e) => set('requirePhone', e.target.checked)} />
            Require a phone number at checkout
          </label>
          <label className="settings-check">
            <input type="checkbox" checked={config.smsUpdatesEnabled} onChange={(e) => set('smsUpdatesEnabled', e.target.checked)} />
            Offer text message updates on the confirmation page
            <InfoTip>Switch off and every customer gets order updates by email only - the choice itself disappears from the confirmation page, and nothing already sent a text carries on doing so. This only hides the choice; it has no bearing on whether the shop can send a text at all, which is set up separately under Twilio.</InfoTip>
          </label>
          <label className="settings-check">
            <input type="checkbox" checked={config.backInStockAccountPrompt} onChange={(e) => set('backInStockAccountPrompt', e.target.checked)} />
            Prompt for an account when signing up for a back-in-stock alert
          </label>
          </div>
          <div className="card">
          <h3 className="card-title">What checkout asks for</h3>
          <div className="settings-group">
          <label className="settings-check">
            <input type="checkbox" checked={config.organisationFieldEnabled} onChange={(e) => set('organisationFieldEnabled', e.target.checked)} />
            Ask for an organisation name
            <InfoTip>Adds a box directly under the customer&apos;s own name, because it says who they are rather than where the parcel goes. Worth switching on if you sell to businesses and they need it on the paperwork. Anyone who wants the company on the delivery label puts it in the first line of the address, which is where a courier reads it.</InfoTip>
          </label>
          {config.organisationFieldEnabled && (
            <>
              <label className="settings-check">
                <input type="checkbox" checked={config.organisationRequired} onChange={(e) => set('organisationRequired', e.target.checked)} />
                Orders can&apos;t be placed without one
              </label>
              <div className="field">
                <label>What to call it</label>
                <input type="text" value={config.organisationLabel} onChange={(e) => set('organisationLabel', e.target.value)} placeholder="Organisation name" />
                <p className="field-hint">Company name, practice name, school - whatever your customers would call themselves.</p>
              </div>
            </>
          )}
          </div>
          <div className="settings-group">
          <label className="settings-check">
            <input type="checkbox" checked={config.customerReferenceFieldEnabled} onChange={(e) => set('customerReferenceFieldEnabled', e.target.checked)} />
            Ask for their own order reference
            <InfoTip>A box for the customer&apos;s own number for the order - the purchase order number their finance team raised, or a job reference. It goes on the invoice and the proforma, and you can search your orders by it. Worth switching on if you sell to businesses: an invoice that arrives without their number on it tends to sit in somebody&apos;s tray rather than get paid.</InfoTip>
          </label>
          {config.customerReferenceFieldEnabled && (
            <>
              <label className="settings-check">
                <input type="checkbox" checked={config.customerReferenceRequired} onChange={(e) => set('customerReferenceRequired', e.target.checked)} />
                Orders can&apos;t be placed without one
              </label>
              <div className="field">
                <label>What to call it</label>
                <input type="text" value={config.customerReferenceLabel} onChange={(e) => set('customerReferenceLabel', e.target.value)} placeholder="Purchase order number" />
                <p className="field-hint">Whatever your customers call it. This is the wording on the checkout box and on the paperwork.</p>
              </div>
              <label className="settings-check">
                <input type="checkbox" checked={config.customerReferenceAfterOrder} onChange={(e) => set('customerReferenceAfterOrder', e.target.checked)} />
                Let customers add it later, from their own order page
                <InfoTip>For the buyer whose finance team raises the number a week after they ordered. It goes on their invoice the moment they add it - unless the invoice already went out with a number on it, in which case they are asked to ring you rather than quietly change paperwork you have already sent.</InfoTip>
              </label>
            </>
          )}
          </div>
          <div className="settings-group">
          <label className="settings-check">
            <input type="checkbox" checked={config.deliveryInstructionsEnabled} onChange={(e) => set('deliveryInstructionsEnabled', e.target.checked)} />
            Ask for delivery instructions
            <InfoTip>A box on the delivery step for whatever the driver needs to know - the gate code, the side entrance, the neighbour who takes parcels in, the lift that has been out for a fortnight. Always optional for the customer, and it shows up on the order beside their address. Worth switching on if your suppliers deliver direct: it is carried onto the purchase order, so it reaches the driver who actually turns up.</InfoTip>
          </label>
          {config.deliveryInstructionsEnabled && (
            <>
              <div className="field">
                <label>What to call it</label>
                <input type="text" value={config.deliveryInstructionsLabel} onChange={(e) => set('deliveryInstructionsLabel', e.target.value)} placeholder="Delivery instructions" />
                <p className="field-hint">The wording on the checkout box.</p>
              </div>
              <div className="field">
                <label>The line underneath <InfoTip>What you would actually like to be told. Say it in your own terms - &ldquo;access for a 7.5 tonne lorry, and any stairs&rdquo; asks a different question from &ldquo;where to leave it&rdquo;. Leave it blank for no line at all.</InfoTip></label>
                <input type="text" value={config.deliveryInstructionsHint} onChange={(e) => set('deliveryInstructionsHint', e.target.value)} placeholder="Anything the driver needs to know - a gate code, a side entrance, somewhere safe to leave it." />
              </div>
            </>
          )}
          </div>
          <div className="settings-group">
          <label className="settings-check">
            <input type="checkbox" checked={config.billingAddressEnabled} onChange={(e) => set('billingAddressEnabled', e.target.checked)} />
            Let customers give a different billing address
            <InfoTip>Adds a tickbox under the delivery address for customers whose invoice goes somewhere other than the parcel - a head office, an accounts department, a landlord. Leave it off if the two are always the same, which for most shops they are. Nothing is recorded unless a customer ticks the box, and what they fill in is what prints on their invoice and receipt.</InfoTip>
          </label>
          </div>
          <div className="settings-group">
          <label className="settings-check">
            <input type="checkbox" checked={config.customerBillingEditEnabled} onChange={(e) => set('customerBillingEditEnabled', e.target.checked)} />
            Let customers change who their invoice is made out to
            <InfoTip>The business buyer who orders on the company card and is then told by their accounts department that the invoice needs to be in the holding company&apos;s name, at the head office. Switched on, they can put it right from their own order page instead of ringing you. A change of address simply corrects the invoice; the delivery address is never touched.</InfoTip>
          </label>
          {config.customerBillingEditEnabled && (
            <>
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={config.customerBillingReissueEnabled}
                  disabled={!config.invoicesEnabled || !config.creditNotesEnabled}
                  onChange={(e) => set('customerBillingReissueEnabled', e.target.checked)}
                />
                Let them change the company name after the invoice has gone out
                <InfoTip>A different company is a different customer as far as the taxman is concerned, so this is not a case of rewriting the document. The invoice you sent is cancelled by a credit note and a fresh one goes out in the new name - the customer is told exactly that, and has to agree to it, before anything happens. Leave it off and they are asked to get in touch instead. {(!config.invoicesEnabled || !config.creditNotesEnabled) && ' Needs invoices and credit notes both switched on.'}</InfoTip>
              </label>
            </>
          )}
          </div>
          </div>
          <div className="card">
          <h3 className="card-title">Order history <InfoTip>What a customer can do on their own copy of an order they have already placed.</InfoTip></h3>
          <div className="settings-group">
          <label className="settings-check">
            <input
              type="checkbox"
              checked={config.guestOrderTrackingEnabled}
              onChange={(e) => set('guestOrderTrackingEnabled', e.target.checked)}
            />
            Let customers without an account see their own orders
            <InfoTip>Somebody who checked out as a guest can open their order by giving the postcode it is being delivered to - no account, no password. They get the same page a signed-in customer gets, so they can follow it, print their paperwork and put right the company name on their invoice without ringing you. Every order email carries a link to it, and the tracking form lives at{' '} <code>/shop/track-order</code>. Too many wrong postcodes on one order and it stops answering for an hour.</InfoTip>
          </label>
          {config.guestOrderTrackingEnabled && (
            <div className="field">
              <label>Short web address for the tracking page <InfoTip>The address you can print on a delivery note or read out on the telephone - yoursite.co.uk/ {config.orderTrackingRootSlug.trim() || 'track-order'}. Leave it empty and only the longer /shop/track-order address exists. A page of your own with the same address wins, so pick something nothing else is using.</InfoTip></label>
              <input
                type="text"
                value={config.orderTrackingRootSlug}
                onChange={(e) => set('orderTrackingRootSlug', e.target.value)}
                placeholder="track-order"
              />
            </div>
          )}
          </div>
          <label className="settings-check">
            <input type="checkbox" checked={config.buyAgainEnabled} onChange={(e) => set('buyAgainEnabled', e.target.checked)} />
            Let customers order the same thing again
            <InfoTip>Puts a &ldquo;Buy again&rdquo; button on every line, which drops it straight back in the basket. A line with options picked on it sends them to the product page with those same options already chosen, because guessing at last year&rsquo;s engraving is how somebody ends up with the wrong name on it.</InfoTip>
          </label>
          </div>
          <div className="card">
          <h3 className="card-title">Cancellations, returns and order limits <InfoTip>Requests arrive under Shop → Cancellations &amp; returns for you to approve or decline. Nothing is ever decided automatically, and no money moves until you say so.</InfoTip></h3>
          <label className="settings-check">
            <input type="checkbox" checked={config.cancelRequestsEnabled} onChange={(e) => set('cancelRequestsEnabled', e.target.checked)} />
            Let customers ask to cancel an order
            <InfoTip>Only offered while nothing has been dispatched. Once part of an order is on its way, it is a return - and never offered at all on an order holding something you have marked &ldquo;do not take it back&rdquo;, since that is work you committed to the moment the order landed.</InfoTip>
          </label>
          <label className="settings-check">
            <input type="checkbox" checked={config.damageReportsEnabled} onChange={(e) => set('damageReportsEnabled', e.target.checked)} />
            Let customers report damage, with photographs
            <InfoTip>Its own thing rather than a reason on the returns list, because it is your problem rather than a change of mind: no window, no collection, and it works on the made-to-order goods you would never take back. The photographs arrive on the report, which is usually the whole of the conversation.</InfoTip>
          </label>
          <div className="settings-group">
          <label className="settings-check">
            <input type="checkbox" checked={config.returnRequestsEnabled} onChange={(e) => set('returnRequestsEnabled', e.target.checked)} />
            Let customers ask to return something
          </label>
          {config.returnRequestsEnabled && (
            <div className="field">
              <label>Return window (days) <InfoTip>Counted from the day the last parcel went out, not the day they ordered - an order that waited on your shelf should not eat the customer&rsquo;s window. Zero takes returns off the website entirely.</InfoTip></label>
              <input
                type="number"
                min={0}
                max={3650}
                value={config.returnWindowDays}
                onChange={(e) => set('returnWindowDays', Math.max(0, Math.min(3650, Number(e.target.value) || 0)))}
              />
            </div>
          )}
          </div>
          <div className="settings-fields">
            <div className="field">
              <label>Minimum order value <InfoTip>Measured on the goods before any discount, not counting delivery - so a coupon can never be what stops somebody paying. A {config.currencySymbol}60 basket with {config.currencySymbol}20 off counts as {config.currencySymbol}60.</InfoTip></label>
              <input type="number" step="0.01" min={0} value={config.minimumOrderValue ?? ''} onChange={(e) => set('minimumOrderValue', e.target.value ? Number(e.target.value) : null)} placeholder="No minimum" />
            </div>
            <div className="field">
              <label>Maximum order value</label>
              <input type="number" step="0.01" min={0} value={config.maximumOrderValue ?? ''} onChange={(e) => set('maximumOrderValue', e.target.value ? Number(e.target.value) : null)} placeholder="No maximum" />
            </div>
          </div>

          <div className="field">
            <label>What to say about a postcode you do not deliver to <InfoTip>Shown at checkout when the delivery postcode is on a zone&rsquo;s excluded list and no other zone covers it. Set those lists up under Tax &amp; shipping. Leave this blank for the wording above.</InfoTip></label>
            <input
              value={config.excludedPostcodeMessage}
              onChange={(e) => set('excludedPostcodeMessage', e.target.value)}
              placeholder={DEFAULT_EXCLUDED_POSTCODE_MESSAGE}
            />
          </div>
          </div>
          <div className="card">
          <h3 className="card-title">Tickboxes at checkout <InfoTip>These appear just above the Place order button. A required one has to be ticked before the order will go through, and what was ticked is recorded on the order exactly as it was worded on the day.</InfoTip></h3>
          <label className="settings-check">
            <input type="checkbox" checked={config.termsAgreementEnabled} onChange={(e) => set('termsAgreementEnabled', e.target.checked)} />
            Ask buyers to agree to your terms and conditions
          </label>
          {config.termsAgreementEnabled && (
            <div style={{ border: '1px solid var(--color-border)', borderRadius: 8, padding: '0.875rem 1rem', marginBottom: 'var(--form-gap)' }}>
              <label className="settings-check">
                <input type="checkbox" checked={config.termsAgreementRequired} onChange={(e) => set('termsAgreementRequired', e.target.checked)} />
                Must be ticked to place an order
              </label>
              <div className="field">
                <label>Wording</label>
                <input type="text" value={config.termsAgreementStatement} onChange={(e) => set('termsAgreementStatement', e.target.value)} placeholder="I have read and agree to the [terms and conditions]" />
                <p className="field-hint">Put square brackets round the words you want turned into the link, like [terms and conditions].</p>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Link to</label>
                <input type="text" value={config.termsAgreementUrl} onChange={(e) => set('termsAgreementUrl', e.target.value)} placeholder="Leave blank to use your site's terms page" />
                <p className="field-hint">Left blank, it points at whichever page you&apos;ve set as your terms page, so moving that page never leaves a dead link here.</p>
              </div>
            </div>
          )}

          {config.checkoutAgreements.map((agreement, index) => (
            <div key={agreement.id} style={{ border: '1px solid var(--color-border)', borderRadius: 8, padding: '0.875rem 1rem', marginBottom: 'var(--form-gap)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', marginBottom: '0.75rem' }}>
                <strong style={{ fontSize: '0.875rem' }}>Tickbox {index + 1}</strong>
                <button
                  type="button"
                  onClick={() => set('checkoutAgreements', config.checkoutAgreements.filter((a) => a.id !== agreement.id))}
                  style={{ background: 'none', border: '1px solid var(--color-border)', borderRadius: 6, padding: '0.25rem 0.625rem', color: 'var(--color-danger)', cursor: 'pointer', fontSize: '0.8125rem' }}
                >
                  Remove
                </button>
              </div>
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={agreement.enabled}
                  onChange={(e) => set('checkoutAgreements', config.checkoutAgreements.map((a) => (a.id === agreement.id ? { ...a, enabled: e.target.checked } : a)))}
                />
                Show this one at checkout
              </label>
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={agreement.required}
                  onChange={(e) => set('checkoutAgreements', config.checkoutAgreements.map((a) => (a.id === agreement.id ? { ...a, required: e.target.checked } : a)))}
                />
                Must be ticked to place an order
              </label>
              <div className="field">
                <label>Wording</label>
                <input
                  type="text"
                  value={agreement.statement}
                  onChange={(e) => set('checkoutAgreements', config.checkoutAgreements.map((a) => (a.id === agreement.id ? { ...a, statement: e.target.value } : a)))}
                  placeholder="I'm happy to be contacted about my order"
                />
                <p className="field-hint">Square brackets make a link, like [privacy notice]. A tickbox with nothing written beside it is simply left out.</p>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Link to (optional)</label>
                <input
                  type="text"
                  value={agreement.linkUrl}
                  onChange={(e) => set('checkoutAgreements', config.checkoutAgreements.map((a) => (a.id === agreement.id ? { ...a, linkUrl: e.target.value } : a)))}
                  placeholder="/privacy"
                />
              </div>
            </div>
          ))}
          <button
            type="button"
            onClick={() => set('checkoutAgreements', [...config.checkoutAgreements, { id: newAgreementId(), statement: '', linkUrl: '', required: true, enabled: true }])}
            style={{ background: 'var(--color-bg-subtle)', border: '1px solid var(--color-border)', borderRadius: 8, padding: '0.5rem 0.875rem', cursor: 'pointer', marginBottom: 'var(--form-gap)' }}
          >
            Add a tickbox
          </button>
          </div>
          <div className="card">
          <h3 className="card-title">Checkout steps</h3>
          <p className="field-hint" style={{ marginBottom: '0.75rem' }}>Choose which steps appear at checkout, and which ones can&apos;t be skipped.</p>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr auto auto', border: '1px solid var(--color-border)', borderRadius: 8, overflow: 'hidden', marginBottom: 'var(--form-gap)' }}>
            {(() => {
              const headerCellStyle: React.CSSProperties = { padding: '0.5rem 0.75rem', fontSize: '0.75rem', fontWeight: 500, color: 'var(--color-text-secondary)', background: 'var(--color-bg-subtle)', borderBottom: '1px solid var(--color-border)' }
              return (
                <>
                  <div style={headerCellStyle}>Step</div>
                  <div style={{ ...headerCellStyle, textAlign: 'center' }}>Enabled</div>
                  <div style={{ ...headerCellStyle, textAlign: 'center' }}>Required</div>
                </>
              )
            })()}
            {config.checkoutSteps.map((step) => {
              const cellStyle: React.CSSProperties = { padding: '0.75rem', background: 'var(--color-surface)' }
              return (
                <Fragment key={step.id}>
                  <div className="field" style={{ margin: 0, ...cellStyle }}>
                    <input value={step.label} onChange={(e) => setCheckoutStep(step.id, { label: e.target.value })} style={{ width: '100%' }} />
                  </div>
                  <div style={{ ...cellStyle, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <input type="checkbox" checked={step.enabled} onChange={(e) => setCheckoutStep(step.id, { enabled: e.target.checked })} style={{ width: '1.25rem', height: '1.25rem' }} />
                  </div>
                  <div style={{ ...cellStyle, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <input type="checkbox" checked={step.required} onChange={(e) => setCheckoutStep(step.id, { required: e.target.checked })} style={{ width: '1.25rem', height: '1.25rem' }} />
                  </div>
                </Fragment>
              )
            })}
          </div>
          </div>
        </div>
      )}

      {subTab === 'payments' && (
        <PaymentsSettings
          config={config}
          set={set}
          methods={paymentMethods}
          hostedPanels={hostedPaymentPanels}
          activeTab={paymentTab}
          onTabChange={selectPaymentTab}
        />
      )}

      {subTab === 'invoices' && (
        <div className="settings-masonry">
          <div className="card">
          <h3 className="card-title">
            Invoices
            <InfoTip>
              An invoice is not a receipt: it carries your trading details, your VAT registration and a number that has to
              stay unique and in sequence, so it is off until you say otherwise. Its design is under Appearance &gt;
              Layouts, as the &ldquo;Invoice document&rdquo; layout.
            </InfoTip>
          </h3>

          <label className="settings-check">
            <input type="checkbox" checked={config.invoicesEnabled} onChange={(e) => set('invoicesEnabled', e.target.checked)} />
            Raise invoices for orders
          </label>
          {/* Its own switch, and deliberately not nested under the one above: a
              shop can perfectly well want to send proformas to its bank-transfer
              customers without invoicing anything. The two share your trading
              details below, which is why turning either on brings that section
              out. */}
          <label className="settings-check">
            <input type="checkbox" checked={config.proformaEnabled} onChange={(e) => set('proformaEnabled', e.target.checked)} />
            Send a proforma invoice on orders nobody has paid yet
          </label>

          {config.invoicesEnabled && (
            <>
              <div className="settings-fields">
                <div className="field">
                  <label>Raise one when an order is</label>
                  <select value={config.invoiceIssueOn} onChange={(e) => set('invoiceIssueOn', e.target.value as ShpConfig['invoiceIssueOn'])}>
                    <option value="COMPLETED">Completed</option>
                    <option value="DISPATCHED">Dispatched</option>
                    <option value="PAID">Paid for</option>
                    <option value="MANUAL">Never - I will raise them myself</option>
                  </select>
                  <span className="field-hint">There is a button on every order either way. A change here applies to orders placed from then on - orders already placed keep the moment their customers were told about.</span>
                </div>
                <div className="field">
                  <label>Invoice number prefix</label>
                  <input value={config.invoiceNumberPrefix} onChange={(e) => set('invoiceNumberPrefix', e.target.value)} />
                  <span className="field-hint">
                    Invoice numbers look like {config.invoiceNumberPrefix || 'INV-'}000123. The running number cannot be
                    edited - that is rather the point of it.
                  </span>
                </div>
              </div>
            </>
          )}
          </div>

          {/* Shared by both documents, so it comes out when either is switched
              on. A proforma carries the same trading details and the same VAT
              number as an invoice - it is the same business on the same paper,
              saying "please pay" rather than "you have paid". */}
          {(config.invoicesEnabled || config.proformaEnabled) && (
            <div className="card">
              <h3 className="card-title">Your details, as they appear on your paperwork</h3>
              {!config.invoiceVatNumber.trim() && (
                <p style={{ margin: '0 0 var(--space-3)', color: 'var(--color-text-secondary)', fontSize: 'var(--text-sm)' }}>
                  No VAT registration number yet. Without one the document is a bill rather than a VAT invoice, and a
                  customer reclaiming the tax will be back in touch.
                </p>
              )}
              <div className="settings-fields">
                <div className="field">
                  <label>Business name</label>
                  <input value={config.invoiceBusinessName} onChange={(e) => set('invoiceBusinessName', e.target.value)} placeholder={config.shopTitle || 'Your registered business name'} />
                </div>
                <div className="field">
                  <label>VAT registration number</label>
                  <input value={config.invoiceVatNumber} onChange={(e) => set('invoiceVatNumber', e.target.value)} placeholder="GB 123 4567 89" />
                </div>
              </div>
              <div className="field">
                <label>Trading address</label>
                <textarea rows={4} value={config.invoiceAddress} onChange={(e) => set('invoiceAddress', e.target.value)} placeholder={'12 Example Street\nLeeds\nLS1 1AA'} />
                <span className="field-hint">One line each. Printed under your name at the top of the invoice.</span>
              </div>
              <div className="settings-fields">
                <div className="field">
                  <label>Company number</label>
                  <input value={config.invoiceCompanyNumber} onChange={(e) => set('invoiceCompanyNumber', e.target.value)} placeholder="01234567" />
                </div>
                <div className="field">
                  <label>Accounts email</label>
                  <input type="email" value={config.invoiceContactEmail} onChange={(e) => set('invoiceContactEmail', e.target.value)} placeholder={config.storeEmail || 'accounts@example.com'} />
                </div>
              </div>
              <div className="settings-fields">
                <div className="field">
                  <label>Phone</label>
                  <input value={config.invoiceContactPhone} onChange={(e) => set('invoiceContactPhone', e.target.value)} />
                </div>
                <div className="field">
                  <label>Payment terms</label>
                  <input
                    type="number" min={0} max={365}
                    value={config.invoicePaymentTermsDays}
                    onChange={(e) => set('invoicePaymentTermsDays', Math.max(0, Math.min(365, Number(e.target.value) || 0)))}
                  />
                  <span className="field-hint">Days from the invoice date until payment is due. 0 prints no due date, which is right for a shop paid at checkout.</span>
                </div>
              </div>
              {/* One switch for every document the shop prints - invoice,
                  credit note and proforma alike. An owner whose host cannot run
                  the printer switches it off once and keeps the on-screen
                  copies. */}
              <label className="settings-check">
                <input type="checkbox" checked={config.invoicePdfEnabled} onChange={(e) => set('invoicePdfEnabled', e.target.checked)} />
                Offer PDF downloads
              </label>
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={config.invoiceAttachToEmail}
                  disabled={!config.invoicePdfEnabled}
                  onChange={(e) => set('invoiceAttachToEmail', e.target.checked)}
                />
                {config.invoiceIssueOn === 'PAID'
                  ? <>Attach the invoice to the order confirmation email (and to the &ldquo;your order is complete&rdquo; email). A failed delivery charge&rsquo;s own invoice goes with the &ldquo;charge paid&rdquo; email.</>
                  : <>Attach the invoice to the &ldquo;your order is complete&rdquo; email. A failed delivery charge&rsquo;s own invoice goes with the &ldquo;charge paid&rdquo; email.</>}
              </label>
            </div>
          )}

          {config.invoicesEnabled && (
            <>
              <div className="card">
              <h3 className="card-title">Invoice wording</h3>
              <p style={{ margin: '0 0 var(--space-3)', color: 'var(--color-text-secondary)', fontSize: 'var(--text-sm)' }}>
                Copied onto each invoice as it is raised, so editing these never rewrites paperwork already sent out.
              </p>
              <div className="settings-fields">
                <div className="field">
                  <label>Heading</label>
                  <input value={config.invoiceHeading} onChange={(e) => set('invoiceHeading', e.target.value)} placeholder="Invoice" />
                </div>
                <div className="field">
                  <label>What the tax row is called</label>
                  <input value={config.invoiceTaxLabel} onChange={(e) => set('invoiceTaxLabel', e.target.value)} placeholder="VAT" />
                </div>
              </div>
              <div className="field">
                <label>Opening line</label>
                <textarea rows={2} value={config.invoiceIntro} onChange={(e) => set('invoiceIntro', e.target.value)} />
              </div>
              <div className="field">
                <label>How to pay</label>
                <textarea rows={3} value={config.invoicePaymentDetails} onChange={(e) => set('invoicePaymentDetails', e.target.value)} placeholder="Bank transfer to Example Bank, sort code 00-00-00, account 12345678." />
              </div>
              <div className="field">
                <label>Terms</label>
                <textarea rows={3} value={config.invoiceTerms} onChange={(e) => set('invoiceTerms', e.target.value)} placeholder="Payment due within 30 days. Goods remain our property until paid for in full." />
              </div>
              <div className="field">
                <label>Footer line</label>
                <input value={config.invoiceFooter} onChange={(e) => set('invoiceFooter', e.target.value)} />
              </div>
              </div>

              <div className="card">
              <h3 className="card-title">Who can see it</h3>
              <label className="settings-check">
                <input type="checkbox" checked={config.invoiceShowToCustomer} onChange={(e) => set('invoiceShowToCustomer', e.target.checked)} />
                Show it to the customer on their own order page
              </label>
              <div className="field">
                <label>PDF filename prefix</label>
                <input value={config.invoicePdfFilenamePrefix} onChange={(e) => set('invoicePdfFilenamePrefix', e.target.value)} />
                <span className="field-hint">Saves as {config.invoicePdfFilenamePrefix || 'invoice'}-{config.invoiceNumberPrefix || 'INV-'}000123.pdf.</span>
              </div>
              </div>

              <div className="card">
              <h3 className="card-title">Credit notes <InfoTip>When you refund something, the invoice you already sent is out of date and the tax on the refunded part is no longer yours to hand over. A credit note is the document that says so. It uses the same design as your invoice, so there is nothing else to lay out.</InfoTip></h3>
              <label className="settings-check">
                <input type="checkbox" checked={config.creditNotesEnabled} onChange={(e) => set('creditNotesEnabled', e.target.checked)} />
                Raise a credit note whenever a refund goes through
              </label>
              {config.creditNotesEnabled && (
                <>
                  <div className="field">
                    <label>Number prefix</label>
                    <input value={config.creditNoteNumberPrefix} onChange={(e) => set('creditNoteNumberPrefix', e.target.value)} />
                    <span className="field-hint">
                      Credit notes are numbered separately from invoices, so {config.creditNoteNumberPrefix || 'CN-'}000001 onwards.
                    </span>
                  </div>
                  <div className="field">
                    <label>Heading</label>
                    <input value={config.creditNoteHeading} onChange={(e) => set('creditNoteHeading', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Wording under the total</label>
                    <textarea rows={2} value={config.creditNoteWording} onChange={(e) => set('creditNoteWording', e.target.value)} />
                  </div>
                  <label className="settings-check">
                    <input type="checkbox" checked={config.creditNoteEmailCustomer} onChange={(e) => set('creditNoteEmailCustomer', e.target.checked)} />
                    Email the customer a copy
                  </label>
                  <label className="settings-check">
                    <input
                      type="checkbox"
                      checked={config.creditNoteAttachToEmail}
                      disabled={!config.creditNoteEmailCustomer || !config.invoicePdfEnabled}
                      onChange={(e) => set('creditNoteAttachToEmail', e.target.checked)}
                    />
                    Attach it to that email as a PDF
                  </label>
                  <div className="field">
                    <label>PDF filename prefix</label>
                    <input value={config.creditNotePdfFilenamePrefix} onChange={(e) => set('creditNotePdfFilenamePrefix', e.target.value)} />
                    <span className="field-hint">
                      Saves as {config.creditNotePdfFilenamePrefix || 'credit-note'}-{config.creditNoteNumberPrefix || 'CN-'}000123.pdf.
                    </span>
                  </div>
                </>
              )}
              </div>
            </>
          )}

          {config.proformaEnabled && (
            <div className="card">
              <h3 className="card-title">Proforma invoices <InfoTip>Sent on any order nobody has been paid for yet - bank transfer, cash, and anything else settled by hand. It says what is owed, how to pay it and how long each item takes once the money lands, and it is numbered with the order number rather than an invoice number, because it is not an invoice. Plenty of buyers&rsquo; accounts departments will not release a payment without one. What it looks like is designed under Appearance &gt; Layouts, as the &ldquo;Proforma document&rdquo; layout.</InfoTip></h3>
              <div className="field">
                <label>Heading</label>
                <input value={config.proformaHeading} onChange={(e) => set('proformaHeading', e.target.value)} placeholder="Proforma invoice" />
              </div>
              <div className="field">
                <label>The line that says it is not a VAT invoice <InfoTip>Printed in the panel at the top. Worth keeping: a proforma that reads like an invoice is one somebody will try to reclaim the {config.invoiceTaxLabel || 'VAT'} on.</InfoTip></label>
                <textarea rows={2} value={config.proformaNotice} onChange={(e) => set('proformaNotice', e.target.value)} />
              </div>
              <div className="field">
                <label>Terms, while it is still unpaid</label>
                <textarea rows={3} value={config.proformaTerms} onChange={(e) => set('proformaTerms', e.target.value)} />
                <span className="field-hint">
                  Once the money arrives the document switches to your invoice terms above.
                </span>
              </div>
              <div className="settings-fields">
                <div className="field">
                  <label>Line under the total, unpaid</label>
                  <input value={config.proformaUnpaidWording} onChange={(e) => set('proformaUnpaidWording', e.target.value)} />
                </div>
                <div className="field">
                  <label>Line under the total, once paid</label>
                  <input value={config.proformaPaidWording} onChange={(e) => set('proformaPaidWording', e.target.value)} />
                </div>
              </div>
              <p style={{ margin: '0 0 var(--space-3)', color: 'var(--color-text-secondary)', fontSize: 'var(--text-sm)' }}>
                Where to send the money comes from whatever you have written for that payment method on the
                Payments tab, so the proforma, the thank-you page and the email all quote the same account details.
              </p>
              <label className="settings-check">
                <input type="checkbox" checked={config.proformaShowToCustomer} onChange={(e) => set('proformaShowToCustomer', e.target.checked)} />
                Give the customer a link on the thank-you page and their own order page
              </label>
              <label className="settings-check">
                <input type="checkbox" checked={config.proformaAttachToEmail} onChange={(e) => set('proformaAttachToEmail', e.target.checked)} />
                Attach it to the &ldquo;we have your order, here is how to pay&rdquo; email
              </label>
              <div className="field">
                <label>PDF filename prefix</label>
                <input value={config.proformaPdfFilenamePrefix} onChange={(e) => set('proformaPdfFilenamePrefix', e.target.value)} />
                <span className="field-hint">Saves as {config.proformaPdfFilenamePrefix || 'proforma'}-{config.orderNumberPrefix || 'ORD-'}000123.pdf.</span>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'notifications' && (
        <div className="settings-masonry">
          <div className="card">
          <h3 className="card-title">
            Alerts and supplier tracking
            <InfoTip>
              Who gets told, and when. What the emails say, and their design, lives with every other email under
              Settings &gt; Email &gt; Templates.
            </InfoTip>
          </h3>
          <div className="field">
            <label>Admin order alert email</label>
            <input type="email" value={config.adminOrderAlertEmail} onChange={(e) => set('adminOrderAlertEmail', e.target.value)} />
            <span className="field-hint">Sent every time a new order comes in.</span>
          </div>
          <div className="field">
            <label>Low stock alert email</label>
            <input type="email" value={config.lowStockAlertEmail} onChange={(e) => set('lowStockAlertEmail', e.target.value)} />
          </div>
          <label className="settings-check">
            <input type="checkbox" checked={config.lowStockAlertEnabled} onChange={(e) => set('lowStockAlertEnabled', e.target.checked)} />
            Send low stock alerts
          </label>
          <div className="field">
            <label>When your purchasing records a supplier&apos;s despatch <InfoTip>{config.despatchFromSupplierTracking === 'off' ? 'For an order a supplier delivers straight to your customer. Nothing their tracking emails say reaches the order here - you record the parcel yourself, as now.' : config.despatchFromSupplierTracking === 'record' ? 'The parcel and its tracking go on the order, and the order moves to dispatched, but the parcel is marked quiet: the customer is not emailed now, nor later by anything that follows from that parcel - no delivery window, no failed delivery, no completion email when it lands (the order still completes). They can see it on their order page. To tell them, open the parcel on the order and press Send dispatch note. Worth a fortnight of checking against what actually turned up before letting it talk to anybody. Switching to the next option later does not go back and email about parcels recorded quietly.' : 'The parcel and its tracking go on the order, and the customer gets the same emails as if you had recorded it yourself: the dispatch note, the tracking when it arrives late, and their delivery window.'} {' '}A parcel you already dispatched with no tracking has the tracking filled in; tracking already on an order is never overwritten, and nothing goes on a cancelled or refunded order. A tracking link is only kept when it goes to a courier the shop knows (DPD, Royal Mail, Evri, Multidrop, GFS and the like); otherwise just the number goes on.</InfoTip></label>
            <select
              value={config.despatchFromSupplierTracking}
              onChange={(e) => set('despatchFromSupplierTracking', e.target.value as ShpConfig['despatchFromSupplierTracking'])}
            >
              <option value="off">Leave the customer&apos;s order alone</option>
              <option value="record">Put it on the customer&apos;s order, but email nobody</option>
              <option value="record-and-tell">Put it on the customer&apos;s order and tell the customer</option>
            </select>
          </div>
          <div className="field">
            <label>When you mark an order completed, email the customer <InfoTip>{config.completedOrderEmail === 'delivered' ? 'Your "Order delivered" email goes, with the invoice and any product instructions, exactly as when the courier\'s tracking finishes the order off. Handy if you have switched "Order completed" off and rely on the delivered emails. An order already told it has been delivered is not told again. Replacement parts keep their own "Replacement delivered" email.' : 'Your "Order completed" email goes, as it always has. Orders the courier\'s tracking finishes off still get "Order delivered", and replacement parts get "Replacement delivered".'}</InfoTip></label>
            <select
              value={config.completedOrderEmail}
              onChange={(e) => set('completedOrderEmail', e.target.value as ShpConfig['completedOrderEmail'])}
            >
              <option value="completed">Order completed</option>
              <option value="delivered">Order delivered</option>
            </select>
          </div>
          </div>
          {/* Rendered by the core config page, so shop hands it the space and
              asks nothing else about it. Its own fetch, its own save, its own
              permission check - all its module's business, not shop's. */}
          {hostedSettingsSlots?.[HOSTED_NOTIFICATIONS_SLOT]}
        </div>
      )}

      {/* Rendered by the core config page, so shop hands it the space and asks
          nothing else about it. Whatever the panel needs - its own fetch, its own
          save, its own permission check - is its own module's business. */}
      {activeHostedSubTab && <div>{activeHostedSubTab.node}</div>}
    </div>
  )
}
