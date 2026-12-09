// `shop.order-email-attachments` - a module adds files (and the merge values
// that talk about them) to a customer's order email.
//
// Shop already attaches its own paperwork - the invoice on the completion email,
// the proforma on "how to pay". Other modules have documents a customer wants at
// the same moment that shop knows nothing about: the assembly instructions a
// downloads module keeps against a product are the first. Shop knows when the
// email goes and what was bought; the module knows which files belong to which
// product. So shop asks, generically, and whoever answers answers.
//
// CONTRIBUTORS, and only ever additive. A provider returns its attachments plus
// any merge values to fold into the email, or null for "nothing from me". It
// is asked for every order status email and decides for itself which ones it
// cares about (the trigger is in the request), so adding it to another email
// later is a change in the provider and nothing here.
//
// Never throws. A provider having a bad day costs the customer that provider's
// attachment, never the email - the order has moved on and they must be told.
//
// Merge values a provider fills must be declared on the template that uses them
// (lib/email-templates.ts) AND given a resting value below, so a shop without
// the module still renders every `{{#if}}` correctly rather than leaving the
// owner's "instructions attached" subject line hanging on nobody.
import type { EmailAttachment } from '@/lib/email/index'
import { prisma } from '@/lib/db/prisma'
import { getOrderItems } from '@/modules/shop/lib/db/orders'
import { gatherCartExtensionPoint } from '@/modules/shop/lib/line-meta'
import type { ShpEmailTemplateTrigger, ShpOrder } from '@/modules/shop/lib/types'

export type OrderEmailAttachmentsRequest = {
  trigger: ShpEmailTemplateTrigger
  orderId: string
  orderNumber: string
  /**
   * Every product on the order, with each variation's parent listing added
   * alongside it. A line bought as "Oak, 1600mm" is a variation child, but the
   * files an owner attaches live on the listing they edit - the parent - so a
   * provider looking only at the line's own product would find nothing.
   * De-duplicated, in order of first appearance on the order.
   *
   * On an email about one parcel (PARTIAL_DELIVERED) only that parcel's lines
   * are counted, so the instructions that travel are for what arrived.
   */
  productIds: string[]
}

export type OrderEmailAttachmentsContribution = {
  attachments: EmailAttachment[]
  /** Merge values for the email. Strings only, like every other merge value. */
  vars?: Record<string, string>
}

export type OrderEmailAttachmentsProvider = (
  request: OrderEmailAttachmentsRequest,
) => Promise<OrderEmailAttachmentsContribution | null> | OrderEmailAttachmentsContribution | null

const POINT = 'shop.order-email-attachments'

/**
 * Resting values for the merge tags providers are known to fill, so the
 * template reads correctly with no provider installed or none answering.
 *
 * `hasNoInstructions` exists because the template engine has `{{#if}}` and
 * nothing else - no else, no unless - so an owner who wants one subject line
 * with instructions and another without needs a flag for each.
 */
const RESTING_VARS: Record<string, string> = {
  hasInstructions: 'false',
  hasNoInstructions: 'true',
  instructionsList: '',
}

/**
 * The order's product ids for a provider, variation parents included.
 *
 * Read straight off the variations module's table when it is there, the same
 * as lib/db/slug-redirects.ts does, so a provider never has to know variations
 * exist. A shop without that module simply has no parents to add.
 */
async function orderProductIds(orderId: string, onlyOrderItemIds?: string[]): Promise<string[]> {
  const all = await getOrderItems(orderId)
  const wanted = onlyOrderItemIds ? new Set(onlyOrderItemIds) : null
  const items = wanted ? all.filter((i) => wanted.has(i.id)) : all
  const own = [...new Set(items.map((i) => i.productId).filter((id): id is string => Boolean(id)))]
  if (own.length === 0) return []

  let parents: string[] = []
  try {
    const rows = await prisma.$queryRaw<Array<{ productId: string }>>`
      SELECT DISTINCT v."product_id" AS "productId"
      FROM "svr_variants" v
      WHERE v."child_product_id" = ANY(${own}::text[])
    `
    parents = rows.map((r) => r.productId)
  } catch (err) {
    // Only "the table is not there" is expected. Anything else is worth a line
    // in the log, but still not worth the email.
    if (!/relation "[^"]+" does not exist/.test(String((err as { meta?: { message?: string } })?.meta?.message ?? err))) {
      console.error('[shop] could not read variation parents for order', orderId, err)
    }
  }

  return [...new Set([...own, ...parents])]
}

/**
 * Ask every provider what it wants to send with this order email.
 *
 * Returns the attachments in provider order and the merged values, resting
 * values first so any provider's answer overrides them. Never throws.
 */
export async function gatherOrderEmailAttachments(
  trigger: ShpEmailTemplateTrigger,
  order: Pick<ShpOrder, 'id' | 'orderNumber'>,
  /** Limit the products asked about to these order lines - one parcel's. */
  onlyOrderItemIds?: string[],
): Promise<{ attachments: EmailAttachment[]; vars: Record<string, string> }> {
  const attachments: EmailAttachment[] = []
  const vars: Record<string, string> = { ...RESTING_VARS }

  try {
    const providers = await gatherCartExtensionPoint<OrderEmailAttachmentsProvider>(POINT)
    if (providers.length === 0) return { attachments, vars }

    const request: OrderEmailAttachmentsRequest = {
      trigger,
      orderId: order.id,
      orderNumber: order.orderNumber,
      productIds: await orderProductIds(order.id, onlyOrderItemIds),
    }

    for (const provide of providers) {
      try {
        const contribution = await provide(request)
        if (!contribution) continue
        attachments.push(...contribution.attachments)
        Object.assign(vars, contribution.vars ?? {})
      } catch (err) {
        console.error(`[${POINT}] provider failed for order ${order.orderNumber}`, err)
      }
    }
  } catch (err) {
    console.error(`[${POINT}] providers could not be gathered for order ${order.orderNumber}`, err)
  }

  return { attachments, vars }
}
