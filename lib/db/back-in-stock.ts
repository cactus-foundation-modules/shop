import { prisma } from '@/lib/db/prisma'
import { Prisma } from '@prisma/client'
import type { ShpBackInStockSubscription } from '@/modules/shop/lib/types'

// One alert is either about a listing as a whole (variant_product_id empty) or
// about one variation of it (variant_product_id = the child row). The row whose
// stock decides when the shopper is told is the TARGET: the variation where
// there is one, otherwise the listing. See migrations/086.

function mapSub(r: Record<string, unknown>): ShpBackInStockSubscription {
  return {
    id: r.id as string,
    productId: r.product_id as string,
    variantProductId: (r.variant_product_id as string | null) ?? null,
    email: r.email as string,
    memberId: (r.member_id as string | null) ?? null,
    notifiedAt: (r.notified_at as Date | null) ?? null,
    createdAt: r.created_at as Date,
  }
}

/** Addresses are compared lower-cased everywhere: the unsubscribe link signs a
 *  lower-cased one, and "Sam@" and "sam@" are one inbox. */
export function normaliseSubscriberEmail(email: string): string {
  return email.trim().toLowerCase()
}

// Idempotent subscribe (addendum A.4) - ON CONFLICT DO NOTHING means a repeat
// subscribe from the same email just returns 200 without erroring. The conflict
// target is the expression index from migration 086, spelt exactly as it was
// created, or Postgres will not match it.
export async function subscribeBackInStock(productId: string, variantProductId: string | null, email: string, memberId: string | null): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO "shp_back_in_stock_subscriptions" ("product_id", "variant_product_id", "email", "member_id")
    VALUES (${productId}, ${variantProductId}, ${normaliseSubscriberEmail(email)}, ${memberId})
    ON CONFLICT ("product_id", (COALESCE("variant_product_id", '')), "email") DO NOTHING
  `
}

/** `targetId` is what the unsubscribe link signed: the variation for a
 *  variation alert, the listing for a listing alert. Links sent before alerts
 *  could name a variation signed the listing, which is the second half. */
export async function unsubscribeBackInStock(targetId: string, email: string): Promise<void> {
  await prisma.$executeRaw`
    DELETE FROM "shp_back_in_stock_subscriptions"
    WHERE LOWER("email") = ${normaliseSubscriberEmail(email)}
      AND ("variant_product_id" = ${targetId} OR ("variant_product_id" IS NULL AND "product_id" = ${targetId}))
  `
}

// Claims one subscriber for sending: true only for the caller that flips
// notified_at from empty, so the half-hourly sweep and a stock save landing
// together cannot both email the same person. Claimed BEFORE the send, released
// again if the send fails - see lib/back-in-stock-trigger.ts.
export async function claimSubscriberForNotification(id: string): Promise<boolean> {
  const claimed = await prisma.$executeRaw`
    UPDATE "shp_back_in_stock_subscriptions" SET "notified_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${id} AND "notified_at" IS NULL
  `
  return claimed > 0
}

export async function releaseSubscriberNotification(id: string): Promise<void> {
  await prisma.$executeRaw`UPDATE "shp_back_in_stock_subscriptions" SET "notified_at" = NULL WHERE "id" = ${id}`
}

/** A waiting alert whose target is buyable again, with what the email needs. */
export type DueBackInStockAlert = {
  id: string
  email: string
  // The listing: its slug is the page the shopper asked from.
  productId: string
  productSlug: string
  productName: string
  // The row whose stock came back - the variation, or the listing itself.
  targetId: string
  // The variation's own name (which carries the combination: "Desk - 160cm /
  // Walnut"), or the listing's where the alert was for the listing.
  targetName: string
}

/**
 * Every waiting alert whose target is in stock now, oldest first.
 *
 * `inStockSql` is NOT (shop's out-of-stock predicate), composed by the caller
 * from lib/stock-visibility.ts and aliased `p` - here `p` is the TARGET row, so
 * a variation is judged on its own stock and a listing alert on the listing,
 * which for a listing with variations means "any variation buyable" through the
 * availability provider. Both the listing and the target have to be on sale:
 * an alert about a product the shop has since withdrawn is not worth sending.
 *
 * `productId` narrows to one listing or variation, for the run after a save.
 */
export async function listDueBackInStockAlerts(inStockSql: Prisma.Sql, opts: { productId?: string; limit: number }): Promise<DueBackInStockAlert[]> {
  const narrow = opts.productId
    ? Prisma.sql`AND (s."product_id" = ${opts.productId} OR s."variant_product_id" = ${opts.productId})`
    : Prisma.empty
  const rows = await prisma.$queryRaw<Array<{ id: string; email: string; product_id: string; product_slug: string; product_name: string; target_id: string; target_name: string }>>`
    SELECT s."id", s."email", l."id" AS product_id, l."slug" AS product_slug, l."name" AS product_name,
           p."id" AS target_id, p."name" AS target_name
    FROM "shp_back_in_stock_subscriptions" s
    JOIN "shp_products" l ON l."id" = s."product_id"
    JOIN "shp_products" p ON p."id" = COALESCE(s."variant_product_id", s."product_id")
    WHERE s."notified_at" IS NULL
      AND l."status" = 'ACTIVE' AND p."status" = 'ACTIVE'
      ${narrow}
      AND ${inStockSql}
    ORDER BY s."created_at" ASC
    LIMIT ${opts.limit}
  `
  return rows.map((r) => ({
    id: r.id, email: r.email,
    productId: r.product_id, productSlug: r.product_slug, productName: r.product_name,
    targetId: r.target_id, targetName: r.target_name,
  }))
}

export type BackInStockListRow = ShpBackInStockSubscription & { productName: string | null; productSlug: string | null; variantName: string | null }

// `waiting` keeps only the people not yet emailed. `waitingTotal` counts those
// for the same product filter whatever `waiting` says, for a count on a button.
export async function listSubscriptions(filter: { productId?: string; waiting?: boolean; page?: number; perPage?: number }): Promise<{ subscriptions: BackInStockListRow[]; total: number; waitingTotal: number }> {
  const page = Math.max(1, Math.floor(Number(filter.page)) || 1)
  const perPage = Math.min(100, Math.max(1, Math.floor(Number(filter.perPage)) || 50))
  const offset = (page - 1) * perPage
  const byProduct = filter.productId ? Prisma.sql`s."product_id" = ${filter.productId}` : Prisma.sql`TRUE`
  const where = filter.waiting
    ? Prisma.sql`WHERE ${byProduct} AND s."notified_at" IS NULL`
    : Prisma.sql`WHERE ${byProduct}`
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT s.*, l."name" AS product_name, l."slug" AS product_slug, v."name" AS variant_name
    FROM "shp_back_in_stock_subscriptions" s
    LEFT JOIN "shp_products" l ON l."id" = s."product_id"
    LEFT JOIN "shp_products" v ON v."id" = s."variant_product_id"
    ${where}
    ORDER BY s."created_at" DESC LIMIT ${perPage} OFFSET ${offset}
  `
  const countRows = await prisma.$queryRaw<{ count: bigint; waiting: bigint }[]>`
    SELECT COUNT(*) FILTER (WHERE ${filter.waiting ? Prisma.sql`s."notified_at" IS NULL` : Prisma.sql`TRUE`})::bigint AS count,
           COUNT(*) FILTER (WHERE s."notified_at" IS NULL)::bigint AS waiting
    FROM "shp_back_in_stock_subscriptions" s WHERE ${byProduct}`
  return {
    subscriptions: rows.map((r) => ({
      ...mapSub(r),
      productName: (r.product_name as string | null) ?? null,
      productSlug: (r.product_slug as string | null) ?? null,
      variantName: (r.variant_name as string | null) ?? null,
    })),
    total: Number(countRows[0]?.count ?? 0),
    waitingTotal: Number(countRows[0]?.waiting ?? 0),
  }
}
