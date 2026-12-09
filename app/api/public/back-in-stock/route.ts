import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { subscribeBackInStock, unsubscribeBackInStock } from '@/modules/shop/lib/db/back-in-stock'
import { getProductById } from '@/modules/shop/lib/db/products'
import { resolveProductStorefrontLinks } from '@/modules/shop/lib/product-storefront-link'
import { getProductStorefrontReachability } from '@/modules/shop/lib/product-page-gate'
import { getMemberFromCookie } from '@/lib/members/session'
import { verifyUnsubscribeToken } from '@/modules/shop/lib/unsubscribe-token'
import { getClientIp, checkSharedRateLimit } from '@/lib/auth/rate-limit'
import { shopClosedResponse } from '@/modules/shop/lib/access'

const SubscribeBody = z.object({
  productId: z.string().min(1).max(100),
  // The variation chosen on the page, where the listing has them. Optional:
  // without it the alert is for the listing as a whole.
  variantProductId: z.string().min(1).max(100).nullable().optional(),
  email: z.string().trim().email().max(254),
})

// Idempotent subscribe - repeat subscribes just return 200 (addendum A.4).
export async function POST(request: NextRequest) {
  const closed = await shopClosedResponse()
  if (closed) return closed

  const ip = await getClientIp()
  if (!(await checkSharedRateLimit(`back-in-stock:${ip}`, 20, 60 * 60 * 1000))) {
    return NextResponse.json({ error: 'Too many requests, please try again later.' }, { status: 429 })
  }

  const parsed = SubscribeBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  // Only a product whose page this visitor could be standing on - the same test
  // the page itself makes (lib/product-page-gate.ts). A draft, a variation child
  // or a spare part has no form to subscribe from, so an alert against one is a
  // list entry nobody asked for and, if its stock ever moves, an email about
  // something the shop is not selling.
  const product = await getProductById(parsed.data.productId)
  if (!product || !(await getProductStorefrontReachability(product)).reachable) {
    return NextResponse.json({ error: 'Product not found' }, { status: 404 })
  }

  // A variation has to be a live child of THIS listing. Shop does not read the
  // variations module's tables to find out; it asks where the child opens on
  // the storefront (the shop.product-storefront-link seam), and a child of this
  // listing opens on this listing's page with its combination chosen. Anything
  // else is refused rather than quietly turned into a listing-wide alert the
  // shopper did not ask for.
  let variantProductId: string | null = null
  const askedVariant = parsed.data.variantProductId ?? null
  if (askedVariant && askedVariant !== product.id) {
    const variant = await getProductById(askedVariant)
    const link = variant && variant.status === 'ACTIVE' ? (await resolveProductStorefrontLinks([variant.id])).get(variant.id) : undefined
    if (!variant || !link || link.slug !== product.slug || !link.query) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 })
    }
    variantProductId = variant.id
  }

  const member = await getMemberFromCookie().catch(() => null)
  await subscribeBackInStock(product.id, variantProductId, parsed.data.email, member?.id ?? null)
  return NextResponse.json({ subscribed: true })
}

// Unsubscribe via signed token from the email link - no DB lookup needed to validate it.
// Deliberately not behind the CLOSED gate, here or on GET below: an unsubscribe
// link that has already gone out to someone's inbox has to keep working even
// while the shop is shut.
export async function DELETE(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token')
  if (!token) return NextResponse.json({ error: 'Missing token' }, { status: 400 })

  const verified = verifyUnsubscribeToken(token)
  if (!verified) return NextResponse.json({ error: 'Invalid or expired unsubscribe link' }, { status: 400 })

  await unsubscribeBackInStock(verified.productId, verified.email)
  return NextResponse.json({ unsubscribed: true })
}

// Email clients follow links with GET, not DELETE - this is the handler the unsubscribe link in
// the back-in-stock email actually hits. Same signed-token verification, HTML response instead of JSON.
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token')
  const verified = token ? verifyUnsubscribeToken(token) : null

  const message = verified
    ? "You've been unsubscribed from back-in-stock alerts for this product."
    : 'This unsubscribe link is invalid or has expired.'

  if (verified) {
    await unsubscribeBackInStock(verified.productId, verified.email)
  }

  return new NextResponse(
    `<!doctype html><html><head><meta charset="utf-8"><title>Unsubscribe</title></head><body style="font-family:sans-serif;max-width:32rem;margin:4rem auto;text-align:center;padding:0 1rem;"><p>${message}</p></body></html>`,
    { status: verified ? 200 : 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  )
}
