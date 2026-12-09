'use client'

import { useState } from 'react'
import { ProductPartsEditor, type PartsSummary } from '@/modules/shop/components/admin/ProductPartsEditor'
import { Control, Field, Grid, Reveal, Section, Select, Switch, TextArea } from '@/modules/shop/components/admin/product-editor/fields'
import type { PanelProps } from '@/modules/shop/components/admin/product-editor/model'

export function StockPanel({ state, setField, errors, weightBasedShippingEnabled, productId }: PanelProps & { productId: string }) {
  const f = state.form
  // Set by the parts editor once it has read this product's parts. A kit has no
  // count of its own to type: the database works it out from the parts.
  const [kit, setKit] = useState<PartsSummary>({ isKit: false, stock: null })

  return (
    <div className="spe-panel">
      <Section title="Made up of other products" blurb="For something sold as a set of other products, with no stock or SKU of its own. It counts as out of stock the moment any one part is, and when it sells, it is the parts that get ordered from your supplier.">
        <ProductPartsEditor key={productId} productId={productId} onChange={setKit} />
      </Section>

      {kit.isKit ? (
        <Section title="Stock" blurb="Worked out from the parts above, so there is nothing to type here. Change the stock on the parts themselves.">
          <p style={{ margin: 0, fontSize: '0.875rem' }}>
            {kit.stock?.tracked ? `Can make ${kit.stock.count ?? 0} right now.` : 'None of the parts are counted, so this never runs out.'}
          </p>
          <div style={{ marginTop: '1rem' }}>
            <Grid cols={3}>
              <Field label="Warn me at" optional error={errors.lowStockThreshold} hint="You get an email when the number it can make drops to this. Leave empty for no warning.">
                {(p) => <Control {...p} inputMode="numeric" value={f.lowStockThreshold} onChange={(e) => setField('lowStockThreshold', e.target.value)} placeholder="e.g. 5" />}
              </Field>
              <Field label="When it runs out" hint={f.outOfStockBehaviour === 'BACKORDER' ? 'Shoppers can still buy, and you owe them the item.' : 'The buy button is disabled until you restock a part.'}>
                {(p) => (
                  <Select {...p} value={f.outOfStockBehaviour} onChange={(e) => setField('outOfStockBehaviour', e.target.value as typeof f.outOfStockBehaviour)}>
                    <option value="BLOCK">Stop selling it</option>
                    <option value="BACKORDER">Keep selling on backorder</option>
                  </Select>
                )}
              </Field>
            </Grid>
          </div>
        </Section>
      ) : (
      <Section title="Stock" blurb="Leave stock tracking off for anything you will never run out of, like a made-to-order item.">
        <Switch
          checked={f.trackInventory}
          onChange={(v) => setField('trackInventory', v)}
          label="Keep count of stock"
          hint="Counts down as orders come in, and can stop sales when you hit zero."
        />
        {f.trackInventory && (
          <Reveal>
            <Grid cols={3}>
              <Field label="Units in stock" error={errors.stockCount}>
                {(p) => <Control {...p} inputMode="numeric" value={f.stockCount} onChange={(e) => setField('stockCount', e.target.value)} placeholder="0" />}
              </Field>
              <Field label="Warn me at" optional error={errors.lowStockThreshold} hint="You get an email when stock drops to this. Leave empty for no warning.">
                {(p) => <Control {...p} inputMode="numeric" value={f.lowStockThreshold} onChange={(e) => setField('lowStockThreshold', e.target.value)} placeholder="e.g. 5" />}
              </Field>
              <Field label="When it runs out" hint={f.outOfStockBehaviour === 'BACKORDER' ? 'Shoppers can still buy, and you owe them the item.' : 'The buy button is disabled until you restock.'}>
                {(p) => (
                  <Select {...p} value={f.outOfStockBehaviour} onChange={(e) => setField('outOfStockBehaviour', e.target.value as typeof f.outOfStockBehaviour)}>
                    <option value="BLOCK">Stop selling it</option>
                    <option value="BACKORDER">Keep selling on backorder</option>
                  </Select>
                )}
              </Field>
            </Grid>
            {f.outOfStockBehaviour === 'BLOCK' && (
              <div style={{ marginTop: '1rem' }}>
                <Grid cols={3}>
                  <Field label="Expected back in stock" optional hint="Shown where the buy button usually sits while it is sold out. Once the day has passed it is no longer shown.">
                    {(p) => <Control {...p} type="date" value={f.restockExpectedDate} onChange={(e) => setField('restockExpectedDate', e.target.value)} />}
                  </Field>
                </Grid>
              </div>
            )}
          </Reveal>
        )}
      </Section>
      )}

      <Section title="How many at a time" blurb="For anything you will not sell one of - a box of fifty castor cups, or a chair you will not send fewer than four of. It is a floor, not a batch size: someone can still order five. On a product with options the count is across the whole product, so four of one colour and four in a mix both count as four.">
        <Grid cols={3}>
          <Field
            label="Smallest order"
            optional
            error={errors.minOrderQuantity}
            hint="A basket holding fewer than this is held back at the checkout. Leave empty to sell them one at a time."
          >
            {(p) => <Control {...p} inputMode="numeric" value={f.minOrderQuantity} onChange={(e) => setField('minOrderQuantity', e.target.value)} placeholder="1" />}
          </Field>
        </Grid>
      </Section>

      <Section title="Returns" blurb="Three answers, and the middle one is the one most shops actually give. Damage is not covered here - anything that turns up broken is reported with photographs whatever this says, because that is your problem rather than a change of mind.">
        <Grid cols={2}>
          <Field
            label="If they want to send it back"
            hint={
              f.returnsPolicy === 'NONE'
                ? 'No return button on the order, and no cancelling it either once it has been placed - the reason below goes in their place.'
                : f.returnsPolicy === 'DISCRETIONARY'
                  ? 'They can ask, and you can say no. Approving one lets you keep a collection charge back from the refund.'
                  : 'The ordinary rules: they ask within your return window and you approve it.'
            }
          >
            {(p) => (
              <Select
                {...p}
                value={f.returnsPolicy}
                onChange={(e) => setField('returnsPolicy', e.target.value as typeof f.returnsPolicy)}
              >
                <option value="ALLOWED">Take it back as usual</option>
                <option value="DISCRETIONARY">Only if we agree to it</option>
                <option value="NONE">Do not take it back</option>
              </Select>
            )}
          </Field>
        </Grid>
        {f.returnsPolicy !== 'ALLOWED' && (
          <Reveal>
            <Field
              label={f.returnsPolicy === 'NONE' ? 'Tell them why' : 'Tell them what to expect'}
              optional
              error={errors.nonReturnableNote}
              hint={
                f.returnsPolicy === 'NONE'
                  ? 'Shown on the order in place of the return button. Leave it empty for "This item cannot be sent back once ordered."'
                  : 'Shown on the order beside the item, before they ask. Leave it empty for "We may be able to take this back - ask us and we will let you know. There may be a charge for collecting it."'
              }
            >
              {(p) => (
                <TextArea
                  {...p}
                  rows={2}
                  maxLength={300}
                  value={f.nonReturnableNote}
                  onChange={(e) => setField('nonReturnableNote', e.target.value)}
                  placeholder={
                    f.returnsPolicy === 'NONE'
                      ? 'e.g. Made to your own measurements, so we cannot take it back.'
                      : 'e.g. We will take this back if it is unused and boxed, less the cost of collecting it.'
                  }
                />
              )}
            </Field>
          </Reveal>
        )}
      </Section>

      <Section title="Pre-order" blurb="For something you are taking money for now and posting later.">
        <Switch
          checked={f.isPreOrder}
          onChange={(v) => setField('isPreOrder', v)}
          label="Sell this as a pre-order"
          hint="The product page says so, rather than pretending it is on the shelf."
        />
        {f.isPreOrder && (
          <Reveal>
            <Grid cols={3}>
              <Field label="Expected dispatch" optional hint="Shown on the product page, so be realistic.">
                {(p) => <Control {...p} type="date" value={f.preOrderDispatchDate} onChange={(e) => setField('preOrderDispatchDate', e.target.value)} />}
              </Field>
              <Field label="Max per order" optional error={errors.preOrderMaxQuantity} hint="Stops one person taking the lot.">
                {(p) => <Control {...p} inputMode="numeric" value={f.preOrderMaxQuantity} onChange={(e) => setField('preOrderMaxQuantity', e.target.value)} placeholder="No limit" />}
              </Field>
              <Field label="Taken so far">
                {(p) => <Control {...p} readOnly value={`${f.preOrderCount} ${f.preOrderCount === 1 ? 'unit' : 'units'}`} />}
              </Field>
            </Grid>
            <div style={{ marginTop: '1rem' }}>
              <Field label="Note for shoppers" optional hint="A line of reassurance on the product page.">
                {(p) => <Control {...p} value={f.preOrderNote} onChange={(e) => setField('preOrderNote', e.target.value)} placeholder="e.g. Ships the week of the 12th, straight from the kiln." />}
              </Field>
            </div>
          </Reveal>
        )}
      </Section>

      {/* No weight box unless the shop actually prices postage by weight - see
          the switch on Tax & shipping. A weight already recorded stays on the
          product, so switching it back on brings the figure back with it. */}
      <Section
        title={weightBasedShippingEnabled ? 'Weight & size' : 'Size'}
        blurb={weightBasedShippingEnabled
          ? 'Used to work out postage when your shipping rates are priced by weight. Skip it if you charge a flat rate.'
          : 'Handy for your own records and for anything on the product page that quotes dimensions.'}
      >
        <Grid cols={weightBasedShippingEnabled ? 2 : 1}>
          {weightBasedShippingEnabled && (
            <Field label="Weight" optional error={errors.weight}>
              {(p) => (
                <span className="spe-prefixed">
                  <Control {...p} inputMode="decimal" value={f.weight} onChange={(e) => setField('weight', e.target.value)} placeholder="0.000" />
                  <span className="spe-suffix">
                    <select
                      aria-label="Weight unit"
                      value={f.weightUnit}
                      onChange={(e) => setField('weightUnit', e.target.value as typeof f.weightUnit)}
                      style={{ border: 'none', background: 'none', font: 'inherit', color: 'inherit', cursor: 'pointer' }}
                    >
                      <option value="kg">kg</option>
                      <option value="lb">lb</option>
                    </select>
                  </span>
                </span>
              )}
            </Field>
          )}
          <Field label="Measured in">
            {(p) => (
              <Select {...p} value={f.dimensionUnit} onChange={(e) => setField('dimensionUnit', e.target.value as typeof f.dimensionUnit)}>
                <option value="cm">Centimetres</option>
                <option value="in">Inches</option>
              </Select>
            )}
          </Field>
        </Grid>
        <div style={{ marginTop: '1rem' }}>
          <Grid cols={3}>
            <Field label="Length" optional error={errors.dimensionL}>
              {(p) => <Control {...p} inputMode="decimal" value={f.dimensionL} onChange={(e) => setField('dimensionL', e.target.value)} suffix={f.dimensionUnit} placeholder="0.00" />}
            </Field>
            <Field label="Width" optional error={errors.dimensionW}>
              {(p) => <Control {...p} inputMode="decimal" value={f.dimensionW} onChange={(e) => setField('dimensionW', e.target.value)} suffix={f.dimensionUnit} placeholder="0.00" />}
            </Field>
            <Field label="Height" optional error={errors.dimensionH}>
              {(p) => <Control {...p} inputMode="decimal" value={f.dimensionH} onChange={(e) => setField('dimensionH', e.target.value)} suffix={f.dimensionUnit} placeholder="0.00" />}
            </Field>
          </Grid>
        </div>
      </Section>
    </div>
  )
}
