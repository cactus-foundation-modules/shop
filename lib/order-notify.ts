import { prisma } from '@/lib/db/prisma'
import { isSmsAvailable, sendSmsTemplate } from '@/lib/sms/send'
import { getMemberChannelPreference } from '@/lib/members/notification-prefs'
import { orderUrlVars, sendShopEmail } from '@/modules/shop/lib/email'
import { getShopConfigCached, type ShpConfig } from '@/modules/shop/lib/config'
import { orderTrackingUrl } from '@/modules/shop/lib/order-tracking'
import { addOrderNote } from '@/modules/shop/lib/db/orders'
import type { EmailAttachment } from '@/lib/email/index'
import { SHOP_ORDER_UPDATES_CATEGORY, SHOP_TRIGGER_TO_SMS_KEY, shopSmsTemplates } from '@/modules/shop/lib/sms-templates'
import { parseUkPhone } from '@/modules/shop/lib/phone'
import type { ShpEmailTemplateTrigger, ShpOrder } from '@/modules/shop/lib/types'

// One place that decides how a customer hears about their order, so every
// milestone - confirmation, status change, part-dispatch, a return decision -
// goes out the same way.
//
// Where the choice is kept depends on who placed the order:
//
//   guest    - on the order itself (notify_email / notify_sms / notify_phone),
//              set on the confirmation page. A guest has no account to hang a
//              preference on, and the order is the only thing they can be shown
//              again from a link in their email.
//   member   - on their account (core's MemberNotificationPreference, category
//              shop:order-updates), which is what the notifications page edits.
//              The confirmation page writes both, so the order's own columns
//              stay a true record of what was chosen at the time and the admin
//              is not looking at a stale one.
//
// Neither can end up with nothing: both writing paths refuse to switch the last
// channel off, and this resolver falls back to email if it ever finds itself
// looking at an order with both switched off anyway.

export type OrderNotifyChannels = { email: boolean; sms: boolean; phone: string | null }

/** Texts only go to a mobile. A landline in the delivery number is not a
 * failure worth reporting anywhere - it simply is not a texting number, and the
 * email carries on as normal. */
export function smsCapableNumber(raw: string | null | undefined): string | null {
  const national = parseUkPhone(raw)
  return national && national.startsWith('07') ? national : null
}

export async function getOrderNotifyChannels(order: ShpOrder): Promise<OrderNotifyChannels> {
  const phone = smsCapableNumber(order.notifyPhone ?? order.customerPhone)

  let email = order.notifyEmail
  let sms = order.notifySms

  if (order.memberId) {
    const pref = await getMemberChannelPreference(order.memberId, SHOP_ORDER_UPDATES_CATEGORY)
    email = pref.email
    sms = pref.sms
  }

  // A text with no number to send it to is not a channel, whatever the tick box
  // says - and if that leaves nothing at all, the email goes.
  if (sms && !phone) sms = false
  if (!email && !sms) email = true

  return { email, sms, phone }
}

/** Records the choice on the order, and on the member's account when there is
 * one. Callers have already validated that at least one channel is on. */
export async function setOrderNotifyChannels(
  order: Pick<ShpOrder, 'id' | 'memberId'>,
  channels: { email: boolean; sms: boolean; phone: string | null },
): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_orders"
    SET "notify_email" = ${channels.email},
        "notify_sms" = ${channels.sms},
        "notify_phone" = ${channels.phone},
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = ${order.id}
  `

  if (!order.memberId) return

  // The member's own notifications page reads these rows, so a choice made at
  // checkout shows up there rather than the two disagreeing.
  for (const [channel, enabled] of [['EMAIL', channels.email], ['SMS', channels.sms]] as const) {
    await prisma.memberNotificationPreference.upsert({
      where: {
        memberId_channel_category: {
          memberId: order.memberId,
          channel,
          category: SHOP_ORDER_UPDATES_CATEGORY,
        },
      },
      create: { memberId: order.memberId, channel, category: SHOP_ORDER_UPDATES_CATEGORY, enabled },
      update: { enabled },
    })
  }
}

/**
 * Sends one order milestone on whichever channels the customer asked for.
 *
 * The email is unchanged from what it always was, including the order email log
 * entry; the text is an extra, sent only when there is a message registered for
 * the trigger, a number to send it to, and a module providing an SMS provider.
 * Nothing here throws: a notification failure must never take down the status
 * change or the payment that raised it.
 */
export async function notifyOrderCustomer(
  trigger: ShpEmailTemplateTrigger,
  order: ShpOrder,
  vars: Record<string, string>,
  // Files to travel with the email. Email only, obviously - a text message has
  // nowhere to put a PDF. A customer who asked for texts and not emails gets
  // neither the email nor its attachment, which is what they asked for; the
  // document is still on their own order page either way.
  //
  // `shipmentId` names the parcel the email is about, and `toldWindow` the
  // delivery window it carries: an email that has not gone does not show the
  // parcel's customer as told, and a newer one drops it (lib/order-email-retry.ts).
  opts?: { attachments?: EmailAttachment[]; shipmentId?: string; toldWindow?: string },
): Promise<void> {
  const [channels, config] = await Promise.all([getOrderNotifyChannels(order), getShopConfigCached()])

  // "Keep track of your order at ..." - added here rather than at each of the
  // seven call sites, because a merge tag nothing fills collapses to nothing:
  // the one that got missed would not break, it would silently drop the line
  // out of one email and nobody would find out until a customer asked where
  // their order page had gone. Everything a customer hears about their order
  // comes through this function, so putting it here means every one of them
  // carries it, including any a module adds later.
  //
  // Empty on a shop with guest tracking switched off, which takes the whole
  // line with it. See lib/order-tracking.ts.
  const trackingUrl = orderTrackingUrl(order.orderNumber, config)
  const withTracking = {
    ...orderUrlVars(trackingUrl, config),
    ...(await estimatedDateVars(order.id)),
    ...vars,
  }

  // A failed email is held until the text has had its turn, then passed on
  // exactly as before. It used to leave straight away, so a customer who asked
  // for both lost the text as well whenever the email service was down - the one
  // time the text mattered most.
  let emailFailure: { error: unknown } | null = null
  if (channels.email) {
    try {
      await sendShopEmail(trigger, order.customerEmail, withTracking, {
        orderId: order.id,
        attachments: opts?.attachments,
        shipmentId: opts?.shipmentId,
        toldWindow: opts?.toldWindow,
      })
    } catch (error) {
      emailFailure = { error }
    }
  }

  await sendOrderText(trigger, order, channels, config, withTracking)

  if (emailFailure) throw emailFailure.error
}

/**
 * `hasEstimatedDates` - 'true' when any line on the order was sold with a date
 * its delivery service calls an estimate (LineMetaBatch.estimated). Added to
 * every order email for the same reason the order link is: a flag nothing fills
 * quietly switches its line off. An email can then say "your date is an
 * estimate" instead of promising a "by" date that may slip.
 *
 * Best-effort: a failed read says 'false', which is the wording every order had
 * before this existed.
 */
export async function estimatedDateVars(orderId: string): Promise<Record<string, string>> {
  try {
    const rows = await prisma.$queryRaw<{ estimated: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM "shp_order_items"
        WHERE "order_id" = ${orderId}
          AND ("line_meta" -> 'batch' ->> 'estimated') = 'true'
      ) AS "estimated"
    `
    return { hasEstimatedDates: rows[0]?.estimated ? 'true' : 'false' }
  } catch (err) {
    console.error(`[shop] could not read estimated dates for order ${orderId}`, err)
    return { hasEstimatedDates: 'false' }
  }
}

async function sendOrderText(
  trigger: ShpEmailTemplateTrigger,
  order: ShpOrder,
  channels: OrderNotifyChannels,
  config: Pick<ShpConfig, 'smsUpdatesEnabled'>,
  vars: Record<string, string>,
): Promise<void> {
  const smsKey = SHOP_TRIGGER_TO_SMS_KEY[trigger]
  if (!channels.sms || !smsKey || !channels.phone) return
  if (!config.smsUpdatesEnabled) return
  if (!(await isSmsAvailable())) return

  const result = await sendSmsTemplate(channels.phone, smsKey, vars)
  // Only a text that was actually attempted is worth a line: one the owner has
  // switched off was never meant to go.
  if (result.sent || result.reason === 'failed') await noteOrderText(order.id, smsKey, channels.phone, result.sent)
}

// Texts have no log of their own - the order's email log is emails only, and
// widening it is a schema change - so each one attempted goes on the order's
// timeline as a system note instead. Without it staff had no way to tell
// whether a customer who asked for texts ever got the dispatch one. Best-effort:
// the note is a record, and its failing must not read as the text failing.
async function noteOrderText(orderId: string, smsKey: string, phone: string, sent: boolean): Promise<void> {
  const label = shopSmsTemplates.find((t) => t.key === smsKey)?.label ?? 'Order update'
  const note = sent
    ? `Text message sent to ${phone}: ${label}.`
    : `Text message not sent: "${label}" to ${phone} did not go through, so it has not arrived and nothing will retry it.`
  try {
    await addOrderNote(orderId, note, true, null)
  } catch (err) {
    console.error(`[shop] could not note a text message on order ${orderId}`, err)
  }
}
