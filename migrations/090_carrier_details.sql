-- ---------------------------------------------------------------------------
-- 090 - What the courier's page says about the delivery itself.
--
--   shp_shipments.carrier_details
--       One jsonb object (lib/tracking/carrier-details.ts): the courier's
--       consignment number, how many pallets and their weight, the depot
--       bringing it and that depot's phone number, and the courier's own
--       estimated arrival time. Palletways print all of it on their open
--       tracking page; until now none of it reached the customer, who had to
--       go to the courier's site for the depot's number. Written by the
--       tracking check whenever a read carries any of it, so the last good
--       facts stay on the parcel through a read that learns nothing. Null on
--       every parcel whose courier gives none of it.
--
-- Idempotent, and the same column sits in 001_initial.sql in place, so a fresh
-- install and an existing one land in the same place.
-- ---------------------------------------------------------------------------

ALTER TABLE "shp_shipments" ADD COLUMN IF NOT EXISTS "carrier_details" JSONB;
