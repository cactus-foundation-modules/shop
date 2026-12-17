-- ---------------------------------------------------------------------------
-- 089 - A cancellation charge kept back out of a refund, on the record.
--
-- The worked example: a customer cancels after the goods have gone to the
-- courier, and the shop keeps a fixed sum and refunds the rest. The refund
-- still covers the items (the stock comes back, the credit note names them),
-- only for less money - lib/refund-cancellation-charge.ts shares the charge
-- across the lines before anything is sent.
--
-- Shared out like that, the charge would otherwise be invisible: nothing on
-- the refund or its credit note would say why the lines add up to less than
-- they were sold at. So it is kept, as a figure, in two places:
--
--   shp_refunds.cancellation_charge
--       What was kept back from this refund, tax included. NOT part of
--       `amount`, which stays what actually went back to the customer.
--
--   shp_credit_notes.cancellation_charge
--       The same figure, snapshotted onto the credit note raised for that
--       refund, which prints it under its totals. Copied rather than looked up
--       for the reason every other figure on the document is: paperwork that
--       has gone out does not go and ask the refund what it said.
--
-- Zero means none, which is every refund and credit note before this one.
-- Idempotent, and the same columns sit in 001_initial.sql, so a fresh install
-- and an existing one land in the same place.
-- ---------------------------------------------------------------------------

ALTER TABLE "shp_refunds" ADD COLUMN IF NOT EXISTS "cancellation_charge" NUMERIC(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "shp_credit_notes" ADD COLUMN IF NOT EXISTS "cancellation_charge" NUMERIC(10,2) NOT NULL DEFAULT 0;
