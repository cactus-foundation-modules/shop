// The address a supplier preview is shared on: the product's own address plus
// `?key=preview`. Client-safe on purpose (no server imports), since both the
// admin card and the storefront password form build it.
//
// `key` is one of the query parameters core treats as an access key
// (carriesAccessKey in lib/cache/page-cache.ts), so a request carrying it is
// kept out of the page store and never told a CDN it may share the answer.
// Without it, a CDN in front of the site that has held the password form at the
// plain address hands that same form back after the right password, because a
// CDN does not look at the cookie that unlocks the page. The value itself means
// nothing - the cookie is what grants access.

export const PREVIEW_LINK_PARAM = 'key'
export const PREVIEW_LINK_VALUE = 'preview'

export function supplierPreviewLink(productAddress: string): string {
  return `${productAddress}?${PREVIEW_LINK_PARAM}=${PREVIEW_LINK_VALUE}`
}
