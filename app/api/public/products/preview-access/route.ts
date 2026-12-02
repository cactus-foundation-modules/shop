import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getClientIp, checkSharedRateLimit } from '@/lib/auth/rate-limit'
import { shopClosedResponse } from '@/modules/shop/lib/access'
import { getProductBySlug } from '@/modules/shop/lib/db/products'
import {
  PREVIEW_PASSWORD_MAX,
  getProductPreviewPassword,
  grantSupplierPreview,
  isSupplierPreviewable,
  previewPasswordMatches,
} from '@/modules/shop/lib/supplier-preview'

// Checks a draft product's preview password and, if right, remembers it in
// this browser (lib/supplier-preview.ts). Every failure gives the same answer -
// no product, not a draft, no password set, wrong password - so the form cannot
// be used to find out which drafts exist.

const Body = z.object({
  slug: z.string().min(1).max(200),
  password: z.string().min(1).max(PREVIEW_PASSWORD_MAX),
})

const WRONG = 'That password is not right. Please check it and try again.'

export async function POST(request: NextRequest) {
  const closed = await shopClosedResponse()
  if (closed) return closed

  // Per address and per product, so one guesser cannot lock out everybody else
  // and cannot spread guesses across addresses for the same draft unchecked.
  const ip = await getClientIp()
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: WRONG }, { status: 400 })
  const { slug, password } = parsed.data

  const [byIp, bySlug] = await Promise.all([
    checkSharedRateLimit(`shop-preview:${ip}`, 10, 15 * 60 * 1000),
    checkSharedRateLimit(`shop-preview-slug:${slug}`, 50, 60 * 60 * 1000),
  ])
  if (!byIp || !bySlug) {
    return NextResponse.json({ error: 'Too many tries. Please wait a little while and try again.' }, { status: 429 })
  }

  const product = await getProductBySlug(slug)
  if (!product || !isSupplierPreviewable(product)) return NextResponse.json({ error: WRONG }, { status: 403 })
  const stored = await getProductPreviewPassword(product.id)
  if (!stored || !previewPasswordMatches(password, stored)) return NextResponse.json({ error: WRONG }, { status: 403 })

  await grantSupplierPreview(product.id, stored)
  return NextResponse.json({ ok: true })
}
