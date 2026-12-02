-- ---------------------------------------------------------------------------
-- 082 - Why a reported delay happened.
--
-- A delivery the customer was not in for is rebooked through the same "Report
-- a delay" as one the shop held up, but the customer should not be apologised
-- to for it, nor told "we are sorry, your delivery has been delayed" when the
-- van did turn up.
--
--   shp_shipments.delivery_delay_reason
--       'ours'    held up on the shop's side - a supplier, a courier running
--                 behind. What every delay before this was, and what NULL
--                 reads as.
--       'missed'  the courier called and nobody could take it in. Worded as
--                 a missed delivery being rebooked, with no apology.
--       Kept when the delay closes, beside delivery_delayed_at, so the email
--       with the new day still knows which it was answering. Cleared with the
--       rest of the delay when one is taken back.
--
-- Idempotent, and the same column sits in 001_initial.sql for a fresh install.
-- ---------------------------------------------------------------------------

ALTER TABLE "shp_shipments" ADD COLUMN IF NOT EXISTS "delivery_delay_reason" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'shp_shipments_delivery_delay_reason_check'
  ) THEN
    ALTER TABLE "shp_shipments" ADD CONSTRAINT "shp_shipments_delivery_delay_reason_check"
      CHECK ("delivery_delay_reason" IS NULL OR "delivery_delay_reason" IN ('ours', 'missed'));
  END IF;
END $$;
