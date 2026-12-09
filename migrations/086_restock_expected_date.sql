-- ---------------------------------------------------------------------------
-- 086 - When a sold-out product is due back, and alerts per variation.
--
--   shp_products.restock_expected_date
--       The day the shop expects this product (or this variation's child row)
--       back on the shelf. A calendar day, not a moment, so DATE rather than a
--       timestamp: "back on the 15th" means the 15th wherever the server sits.
--       Only ever shown while the product is out of stock AND the day is still
--       ahead, so a date left behind after a restock says nothing; see
--       lib/sold-out.ts. Typed by the owner, imported from a spreadsheet, or
--       written by a stock feed that carries a due date.
--
--   shp_back_in_stock_subscriptions.variant_product_id
--       The variation the shopper asked about, where the listing has
--       variations: the child row whose stock decides when they are told. Null
--       for an alert on the listing itself, which is every alert taken before
--       this existed. Shop never reads another module's tables to fill it; the
--       subscribe route checks the variation belongs to the listing through
--       the shop.product-storefront-link seam.
--
--   The one-alert-per-person rule moves from (product, email) to (product,
--   variation, email), so somebody can ask about the black chair and the grey
--   one and get told about each. COALESCE because a plain UNIQUE treats two
--   NULL variations as different, which would let the listing-wide alert be
--   taken twice.
--
-- Idempotent, and the same columns sit in 001_initial.sql in place, so a fresh
-- install and an existing one land in the same place.
-- ---------------------------------------------------------------------------

ALTER TABLE "shp_products" ADD COLUMN IF NOT EXISTS "restock_expected_date" DATE;

ALTER TABLE "shp_back_in_stock_subscriptions" ADD COLUMN IF NOT EXISTS "variant_product_id" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'shp_back_in_stock_subscriptions_variant_product_id_fkey'
  ) THEN
    ALTER TABLE "shp_back_in_stock_subscriptions"
      ADD CONSTRAINT "shp_back_in_stock_subscriptions_variant_product_id_fkey"
      FOREIGN KEY ("variant_product_id") REFERENCES "shp_products"("id") ON DELETE CASCADE;
  END IF;
END $$;

ALTER TABLE "shp_back_in_stock_subscriptions"
  DROP CONSTRAINT IF EXISTS "shp_back_in_stock_subscriptions_product_id_email_key";

CREATE UNIQUE INDEX IF NOT EXISTS "shp_back_in_stock_subscriptions_target_email_key"
  ON "shp_back_in_stock_subscriptions" ("product_id", (COALESCE("variant_product_id", '')), "email");

CREATE INDEX IF NOT EXISTS "shp_back_in_stock_subscriptions_pending_idx"
  ON "shp_back_in_stock_subscriptions" ("created_at")
  WHERE "notified_at" IS NULL;
