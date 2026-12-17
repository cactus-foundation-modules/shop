-- ---------------------------------------------------------------------------
-- 088 - A parcel staff have taken back to "not delivered".
--
--   shp_shipments.delivery_reopened_at
--       Set when staff undo a parcel's delivery: an order moved back from
--       Completed (reopenOrderDeliveries) or a parcel's delivered mark taken
--       off on the order screen (reopenShipmentDelivery). The courier's page
--       goes on saying "Delivered" about the old drop, and without this the
--       hourly tracking check read that again, stamped the parcel delivered
--       and completed the order behind staff's back. A delivered reading now
--       counts only when the courier's own time for it is after this.
--       Cleared when the parcel's tracking link changes, since a new link has
--       no old delivery to ignore.
--
-- Idempotent, and the same column sits in 001_initial.sql in place, so a fresh
-- install and an existing one land in the same place.
-- ---------------------------------------------------------------------------

ALTER TABLE "shp_shipments" ADD COLUMN IF NOT EXISTS "delivery_reopened_at" TIMESTAMP(3);
