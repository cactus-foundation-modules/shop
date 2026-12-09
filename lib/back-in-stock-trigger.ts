// Sending back-in-stock alerts.
//
// One sender, two ways in:
//
//  1. Straight after a stock change shop itself makes (the product save, and
//     every adjustStock() in lib/stock.ts), narrowed to that product, so the
//     people waiting on something the owner has just restocked hear about it in
//     the same minute.
//  2. A half-hourly sweep (app/api/cron/back-in-stock), which catches every
//     stock change shop never saw happen: a supplier feed module writing counts
//     in bulk, a variation edited on its own screen, a spreadsheet import. Any
//     waiting alert whose target is buyable by then is sent.
//
// "Buyable" is shop's own out-of-stock rule, provider opinions included
// (lib/stock-visibility.ts), read against the alert's TARGET row - the variation
// for a variation alert, the listing otherwise - so this can never disagree with
// the badge on the page about whether something is back.
import { Prisma } from '@prisma/client'
import { listDueBackInStockAlerts, claimSubscriberForNotification, releaseSubscriberNotification, type DueBackInStockAlert } from '@/modules/shop/lib/db/back-in-stock'
import { getProductMedia } from '@/modules/shop/lib/db/products'
import { sendShopEmail } from '@/modules/shop/lib/email'
import { signUnsubscribeToken } from '@/modules/shop/lib/unsubscribe-token'
import { getSiteUrl } from '@/lib/config/env'
import { getShopConfigCached } from '@/modules/shop/lib/config'
import { productUrl as productUrlFor } from '@/modules/shop/lib/product-url'
import { outOfStockSql } from '@/modules/shop/lib/stock-visibility'
import { resolveProductStorefrontHrefs } from '@/modules/shop/lib/product-storefront-link'
import type { ShpProduct } from '@/modules/shop/lib/types'

const INLINE_DISPATCH_THRESHOLD = 50

// Failures in a row before the run gives up. One address the email service
// refuses is that address's problem and the rest still go; several on the trot
// means the service itself is down, and waiting on it for every remaining
// subscriber would only hold up the owner's save. Whoever is left stays
// unnotified, so the next run picks them up.
const MAX_FAILURES_IN_A_ROW = 3

export type BackInStockRunResult = { sent: number; failed: number; lastError: string | null; stoppedEarly: boolean }

async function sendAlerts(alerts: DueBackInStockAlert[]): Promise<BackInStockRunResult> {
  const result: BackInStockRunResult = { sent: 0, failed: 0, lastError: null, stoppedEarly: false }
  if (alerts.length === 0) return result

  const siteUrl = getSiteUrl()
  const config = await getShopConfigCached()
  // Where each variation actually lives: its listing with the combination
  // chosen (`/desk?width=160cm`), through the same seam the order screens use.
  // A target nobody answers for is the listing itself, opened by its own slug.
  const variationIds = [...new Set(alerts.filter((a) => a.targetId !== a.productId).map((a) => a.targetId))]
  const hrefs = variationIds.length > 0 ? await resolveProductStorefrontHrefs(variationIds) : new Map<string, string>()
  const images = new Map<string, string>()
  async function imageFor(alert: DueBackInStockAlert): Promise<string> {
    const key = alert.targetId
    const known = images.get(key)
    if (known !== undefined) return known
    // The variation's own photo where it has one, the listing's otherwise.
    let url = ''
    for (const id of alert.targetId === alert.productId ? [alert.productId] : [alert.targetId, alert.productId]) {
      const media = await getProductMedia(id)
      const primary = media.find((m) => m.isPrimary) ?? media[0]
      if (primary?.url) { url = primary.url; break }
    }
    images.set(key, url)
    return url
  }

  // One subscriber at a time: claimed, sent, and released again only if the
  // send fails, so a failure half-way never leaves the first half to be emailed
  // a second time by the next run.
  let failuresInARow = 0
  for (const alert of alerts) {
    // Already taken by a run that started alongside this one.
    if (!(await claimSubscriberForNotification(alert.id))) continue
    const href = alert.targetId !== alert.productId ? hrefs.get(alert.targetId) : undefined
    const productUrl = href ? `${siteUrl}${href}` : productUrlFor(siteUrl, alert.productSlug, config.productUrlStyle)
    const unsubscribeUrl = `${siteUrl}/api/m/shop/public/back-in-stock?token=${signUnsubscribeToken(alert.targetId, alert.email)}`
    try {
      await sendShopEmail('BACK_IN_STOCK', alert.email, {
        productName: alert.targetName,
        productUrl,
        productImage: await imageFor(alert),
        shopName: config.shopTitle || 'Shop',
        unsubscribeUrl,
      })
      result.sent++
      failuresInARow = 0
    } catch (err) {
      console.error(`[shop] back-in-stock email for product ${alert.targetId} did not send`, err)
      // Back in the queue for the next run.
      await releaseSubscriberNotification(alert.id).catch(() => {})
      result.failed++
      result.lastError = err instanceof Error ? err.message : String(err)
      failuresInARow++
      if (failuresInARow >= MAX_FAILURES_IN_A_ROW) {
        result.stoppedEarly = true
        return result
      }
    }
  }
  return result
}

async function inStockSql(): Promise<Prisma.Sql> {
  return Prisma.sql`NOT ${await outOfStockSql()}`
}

/** Every waiting alert that is due, up to `limit`. For the half-hourly sweep. */
export async function sendDueBackInStockAlerts(limit = 500): Promise<BackInStockRunResult> {
  const alerts = await listDueBackInStockAlerts(await inStockSql(), { limit })
  return sendAlerts(alerts)
}

// Triggered when stock goes from zero/null to positive, or out-of-stock
// behaviour flips from BLOCK to BACKORDER (addendum A.3). Dispatches inline
// for small lists; queues via Next's after() when large so the admin save
// action isn't blocked (Q7). Narrowed to this product: a variation restocked
// here tells the people waiting on that variation, and the sweep tells anybody
// waiting on its listing as a whole.
export async function maybeTriggerBackInStock(
  product: ShpProduct,
  previous: { stockCount: number | null; outOfStockBehaviour: ShpProduct['outOfStockBehaviour'] }
): Promise<void> {
  const stockRestored = (previous.stockCount ?? 0) <= 0 && (product.stockCount ?? 0) > 0
  const behaviourRelaxed = previous.outOfStockBehaviour === 'BLOCK' && product.outOfStockBehaviour === 'BACKORDER'
  if (!stockRestored && !behaviourRelaxed) return

  const due = await listDueBackInStockAlerts(await inStockSql(), { productId: product.id, limit: INLINE_DISPATCH_THRESHOLD + 1 })
  if (due.length === 0) return

  if (due.length > INLINE_DISPATCH_THRESHOLD) {
    const { after } = await import('next/server')
    after(async () => {
      const all = await listDueBackInStockAlerts(await inStockSql(), { productId: product.id, limit: 5000 })
      await sendAlerts(all)
    })
  } else {
    await sendAlerts(due)
  }
}
