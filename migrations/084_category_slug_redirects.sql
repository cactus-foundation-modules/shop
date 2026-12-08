-- When a category is renamed, merged into another or deleted, its old web
-- address forwards permanently instead of going dead. The category twin of
-- 059_product_slug_redirects.sql: an old slug points either at another
-- category's current slug or at any path on the site.
--
-- Idempotent: safe on an install that already has the table.

CREATE TABLE IF NOT EXISTS "shp_category_slug_redirects" (
    "slug" TEXT NOT NULL,
    "target_slug" TEXT,
    "target_path" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "shp_category_slug_redirects_pkey" PRIMARY KEY ("slug"),
    CONSTRAINT "shp_category_slug_redirects_target_check" CHECK (
        ("target_slug" IS NOT NULL AND "target_path" IS NULL)
        OR ("target_slug" IS NULL AND "target_path" IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS "shp_category_slug_redirects_target_slug_idx"
    ON "shp_category_slug_redirects" ("target_slug")
    WHERE "target_slug" IS NOT NULL;
