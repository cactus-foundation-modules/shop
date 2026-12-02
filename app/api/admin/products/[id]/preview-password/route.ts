import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireShopUser } from '@/modules/shop/lib/access'
import { getProductById } from '@/modules/shop/lib/db/products'
import {
  PREVIEW_PASSWORD_MAX,
  PREVIEW_PASSWORD_MIN,
  getProductPreviewPassword,
  setProductPreviewPassword,
} from '@/modules/shop/lib/supplier-preview'

// The draft product's supplier preview password (lib/supplier-preview.ts). Kept
// off the main product save on purpose: it never travels with ShpProduct, and
// the editor card saves it on its own so handing out a password does not wait
// on (or get lost in) a half-finished edit elsewhere on the page.

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireShopUser('shop.products', { allowAccess: true })
  if (gate.error) return gate.error
  const { id } = await params
  if (!(await getProductById(id))) return NextResponse.json({ error: 'Product not found' }, { status: 404 })
  return NextResponse.json({ password: await getProductPreviewPassword(id) })
}

const Body = z.object({
  password: z
    .string()
    .trim()
    .min(PREVIEW_PASSWORD_MIN, `Use at least ${PREVIEW_PASSWORD_MIN} characters.`)
    .max(PREVIEW_PASSWORD_MAX, `Keep it under ${PREVIEW_PASSWORD_MAX} characters.`)
    .nullable(),
})

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireShopUser('shop.products')
  if (gate.error) return gate.error
  const { id } = await params
  if (!(await getProductById(id))) return NextResponse.json({ error: 'Product not found' }, { status: 404 })

  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid password' }, { status: 400 })

  await setProductPreviewPassword(id, parsed.data.password)
  return NextResponse.json({ password: parsed.data.password })
}
