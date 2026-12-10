import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireShopUser } from '@/modules/shop/lib/access'
import { getCategoryById, getCategoryBySlug, updateCategory, categoryReparentWouldCycle } from '@/modules/shop/lib/db'
import { findMediaDrift } from '@/modules/shop/lib/media/refile'
import { fileCategoryImage } from '@/modules/shop/lib/media/category-media'
import { slugify, ensureUniqueCategorySlug } from '@/modules/shop/lib/slug'
import { FaqSetBodySchema } from '@/modules/shop/lib/faq'
import {
  collectCategoryRedirectSlugs,
  parseCategoryRedirectTarget,
  deleteCategoryWithRedirect,
  recordCategorySlugRedirect,
} from '@/modules/shop/lib/db/category-slug-redirects'

const Body = z.object({
  name: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  shortDescription: z.string().nullable().optional(),
  imageUrl: z.string().nullable().optional(),
  // The designed description's whole builder document, saved on its own by the
  // full-screen category description builder. Shape-checked by Puck, not here.
  descriptionPuck: z.any().nullable().optional(),
  parentId: z.string().nullable().optional(),
  productDisplayMode: z.enum(['rollup', 'exact']).nullable().optional(),
  position: z.number().int().optional(),
  metaTitle: z.string().nullable().optional(),
  metaDescription: z.string().nullable().optional(),
  ogImageId: z.string().nullable().optional(),
  // The whole range's frequently asked questions, inherited by every product
  // filed under this category and under its sub-categories. `inherit` false
  // stops the walk here, so the shop-wide questions are left off the range.
  faqs: FaqSetBodySchema.nullable().optional(),
  regenerateSlug: z.boolean().optional(),
})

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireShopUser('shop.products')
  if (gate.error) return gate.error
  const { id } = await params
  const parsed = Body.safeParse(await request.json())
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid category' }, { status: 400 })
  const { regenerateSlug, ...fields } = parsed.data
  // Reject a move that would make a category its own ancestor - it would strand
  // the sub-tree and hang any recursive walk.
  if (fields.parentId != null && await categoryReparentWouldCycle(id, fields.parentId)) {
    return NextResponse.json({ error: 'A category cannot be moved inside itself or one of its own sub-categories.' }, { status: 400 })
  }
  const slug = regenerateSlug && fields.name ? await ensureUniqueCategorySlug(slugify(fields.name), id) : undefined
  // Read before the write: whether this rename moved anybody's files decides
  // whether the answer carries a filing warning, and afterwards there is nothing
  // left to compare against.
  const before = await getCategoryById(id)
  await updateCategory(id, { ...fields, ...(slug ? { slug } : {}) })
  // The old address forwards to the new one, so a link somebody saved, or one a
  // search engine still holds, lands on the renamed category rather than nowhere.
  if (slug && before && before.slug !== slug) await recordCategorySlugRedirect(before.slug, slug)
  // File the picture in the category's own library folder, after the write so it
  // follows a rename or a move rather than the path the category had a moment
  // ago. A no-op when there is no picture, or when it is hosted elsewhere.
  await fileCategoryImage(id)

  // A product's files are filed under its category's NAME, and that path is
  // stamped when each file is written. Renaming or re-parenting a category
  // therefore strands every file beneath it under the old spelling - which is
  // how one category came to appear twice in the media library with its pictures
  // split between the two.
  //
  // The filing is not put right here: each product means real copies in storage,
  // and a rename that quietly turned into a thousand of them would either time
  // out half done or leave the editor staring at a spinner. The drift is counted
  // and handed back instead, so the screen can offer to tidy it up and show it
  // happening. Counting is read-only, so a failure here must not fail the rename
  // that has already been saved.
  const renamed = fields.name !== undefined && before !== null && fields.name !== before.name
  const moved = fields.parentId !== undefined && before !== null && fields.parentId !== before.parentId
  let mediaDrift: { products: number; files: number } | null = null
  if (renamed || moved) {
    try {
      const drifted = await findMediaDrift()
      if (drifted.length > 0) {
        mediaDrift = {
          products: drifted.length,
          files: drifted.reduce((sum, d) => sum + d.fileCount, 0),
        }
      }
    } catch (err) {
      console.warn(`[shop] could not measure media filing drift after renaming category ${id}:`, err)
    }
  }

  return NextResponse.json({ success: true, mediaDrift })
}

const DeleteBody = z.object({
  redirectTo: z.string().max(500).nullable().optional(),
})

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireShopUser('shop.products')
  if (gate.error) return gate.error
  const { id } = await params

  // Optional: where the old address should send people. Another category's slug
  // or a path on the site. Left out, it goes to the parent category's page.
  let redirectTo: string | null | undefined
  const raw = await request.text()
  if (raw.trim()) {
    let json: unknown
    try { json = JSON.parse(raw) } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }) }
    const parsed = DeleteBody.safeParse(json)
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    redirectTo = parsed.data.redirectTo
  }
  const redirectTarget = parseCategoryRedirectTarget(redirectTo ?? undefined)
  if (redirectTo?.trim() && !redirectTarget) {
    return NextResponse.json({ error: 'Redirect must be another category\'s web address or a page starting with /.' }, { status: 400 })
  }

  // The whole sub-tree goes with the category, so every slug in it forwards.
  const slugsToForward = redirectTarget ? await collectCategoryRedirectSlugs(id) : []
  if (redirectTarget && 'categorySlug' in redirectTarget) {
    if (slugsToForward.includes(redirectTarget.categorySlug)) {
      return NextResponse.json({ error: 'A category cannot redirect to itself or to one of its own sub-categories.' }, { status: 400 })
    }
    if (!(await getCategoryBySlug(redirectTarget.categorySlug))) {
      return NextResponse.json({ error: 'No category has that web address. Check the spelling, or use a page starting with /.' }, { status: 400 })
    }
  }

  // Cascades the whole sub-tree (parent_id ON DELETE CASCADE). Products keep
  // existing; they just lose their filing under these categories. With no
  // redirect named, the delete trigger (migration 087) forwards every old
  // address to the parent category's page, or /shop, so none goes dead.
  await deleteCategoryWithRedirect(id, redirectTarget)
  return NextResponse.json({ success: true })
}
