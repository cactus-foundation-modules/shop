-- ---------------------------------------------------------------------------
-- 085 - Telling the customer their parcel has arrived.
--
--   shp_shipments.delivered_notified_at
--       Set the moment the customer is emailed that this parcel has been
--       delivered (the "part of your order has arrived" email) or that the
--       whole order has, by the same statement that checks it
--       (claimDeliveredNotifications), so the hourly tracking job and a
--       watched order page reading the same delivery cannot both send it.
--       Never cleared.
--
-- Every parcel already delivered is stamped as told, so the first tracking run
-- after this lands does not email anyone about a delivery from last month.
--
-- Idempotent, and the same column sits in 001_initial.sql in place, so a fresh
-- install and an existing one land in the same place.
-- ---------------------------------------------------------------------------

ALTER TABLE "shp_shipments" ADD COLUMN IF NOT EXISTS "delivered_notified_at" TIMESTAMP(3);

UPDATE "shp_shipments"
   SET "delivered_notified_at" = "delivered_at"
 WHERE "delivered_at" IS NOT NULL
   AND "delivered_notified_at" IS NULL;
