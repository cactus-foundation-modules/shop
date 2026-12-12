// Whether the visitor in front of us is shown draft products on category pages.
//
// Drafts never reach a shopper. With the owner's "Show draft products to staff
// on category pages" switch on (config.draftsInCategoriesForStaff), a signed-in
// member of staff with shop access sees them listed alongside the live ones,
// each badged "Draft" (lib/card-template.tsx), on the same bar a draft's own
// page already uses (canPreviewDraftProducts).
//
// A shop with the switch off pays nothing: no cookie is read. With it on, the
// cookie is read on category listings only. That page is personal to the staff
// member either way, because a signed-in session is never served from or
// stored in any shared cache (CORE_CACHE_BYPASS_COOKIES in core).
import { canPreviewDraftProducts } from '@/modules/shop/lib/access'
import { getShopConfigCached } from '@/modules/shop/lib/config'

export async function staffSeesDraftsInCategories(): Promise<boolean> {
  const config = await getShopConfigCached()
  if (!config.draftsInCategoriesForStaff) return false
  try {
    return await canPreviewDraftProducts()
  } catch {
    // No request to read a session from (a build, a background job): no drafts.
    return false
  }
}
