// Server-side resolver for the `shop.category-canonical` extension point.
//
// A category page's canonical is the bare category address, whatever filters,
// sort or page the request carries (core's withPublicSeo fills it in from the
// path). That is right for a filtered view nobody has published. It stops
// being right when a module has published that exact filtered view as a page
// of its own, in the sitemap, at its own address: then the filtered category
// is the duplicate and the module's page is the original, and the canonical
// should say so.
//
// Given the category and the request's query string, a provider may answer
// with the path that should be canonical (and optionally where a shopper
// should be sent instead), or null to decline, in which case the bare category
// stands exactly as before.
//
// Pattern-copy of lib/product-canonical.ts: providers are discovered through
// the active modules' manifests and the generated public extension-point map,
// and `resolve` MUST be server-safe - it runs inside generateMetadata and the
// page render.
import { cache } from 'react'
import { getInstalledManifests } from '@/lib/modules/live-status'
import { modulePublicExtensionPointComponents as moduleExtensionPointComponents } from '@/lib/modules/extension-points.public'

export type ShopCategoryCanonical = {
  /** Site-relative path (with any query string) to name as canonical. */
  canonicalPath: string
  /** Site-relative path to 308 the shopper to, when the owner has asked for
   *  that; omitted or null to leave them where they are. */
  redirectTo?: string | null
}

export type ShopCategoryCanonicalProvider = {
  resolve: (input: { categorySlug: string; searchParams: URLSearchParams }) =>
    Promise<ShopCategoryCanonical | null> | ShopCategoryCanonical | null
}

type ExtensionPointEntry = { point: string; id: string }

const POINT = 'shop.category-canonical'

export function categorySearchParams(sp: Record<string, string | string[] | undefined>): URLSearchParams {
  const out = new URLSearchParams()
  for (const [key, value] of Object.entries(sp)) {
    if (typeof value === 'string') out.append(key, value)
    else if (Array.isArray(value)) for (const v of value) out.append(key, v)
  }
  return out
}

// A provider that throws is skipped: the bare category address, the canonical
// every shop had before this point existed, is a perfectly good answer, and an
// uncaught failure here would take the category page down with it.
async function resolve(categorySlug: string, query: string): Promise<ShopCategoryCanonical | null> {
  const providers = moduleExtensionPointComponents[POINT] ?? {}
  if (Object.keys(providers).length === 0) return null

  const modules = await getInstalledManifests()
  for (const mod of modules) {
    const manifest = mod.manifest as { extensionPoints?: ExtensionPointEntry[] } | null
    if (!manifest?.extensionPoints) continue
    for (const entry of manifest.extensionPoints) {
      if (entry.point !== POINT) continue
      const provider = providers[entry.id] as ShopCategoryCanonicalProvider | undefined
      if (!provider) continue
      try {
        const resolved = await provider.resolve({ categorySlug, searchParams: new URLSearchParams(query) })
        if (resolved?.canonicalPath) return resolved
      } catch (error) {
        console.error(`[shop] category-canonical provider "${entry.id}" failed:`, error)
      }
    }
  }
  return null
}

// Once per request: generateMetadata and the page both ask. Keyed on the query
// string, since React's cache compares arguments by identity.
const resolveCached = cache(resolve)

export function resolveCategoryCanonical(
  categorySlug: string,
  searchParams: URLSearchParams,
): Promise<ShopCategoryCanonical | null> {
  // Nothing in the query string, nothing to resolve: the bare category stands.
  if ([...searchParams.keys()].length === 0) return Promise.resolve(null)
  return resolveCached(categorySlug, searchParams.toString())
}
