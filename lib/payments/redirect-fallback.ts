// The "pay on the provider's own page instead" request, and when to turn it away.
//
// A provider's on-page card fields can fail to load - an ad blocker, a slow
// connection, a script from the provider's servers that never arrived - and a
// shopper staring at a card box that will not appear has nowhere to go. A
// provider that can take the same payment on its own hosted page offers them
// that page instead: the checkout asks the order-creating route again with
// `handover: true`, and the provider hands back an approval URL.
//
// Only a provider that has said it honours the request may be sent it (see
// `redirectFallback` in provider.ts). Anything else would quietly take the
// on-page path anyway and leave an order, or a checkout draft, behind with no
// approval URL to send the shopper to - so the route asks this BEFORE it writes
// anything, and refuses in words a shopper can act on.
import type { ShpPaymentProvider } from '@/modules/shop/lib/payments/provider'

export const REDIRECT_FALLBACK_REFUSAL =
  'This payment method cannot be finished on another page. Please choose another way to pay.'

/** The shopper-readable refusal for a handover the provider cannot honour, or
 *  null when the request may go ahead (an ordinary checkout included). */
export function redirectFallbackRefusal(
  provider: Pick<ShpPaymentProvider, 'redirectFallback'>,
  handover: boolean | undefined,
): string | null {
  if (handover !== true) return null
  return provider.redirectFallback === true ? null : REDIRECT_FALLBACK_REFUSAL
}
