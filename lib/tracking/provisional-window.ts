import type { ShpConfig } from '@/modules/shop/lib/config'
import { courierForShipment } from '@/modules/shop/lib/courier-faqs'

// Couriers whose tracking page shows a time that is not the time.
//
// AIT Home Delivery put a HOLDING window on their tracking page as soon as a
// day is booked - a couple of hours somewhere in the morning, worked out by
// nobody - and only fix the real one the evening before, when they email it
// (order DW000219: the page said 07:48-09:48, the email that evening said
// 08:06-10:06, and the customer had been told the first). Their day is real;
// their times are not, until that email.
//
// So for these couriers the times read off the tracking page are shown to the
// shop and the customer's page as they are, but not emailed while the parcel
// waits. A window reaches the customer's inbox once it is on the parcel itself
// (typed in on the order screen, or read out of the courier's own email by
// lib/ait-window-inbound.ts), or once the parcel is out for delivery.
//
// Out for delivery, the window is no longer a placeholder: it is the round's
// own estimate, worked out from the drop the driver is on, the same numbers
// their page prints as "driver on drop 14, your order is drop 21". Without
// this the courier's email was the only way an AIT window was ever told, and
// that email goes to the customer, not the shop: none had ever reached the
// inbox, so no AIT customer was ever sent a window (order DW000298, 9 December
// 2026: on the van, 16:48-18:48 on the order screen, nothing in their inbox).

/** The tracking sources whose reported times are a placeholder until emailed. */
const PROVISIONAL_TIMES: ReadonlySet<string> = new Set(['ait'])

/**
 * Whether a courier reading from this source reports times worth emailing.
 * `outForDelivery`: the parcel is on the van now, when even a provisional
 * courier's times are the round's real estimate.
 */
export function courierTimesEmailable(trackingSource: string | null | undefined, outForDelivery = false): boolean {
  return outForDelivery || !PROVISIONAL_TIMES.has(trackingSource ?? '')
}

/** The same, for a parcel: judged by the courier it is on, and by whether the
 *  courier last said it was out for delivery and it has not since arrived. */
export function parcelCourierTimesEmailable(
  config: Pick<ShpConfig, 'deliveryCouriers'>,
  parcel: { courierId: string | null; carrier: string | null; carrierOutForDelivery?: boolean | null; deliveredAt?: Date | null },
): boolean {
  const onTheVan = parcel.carrierOutForDelivery === true && !parcel.deliveredAt
  return courierTimesEmailable(courierForShipment(config, parcel)?.trackingSource, onTheVan)
}
