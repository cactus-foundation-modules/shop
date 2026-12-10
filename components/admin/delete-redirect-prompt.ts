// The "where should the old address go?" step of deleting products, shared by
// the product editor and the products list so both say the same thing.
//
// A deleted product's address never goes dead: with nothing named, the
// database forwards it to a default (its parent listing for a variation, else
// its category page, else the shop). The single-product box is pre-filled with
// that default so the owner sees it and can change it; the bulk box is left
// empty, meaning "each product's own default".
//
// Resolves the redirect to send (null = use the defaults), or undefined when
// the owner cancelled, in which case nothing should be deleted.

type Prompt = (opts: {
  title?: string
  message?: string
  defaultValue?: string
  confirmLabel?: string
  placeholder?: string
  allowEmpty?: boolean
}) => Promise<string | null>

const PLACEHOLDER = 'e.g. green-office-chairs or /shop/categories/chairs'

export async function askSingleDeleteRedirect(prompt: Prompt, productId: string): Promise<string | null | undefined> {
  const res = await fetch(`/api/m/shop/admin/products/${productId}/redirect-default`)
  const fallback = res.ok ? ((await res.json().catch(() => null)) as { target?: string; label?: string } | null) : null
  const where = fallback?.label ? `Visitors to the old address will go to ${fallback.label}.` : 'Visitors to the old address will be sent somewhere sensible.'
  const answer = await prompt({
    title: 'Where should the old link go?',
    message: `${where} To send them somewhere else, enter another product's web address or a page on your site starting with /. Leave it empty to use that default.`,
    defaultValue: fallback?.target ?? '',
    placeholder: PLACEHOLDER,
    confirmLabel: 'Delete',
    allowEmpty: true,
  })
  if (answer === null) return undefined
  return answer === '' ? null : answer
}

export async function askBulkDeleteRedirect(prompt: Prompt, count: number): Promise<string | null | undefined> {
  const answer = await prompt({
    title: 'Where should the old links go?',
    message: `Each old address will go to its own category page (a variation goes to its main listing, and anything uncategorised to the shop's front page). To send all ${count} somewhere else instead, enter another product's web address or a page on your site starting with /.`,
    placeholder: PLACEHOLDER,
    confirmLabel: 'Delete',
    allowEmpty: true,
  })
  if (answer === null) return undefined
  return answer === '' ? null : answer
}
