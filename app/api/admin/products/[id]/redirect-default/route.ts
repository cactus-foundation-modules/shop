import { NextResponse } from 'next/server'
import { requireShopUser } from '@/modules/shop/lib/access'
import { getDefaultProductRedirect } from '@/modules/shop/lib/db/slug-redirects'

// Where this product's old address will forward if it is deleted and the owner
// names nowhere else. The delete dialog shows it ("Visitors to the old address
// will go to ...") and pre-fills the redirect box with it.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireShopUser('shop.products')
  if (gate.error) return gate.error

  const { id } = await params
  const fallback = await getDefaultProductRedirect(id)
  if (!fallback) return NextResponse.json({ error: 'Product not found' }, { status: 404 })
  return NextResponse.json(fallback)
}
