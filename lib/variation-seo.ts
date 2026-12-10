// Words for a page that is one published variation of a listing.
//
// A companion module can publish every buyable combination of a listing at its
// own address (shop-variations: the sitemap, a self-canonical tag). Those pages
// carried the listing's title, description and heading word for word, so a
// search engine reading two of them saw the same document twice and filed the
// lot under "crawled, not indexed". Each now names its own choices.
//
// Pure, with no imports, so the product page's metadata, its heading and the
// variation picker's client-side title update all spell it the same way.

/** Characters a title may run to before the site name is added. */
export const VARIATION_TITLE_MAX = 60
/** Characters a meta description may run to. */
export const VARIATION_DESCRIPTION_MAX = 155

/**
 * "<listing>, <values in display order>", kept within `max` characters.
 *
 * Too long, and words come off the listing half, longest first (the later of
 * two equal ones first), never the first word and never an option value: the
 * values are the whole reason this page exists, and the first word is usually
 * the range's own name. If the values alone still overflow, they stay whole
 * and the title runs long - a truncated colour name is a wrong colour name.
 */
export function variationTitle(base: string, labels: readonly string[], max = VARIATION_TITLE_MAX): string {
  const values = labels.map((l) => l.trim()).filter(Boolean).join(', ')
  const name = base.trim()
  if (!values) return name
  const join = (words: string[]) => (words.length ? `${words.join(' ')}, ${values}` : values)

  const words = name.split(/\s+/).filter(Boolean)
  let title = join(words)
  while (title.length > max && words.length > 1) {
    let drop = 1
    for (let i = 1; i < words.length; i++) if (words[i]!.length >= words[drop]!.length) drop = i
    words.splice(drop, 1)
    title = join(words)
  }
  return title
}

/** The name a variation goes by in structured data: the listing's own name and
 *  its values, untrimmed - a Product name is not a title tag. */
export function variationDisplayName(name: string, labels: readonly string[]): string {
  const values = labels.map((l) => l.trim()).filter(Boolean).join(', ')
  return values ? `${name.trim()}, ${values}` : name.trim()
}

/**
 * One sentence naming the choices, the price and the code, then the start of
 * the listing's own description, trimmed at a word to `max` characters.
 */
export function variationDescription(
  input: { labels: readonly string[]; price: string | null; sku: string | null; listingText: string | null | undefined },
  max = VARIATION_DESCRIPTION_MAX,
): string {
  const values = input.labels.map((l) => l.trim()).filter(Boolean).join(', ')
  const facts = [input.price, input.sku?.trim() ? `SKU ${input.sku.trim()}` : null].filter(Boolean).join(', ')
  const lead = `${values}${facts ? `: ${facts}` : ''}.`
  const rest = (input.listingText ?? '').replace(/\s+/g, ' ').trim()
  return clip(rest ? `${lead} ${rest}` : lead, max)
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:-]+$/, '')}…`
}
