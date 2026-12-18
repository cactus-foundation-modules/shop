import {
  recordCarrierDetails,
  recordCarrierReading,
  recordConsignment,
  recordDeliveryPhoto,
  recordPendingParcelLinks,
  recordReceipt,
  recordSignature,
  recordTrackingCheck,
  recordTrackingPageDetails,
  recordTrackingStage,
  recordVehiclePosition,
} from '@/modules/shop/lib/db/shipments'
import { getOrderById } from '@/modules/shop/lib/db/orders'
import { maybeSendCarrierWindowEmail, maybeSendCourierDayEmail } from '@/modules/shop/lib/delivery-slot-email'
import { maybeAnswerDelayFromCourier } from '@/modules/shop/lib/delivery-delay-email'
import { maybeSendFailedDeliveryEmail } from '@/modules/shop/lib/failed-delivery-email'
import { parseDeliveryPhoto, parseSignature } from '@/modules/shop/lib/tracking/multidrop-page'
import { captureSignature } from '@/modules/shop/lib/tracking/signature-capture'
import { stageMeaning } from '@/modules/shop/lib/tracking/stage-meaning'
import { courierTimesEmailable } from '@/modules/shop/lib/tracking/provisional-window'
import { courierInstant } from '@/modules/shop/lib/tracking/courier-clock'
import { windowForParcelOutToday } from '@/modules/shop/lib/tracking/out-for-delivery-window'
import { wholeDayWindowDate } from '@/modules/shop/lib/delivery-slot'
import { placePendingDpdLinks } from '@/modules/shop/lib/tracking/dpd-consignment'
import { dpdFollowLinkCode } from '@/modules/shop/lib/tracking/dpd-follow-link'
import type { ConsignmentReading, ParcelReading } from '@/modules/shop/lib/tracking/read-parcel'
import type { ConsignmentParcel } from '@/modules/shop/lib/consignment-parcels'
import type { ShpCourier } from '@/modules/shop/lib/courier-faqs'
import type { ShpShipment } from '@/modules/shop/lib/types'

/** Write one courier reading to the parcel row, shared by the hourly job and
 *  the page poll that runs while somebody is watching. */
export async function storeParcelReading(
  courier: Pick<ShpCourier, 'outForDeliveryStages' | 'deliveredStages' | 'failedStages'>
    & Partial<Pick<ShpCourier, 'trackingSource'>>,
  parcel: ShpShipment,
  reading: ParcelReading,
  timezone: string,
): Promise<{ delivered: boolean; moved: boolean; signatureStored: boolean }> {
  const stage = reading.stage
  const meaning = stageMeaning(courier, stage)
  const delivered = reading.delivered ?? meaning === 'delivered'

  // Staff took this parcel back to "not delivered", and the courier's page is
  // still describing the drop they undid. Nothing is written but the check
  // time: no stamp, no stage, no proof, no emails. Left to run on, it stamped
  // the parcel delivered again and the order completed itself within the hour
  // (order DW000322).
  if (delivered && isOldDelivery(parcel, reading, timezone)) {
    await recordTrackingCheck(parcel.id)
    return { delivered: false, moved: false, signatureStored: false }
  }

  const moved = stage !== parcel.trackingStage
  // On the van means today, whatever later day the courier's page still has
  // (Palletways keep "due tomorrow" beside OUT FOR DELIVERY). Everything below
  // - the row, the delay answer, the window email - works off the same day.
  const outToday = !delivered && (reading.outForDelivery ?? meaning === 'out-for-delivery')
  const window = windowForParcelOutToday(reading, outToday, new Date(), timezone)
  const current: ParcelReading = { ...reading, windowFrom: window.windowFrom, windowTo: window.windowTo }

  await recordTrackingStage(parcel.id, { stage, delivered })

  // A failed attempt, told to the customer once. After the stage is written,
  // because writing a NEW stage is what clears the previous attempt's claim -
  // the other way round, a second failure would find the first one's stamp
  // still there and send nothing.
  if (meaning === 'failed' && !delivered) {
    await maybeSendFailedDeliveryEmail(parcel)
  }

  // DPD keep outForDelivery true even after delivery. Once we know it has
  // arrived, stop treating it as on a van.
  await recordCarrierReading(parcel.id, {
    events: reading.events,
    windowFrom: current.windowFrom,
    windowTo: current.windowTo,
    // Once it has landed, the round position is yesterday's news. DPD keep
    // stale counts on the row and they read as "on their way to you now".
    stopNumber: delivered ? null : reading.stopNumber,
    stopsCompleted: delivered ? null : reading.stopsCompleted,
    stopsTotal: delivered ? null : reading.stopsTotal,
    minutesToStop: delivered ? null : reading.minutesToStop,
    driverName: reading.driverName,
    outForDelivery: delivered ? false : reading.outForDelivery,
  })

  // The depot, the load and the courier's estimated arrival, where their page
  // prints them. A read without them leaves the last good ones in place.
  // Before the emails below, which re-read the parcel and name the depot.
  if (reading.carrierDetails) await recordCarrierDetails(parcel.id, reading.carrierDetails)

  // A delayed parcel's new day, booked by the courier, is the 'new date'
  // email the delay promised rather than the ordinary window one. A courier
  // whose page shows a holding window (AIT) has its day told and its times
  // kept off every email until it is on the van, when the times are the
  // round's own estimate (lib/tracking/provisional-window.ts).
  const courierTimes = courierTimesEmailable(courier.trackingSource, outToday)
  const answeredDelay = !delivered && await maybeAnswerDelayFromCourier(parcel, current, timezone, courierTimes)
  if (!answeredDelay) await maybeSendCarrierWindowEmail(parcel, current, timezone, courierTimes)
  // The day the courier has booked before it has any times. After the window
  // email, so a read carrying both tells the customer once, with the window.
  // Multidrop name the day outright; Fieldly, DPD and AIT pass it as the whole
  // day (wholeDayWindowDate). Never Palletways: their due-by is the latest
  // day, not a booked one, whatever cut-off the shop has set for it.
  const bookedDay = reading.scheduledDate
    ?? (courier.trackingSource === 'palletways' ? null : wholeDayWindowDate(current.windowFrom, current.windowTo, timezone))
  if (!answeredDelay && !delivered) await maybeSendCourierDayEmail(parcel, bookedDay, timezone)

  await recordTrackingPageDetails(parcel.id, {
    clientId: reading.clientId,
    routeId: reading.routeId,
    crewLine: reading.crewLine,
    dropsAway: reading.dropsAway,
    destinationLat: reading.destinationLat,
    destinationLng: reading.destinationLng,
  })

  // A courier that hands the crew's position over with everything else (AIT)
  // has it written here, so the order page opens with the van already on the
  // map. No time of the courier's own comes with it: the row's polled-at is
  // the only clock, and the page says "Checked" rather than "Updated" for it.
  if (reading.vehicle && !delivered) {
    await recordVehiclePosition(parcel.id, {
      lat: reading.vehicle.lat,
      lng: reading.vehicle.lng,
      heading: null,
      fixedAt: null,
    })
  }

  if (reading.receivedBy) {
    await recordReceipt(parcel.id, { receivedBy: reading.receivedBy, receivedAt: reading.receivedAt })
  }

  // A parcel travelling as several boxes: each box's own stage and proof,
  // written back whole. Before the parcel's own proof below, which on a split
  // delivery is the last box's photograph rather than a fetch of its own.
  const boxes = reading.consignment ? await storeConsignment(parcel, reading.consignment) : null

  let signatureStored = false
  const lastBox = boxes && delivered ? lastDeliveredBoxWithPhoto(boxes) : null
  if (lastBox && !parcel.signatureUrl && lastBox.photoUrl && lastBox.photoKey) {
    await recordSignature(parcel.id, {
      signedBy: lastBox.receivedBy,
      signedAt: lastBox.deliveredAt ? new Date(lastBox.deliveredAt) : null,
      url: lastBox.photoUrl,
      key: lastBox.photoKey,
    })
    signatureStored = true
  } else if (delivered && !parcel.signatureUrl) {
    const order = await getOrderById(parcel.orderId)
    const reference = order?.orderNumber ?? parcel.id
    const signature = reading.multidropHtml ? parseSignature(reading.multidropHtml, timezone) : null

    const stored = signature?.imageUrl
      ? await captureSignature(signature.imageUrl, reference, { orderNumber: order?.orderNumber })
      : reading.proofImage
        ? await captureSignature(reading.proofImage.url, reference, {
            headers: reading.proofImage.headers,
            label: reading.proofImage.label,
            orderNumber: order?.orderNumber,
          })
        : null

    if (stored) {
      await recordSignature(parcel.id, {
        signedBy: signature?.signedBy ?? reading.receivedBy,
        signedAt: signature?.signedAt ?? reading.receivedAt,
        url: stored.url,
        key: stored.key,
      })
      signatureStored = true
    }
  }

  // The photograph of the delivery, where their page has one beside the
  // signature (Multidrop off its page, Palletways handed over with the read).
  // Its own column and its own once-only guard, so it is taken whether the
  // signature was taken this run, an earlier one, or never.
  if (delivered && !parcel.deliveryPhotoUrl) {
    const multidropPhoto = reading.multidropHtml ? parseDeliveryPhoto(reading.multidropHtml) : null
    const photo = multidropPhoto
      ? { url: multidropPhoto, headers: {}, label: 'delivery-photo' }
      : reading.deliveryPhoto
    if (photo) {
      const order = await getOrderById(parcel.orderId)
      const stored = await captureSignature(photo.url, order?.orderNumber ?? parcel.id, {
        headers: photo.headers,
        label: photo.label,
        orderNumber: order?.orderNumber,
      })
      if (stored) await recordDeliveryPhoto(parcel.id, stored)
    }
  }

  return { delivered, moved, signatureStored }
}

/**
 * A "delivered" reading about a drop staff have since undone.
 *
 * Only a parcel staff reopened is asked (`deliveryReopenedAt`). Its reading
 * counts as a new delivery when the courier's own time for it - who signed and
 * when, else their newest history line - is after the reopen. With no time at
 * all it is treated as the old drop: a courier that cannot say when gives no
 * evidence of a second visit, and staff can still mark it delivered by hand.
 */
export function isOldDelivery(
  parcel: Pick<ShpShipment, 'deliveryReopenedAt'>,
  reading: Pick<ParcelReading, 'receivedAt' | 'events'>,
  timezone: string,
): boolean {
  const reopenedAt = parcel.deliveryReopenedAt
  if (!reopenedAt) return false
  const when = reading.receivedAt ?? courierInstant(reading.events[0]?.at, timezone)
  return !when || when.getTime() <= reopenedAt.getTime()
}

/** The box that landed last and came with a photograph - the parcel's proof
 *  of delivery as a whole, once every box is in. */
function lastDeliveredBoxWithPhoto(boxes: ConsignmentParcel[]): ConsignmentParcel | null {
  return [...boxes]
    .filter((b) => b.delivered && b.photoUrl)
    .sort((a, b) => (a.deliveredAt ?? '').localeCompare(b.deliveredAt ?? ''))
    .at(-1) ?? null
}

/**
 * Each box's photograph kept as the site's own, then the list written back.
 *
 * Boxes left together share one photograph - DPD take a picture per drop - so
 * a photograph is fetched once and every box carrying the same courier key
 * points at the one copy. A fetch that fails leaves the box without, and the
 * next check tries again: the box is not "done" until it has one.
 */
async function storeConsignment(parcel: ShpShipment, consignment: ConsignmentReading): Promise<ConsignmentParcel[]> {
  const boxes = consignment.parcels.map((b) => ({ ...b }))
  const pending = consignment.photos.filter((photo) => boxes.some((b) => b.code === photo.code && !b.photoUrl))

  if (pending.length > 0) {
    const order = await getOrderById(parcel.orderId)
    const reference = order?.orderNumber ?? parcel.id
    const kept = new Map<string, { url: string; key: string }>()
    for (const b of boxes) {
      if (b.photoRef && b.photoUrl && b.photoKey) kept.set(b.photoRef, { url: b.photoUrl, key: b.photoKey })
    }

    for (const photo of pending) {
      const box = boxes.find((b) => b.code === photo.code)
      if (!box) continue
      let stored = kept.get(photo.ref) ?? null
      if (!stored) {
        // Numbered by the drop, so a second delivery day's photograph does not
        // land on top of the first one's name.
        stored = await captureSignature(photo.url, `${reference}-drop-${kept.size + 1}`, {
          headers: photo.headers,
          label: 'delivery-photo',
          orderNumber: order?.orderNumber,
        })
        if (stored) kept.set(photo.ref, stored)
      }
      if (stored) {
        box.photoUrl = stored.url
        box.photoKey = stored.key
        box.photoRef = photo.ref
      }
    }
  }

  // Links saved while DPD would not say which box they open (migration 078):
  // now there are boxes to put them on, DPD are asked again. Read with their
  // own sessions from the next check on.
  // The parcel's own link counts as waiting too while it is on none of the
  // boxes: DPD would not open it when the boxes were first counted.
  let placed = boxes
  const saved = parcel.pendingParcelLinks ?? []
  const main = parcel.trackingShortCode ?? dpdFollowLinkCode(parcel.trackingUrl)
  const mainUnplaced = main && boxes.length > 1 && !boxes.some((b) => b.shortCode === main) ? [main] : []
  const waiting = [...new Set([...saved, ...mainUnplaced])]
  if (waiting.length > 0) {
    const result = await placePendingDpdLinks(boxes, waiting)
    placed = result.boxes
    if (result.pending.join() !== saved.join()) await recordPendingParcelLinks(parcel.id, result.pending)
  }

  await recordConsignment(parcel.id, { number: consignment.number, parcels: placed })
  return placed
}
