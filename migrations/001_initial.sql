-- Shop Module - Initial Migration
-- Table prefix: shp_
-- Applied once by the Cactus module migration runner during build.
-- PROTECTED: written for review, not executed against the shared Neon DB
-- until Chris signs off (see plan review gate, task 7).
-- prisma/schema.prisma is untouched — every shp_ table below is queried via
-- $queryRaw/$executeRaw from modules/shop/lib/db.ts (Directory/Gazette pattern).

-- ---------------------------------------------------------------------------
-- Tax classes
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_tax_classes" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,

    CONSTRAINT "shp_tax_classes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_tax_classes_code_key" UNIQUE ("code")
);

-- ---------------------------------------------------------------------------
-- Shipping zones, tax zone rates, shipping rates
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_shipping_zones" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    -- Array of postcode prefixes or exact codes — JSONB rather than TEXT[] to
    -- match the codebase's one existing array-column precedent (dir_entries.tags).
    "postcodes" JSONB NOT NULL DEFAULT '[]',
    -- Postcodes this zone deliberately does not cover, same shape and same
    -- reasoning as above. Carves the Highlands and the islands back out of an
    -- otherwise catch-all zone, which no inclusion list can express.
    "excluded_postcodes" JSONB NOT NULL DEFAULT '[]',
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_shipping_zones_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "shp_tax_zone_rates" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "zone_id" TEXT NOT NULL,
    "tax_class_id" TEXT NOT NULL,
    "rate" NUMERIC(5,4) NOT NULL,

    CONSTRAINT "shp_tax_zone_rates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_tax_zone_rates_zone_id_tax_class_id_key" UNIQUE ("zone_id", "tax_class_id"),
    CONSTRAINT "shp_tax_zone_rates_zone_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "shp_shipping_zones"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_tax_zone_rates_tax_class_id_fkey" FOREIGN KEY ("tax_class_id") REFERENCES "shp_tax_classes"("id") ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "shp_shipping_rates" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "zone_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "flat_rate" NUMERIC(10,2),
    -- Array of { upToKg: number, rate: number }
    "weight_rates" JSONB,
    "free_threshold" NUMERIC(10,2),
    "estimated_days" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "shp_shipping_rates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_shipping_rates_type_check" CHECK ("type" IN ('FLAT', 'WEIGHT_BASED', 'FREE')),
    CONSTRAINT "shp_shipping_rates_zone_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "shp_shipping_zones"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "shp_shipping_rates_zone_id_idx" ON "shp_shipping_rates" ("zone_id");

-- ---------------------------------------------------------------------------
-- Digital files
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_digital_files" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "filename" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "mime_type" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_digital_files_pkey" PRIMARY KEY ("id")
);

-- ---------------------------------------------------------------------------
-- Products
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_products" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "description" TEXT,
    "description_puck" JSONB,
    "short_description" TEXT,
    "sku" TEXT,
    -- The code this one is ordered under while it is on offer. A supplier that
    -- discounts a line often issues a second code for it, while their stock
    -- lists still speak the original - so the two have to live side by side.
    -- See 018_sale_sku.sql. Deliberately not UNIQUE: unlike "sku" this is a
    -- supplier's code, not the shop's own identity, and a supplier is free to
    -- put one clearance code across several lines.
    "sale_sku" TEXT,
    -- What the supplier calls this line. Ordering means translating our code
    -- into theirs, so the translation is recorded rather than looked up every
    -- time. See 031_supplier_sku.sql. Not UNIQUE, for the same reason
    -- "sale_sku" is not: it is their code, and one of theirs can cover several
    -- of ours. Blank falls back to "sku".
    "supplier_sku" TEXT,
    "barcode" TEXT,

    -- Pricing. Only "price" is mandatory; the rest are optional price types the
    -- owner switches on per shop (config `enabledPriceTypes`). "sale_price" is
    -- the only one that changes what gets charged - see 005_price_types.sql.
    "price" NUMERIC(10,2) NOT NULL,
    "sale_price" NUMERIC(10,2),
    "retail_price" NUMERIC(10,2),
    "trade_price" NUMERIC(10,2),
    "cost_price" NUMERIC(10,2),
    "tax_class_id" TEXT,

    -- Inventory (physical only)
    "track_inventory" BOOLEAN NOT NULL DEFAULT false,
    "stock_count" INTEGER,
    "low_stock_threshold" INTEGER,
    "out_of_stock_behaviour" TEXT NOT NULL DEFAULT 'BLOCK',

    -- Physical dimensions
    "weight" NUMERIC(10,3),
    "weight_unit" TEXT,
    "dimension_l" NUMERIC(10,2),
    "dimension_w" NUMERIC(10,2),
    "dimension_h" NUMERIC(10,2),
    "dimension_unit" TEXT,

    -- Digital
    "digital_file_id" TEXT,
    "download_limit" INTEGER,
    "download_expiry" INTEGER,

    -- SEO
    "meta_title" TEXT,
    "meta_description" TEXT,
    -- No FK - core Media table (same convention as dir_entries images/gz_posts featured_image_id)
    "og_image_id" TEXT,

    -- Master (primary) category. One per product; the product still belongs to
    -- any number of categories via shp_product_categories - this just marks the
    -- lead one. Drives the media folder path (shop/<master category>/<slug>N).
    -- FK added at the end of this file (shp_categories is created further down).
    "master_category_id" TEXT,

    -- Dedupe marker for the daily low-stock cron - cleared whenever stock is
    -- topped back up above the threshold, so the next dip re-alerts.
    "low_stock_alerted_at" TIMESTAMP(3),

    -- Pre-orders (addendum B)
    "is_pre_order" BOOLEAN NOT NULL DEFAULT false,
    "pre_order_dispatch_date" TIMESTAMP(3),
    "pre_order_note" TEXT,
    "pre_order_max_quantity" INTEGER,
    "pre_order_count" INTEGER NOT NULL DEFAULT 0,

    -- The day a sold-out product is due back (086_restock_expected_date.sql).
    -- Shown only while it is out of stock and the day is still ahead.
    "restock_expected_date" DATE,

    -- Fewest of this the shop will sell in one go (021_min_order_quantity.sql).
    -- NULL, and anything below 1, mean no minimum. A shop-variations child row
    -- carries its own, falling back to its parent's when it has none.
    "min_order_quantity" INTEGER,

    -- An amount PER UNIT already inside this line's price that comes back off
    -- once the basket holds enough of its supplier's goods
    -- (042_order_size_deduction.sql). NULL means none, which is not a recorded 0.
    -- The threshold it answers to lives on the supplier, not here.
    "order_size_deduction" NUMERIC(10,2),

    -- Whether this may be sent back (043_returnable.sql). NULLABLE on purpose:
    -- NULL is "nothing said", which on a shop-variations child row means
    -- "whatever the listing says". Resolved child, then parent, then true, so a
    -- catalogue that never touches it stays fully returnable.
    "returnable" BOOLEAN,
    -- The owner's own wording for why not, shown in place of the stock
    -- sentence. Only meaningful where "returnable" is false, and not read off a
    -- variation child - a child borrows its listing's.
    "non_returnable_note" TEXT,
    -- Whether a return is a favour rather than a right (045_returns_discretion.sql).
    -- NULLABLE on the same terms as "returnable" above, and read only where
    -- returns are allowed at all: a product nobody takes back is not taken back
    -- at anyone's discretion either.
    "returns_discretionary" BOOLEAN,

    -- Related products / upsells (addendum D)
    "related_mode" TEXT NOT NULL DEFAULT 'AUTOMATIC',
    "upsell_mode" TEXT NOT NULL DEFAULT 'AUTOMATIC',
    "related_limit" INTEGER NOT NULL DEFAULT 4,
    "upsell_limit" INTEGER NOT NULL DEFAULT 4,

    -- Hidden from the catalogue (grid/search/sitemap/own URL) while still
    -- purchasable. Backs the shop-variations child rows; false for everything else.
    "catalogue_hidden" BOOLEAN NOT NULL DEFAULT false,

    -- A spare part rather than something to sell (052_replacement_orders.sql).
    -- Stocked, costed and pickable like any other product, kept off every
    -- storefront surface, and still openable in the admin product list - which
    -- is the whole difference between this and catalogue_hidden above.
    "parts_only" BOOLEAN NOT NULL DEFAULT false,

    -- A share code that opens this product's page to outsiders while it is a
    -- draft (083_supplier_preview_password.sql). NULL = staff only, as ever.
    -- Never mapped onto ShpProduct; lib/supplier-preview.ts owns it.
    "preview_password" TEXT,

    -- The owner's own "keep this one off the featured shelves" tick. Nothing to
    -- do with catalogue_hidden above: the product stays in its categories,
    -- collections, search and its own page, it just never appears on a
    -- promotional shelf (Best sellers, Just in, Staff picks, On offer).
    "featured_hidden" BOOLEAN NOT NULL DEFAULT false,

    -- Best-seller ordering. The seed is given (an imported supplier rank, an
    -- owner's hand-set favourite), the other is derived from it plus real sales
    -- and is what everything sorts on. Higher is better, NULL is "no opinion".
    "popularity_seed" INTEGER,
    "popularity" INTEGER,

    -- This product's own frequently asked questions (055_product_faqs.sql), as
    -- { "items": [{ "question", "answer" }], "inherit": bool }. `inherit` false
    -- means the category's questions and the shop-wide ones are not shown with
    -- them. NULL is "none written", which is what every product starts as.
    -- Parsed in exactly one place - lib/faq.ts.
    "faqs" JSONB,

    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_products_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_products_slug_key" UNIQUE ("slug"),
    CONSTRAINT "shp_products_sku_key" UNIQUE ("sku"),
    CONSTRAINT "shp_products_type_check" CHECK ("type" IN ('PHYSICAL', 'DIGITAL', 'SERVICE')),
    CONSTRAINT "shp_products_status_check" CHECK ("status" IN ('DRAFT', 'ACTIVE', 'ARCHIVED')),
    CONSTRAINT "shp_products_out_of_stock_behaviour_check" CHECK ("out_of_stock_behaviour" IN ('BLOCK', 'BACKORDER')),
    CONSTRAINT "shp_products_related_mode_check" CHECK ("related_mode" IN ('MANUAL', 'AUTOMATIC')),
    CONSTRAINT "shp_products_upsell_mode_check" CHECK ("upsell_mode" IN ('MANUAL', 'AUTOMATIC')),
    CONSTRAINT "shp_products_tax_class_id_fkey" FOREIGN KEY ("tax_class_id") REFERENCES "shp_tax_classes"("id") ON DELETE SET NULL,
    CONSTRAINT "shp_products_digital_file_id_fkey" FOREIGN KEY ("digital_file_id") REFERENCES "shp_digital_files"("id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "shp_products_status_idx" ON "shp_products" ("status");
CREATE INDEX IF NOT EXISTS "shp_products_type_idx" ON "shp_products" ("type");
CREATE INDEX IF NOT EXISTS "shp_products_popularity_idx" ON "shp_products" ("popularity" DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS "shp_products_tax_class_id_idx" ON "shp_products" ("tax_class_id");
CREATE INDEX IF NOT EXISTS "shp_products_digital_file_id_idx" ON "shp_products" ("digital_file_id");
CREATE INDEX IF NOT EXISTS "shp_products_is_pre_order_idx" ON "shp_products" ("is_pre_order");
CREATE INDEX IF NOT EXISTS "shp_products_catalogue_hidden_idx" ON "shp_products" ("catalogue_hidden");
CREATE INDEX IF NOT EXISTS "shp_products_parts_only_idx" ON "shp_products" ("parts_only");
CREATE INDEX IF NOT EXISTS "shp_products_featured_hidden_idx" ON "shp_products" ("featured_hidden");

-- ---------------------------------------------------------------------------
-- Product media
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_product_media" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "product_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    -- Cloudflare Workers URL for images/video files, or embed URL for VIDEO_URL
    "url" TEXT NOT NULL,
    "alt_text" TEXT,
    -- The 300px copy of this picture, for the surfaces that draw it small: a card
    -- in a category grid, the thumbnail strip under a product photo. Made and
    -- filed by core (lib/media/renditions.ts). Null is a fine answer - an external
    -- host, a format not worth shrinking, a picture already small enough - and
    -- every renderer falls back to "url". See migration 058.
    "thumb_url" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_product_media_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_product_media_type_check" CHECK ("type" IN ('IMAGE', 'VIDEO_FILE', 'VIDEO_URL')),
    CONSTRAINT "shp_product_media_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "shp_products"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "shp_product_media_product_id_idx" ON "shp_product_media" ("product_id");

-- ---------------------------------------------------------------------------
-- Categories
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_categories" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    -- The long plain-text description, shown on the category's own page.
    "description" TEXT,
    -- The one-liner shown on a category card (the tiles a parent category lists
    -- its sub-categories with), mirroring shp_products.short_description.
    "short_description" TEXT,
    -- Opt-in designed description: a Puck content-block document that renders in
    -- place of the plain-text "description" on the category page when present.
    -- Mirrors shp_products.description_puck. See 012_category_content.sql.
    "description_puck" JSONB,
    -- The category's own picture, used on its card. Holds the media item's url
    -- verbatim (like shp_product_media.url), so a server render needs no lookup
    -- and lib/media-reference-rewriter.ts repoints it when a blob moves.
    "image_url" TEXT,
    "parent_id" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    -- Per-category product listing mode for nested categories. NULL = inherit
    -- the shop-wide default (config.categoryProductDisplayMode); 'rollup' =
    -- also list every descendant category's products; 'exact' = only products
    -- filed directly on this category.
    "product_display_mode" TEXT,
    "meta_title" TEXT,
    "meta_description" TEXT,
    "og_image_id" TEXT,
    -- The whole range's frequently asked questions (055_product_faqs.sql), in
    -- the same shape as shp_products.faqs. Inherited by every product filed
    -- under this category and under its sub-categories, unless a nearer level
    -- says it does not inherit. NULL is "none written".
    "faqs" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_categories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_categories_slug_key" UNIQUE ("slug"),
    -- CASCADE: deleting a parent deletes its whole sub-tree (children, their
    -- children, ...). Product links go with them via shp_product_categories'
    -- own CASCADE; the products themselves survive (master_category_id is SET
    -- NULL). This is the "delete whole subtree" behaviour chosen for nesting.
    CONSTRAINT "shp_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "shp_categories"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "shp_categories_parent_id_idx" ON "shp_categories" ("parent_id");

CREATE TABLE IF NOT EXISTS "shp_product_categories" (
    "product_id" TEXT NOT NULL,
    "category_id" TEXT NOT NULL,

    CONSTRAINT "shp_product_categories_pkey" PRIMARY KEY ("product_id", "category_id"),
    CONSTRAINT "shp_product_categories_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "shp_products"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_product_categories_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "shp_categories"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "shp_product_categories_category_id_idx" ON "shp_product_categories" ("category_id");

-- ---------------------------------------------------------------------------
-- Tags
-- ---------------------------------------------------------------------------

-- The columns below "slug" arrived with 019_tag_display.sql and are repeated
-- here so a fresh install gets them without waiting for that file to replay.
-- See 019 for what each one is for; in short, a tag has its own page, its own
-- optional card badge (colours held as frozen values, never palette vars) and
-- its own place in the order.
CREATE TABLE IF NOT EXISTS "shp_tags" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "storefront_visible" BOOLEAN NOT NULL DEFAULT true,
    "badge_enabled" BOOLEAN NOT NULL DEFAULT false,
    "badge_label" TEXT,
    "badge_bg" TEXT,
    "badge_bg_dark" TEXT,
    "badge_text" TEXT,
    "badge_text_dark" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "meta_title" TEXT,
    "meta_description" TEXT,
    -- NULL for an ordinary hand-ticked tag; 'sale' for the seeded "On Sale" tag,
    -- whose membership is worked out at read time rather than stored. See 019.
    "auto_rule" TEXT,

    CONSTRAINT "shp_tags_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_tags_name_key" UNIQUE ("name"),
    CONSTRAINT "shp_tags_slug_key" UNIQUE ("slug")
);

CREATE INDEX IF NOT EXISTS "shp_tags_position_idx" ON "shp_tags" ("position");

-- Seeded here as well as in 019 so a fresh install starts with the same "On
-- Sale" tag an updated one picks up.
INSERT INTO "shp_tags" ("name", "slug", "description", "badge_enabled", "badge_label", "badge_bg", "badge_bg_dark", "badge_text", "badge_text_dark", "auto_rule")
VALUES ('On Sale', 'on-sale', 'Everything with money off at the moment.', true, 'Sale', '#b91c1c', '#f87171', '#ffffff', '#450a0a', 'sale')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS "shp_product_tags" (
    "product_id" TEXT NOT NULL,
    "tag_id" TEXT NOT NULL,

    CONSTRAINT "shp_product_tags_pkey" PRIMARY KEY ("product_id", "tag_id"),
    CONSTRAINT "shp_product_tags_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "shp_products"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_product_tags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "shp_tags"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "shp_product_tags_tag_id_idx" ON "shp_product_tags" ("tag_id");

-- ---------------------------------------------------------------------------
-- Collections
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_collections" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    -- The long plain-text description, shown on the collection's own page.
    "description" TEXT,
    -- The one-liner printed on a collection card (the tiles the Collection
    -- Browser block lists), mirroring shp_categories.short_description.
    "short_description" TEXT,
    -- Opt-in designed description: a Puck content-block document that renders in
    -- place of the plain-text "description" on the collection page when present.
    -- Mirrors shp_categories.description_puck. See 022_collection_content.sql.
    "description_puck" JSONB,
    "image_id" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "meta_title" TEXT,
    "meta_description" TEXT,
    "og_image_id" TEXT,
    -- This collection's own frequently asked questions (057_collection_faqs.sql),
    -- in the same shape as shp_products.faqs. Printed on the collection's page by
    -- the Shop: FAQs block; a collection has no parent, so `inherit` chooses
    -- between "with the shop-wide questions" and "without them". NULL is "none
    -- written". They are NOT inherited by the products in the collection - see
    -- the migration for why.
    "faqs" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_collections_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_collections_slug_key" UNIQUE ("slug")
);

CREATE TABLE IF NOT EXISTS "shp_product_collections" (
    "product_id" TEXT NOT NULL,
    "collection_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "shp_product_collections_pkey" PRIMARY KEY ("product_id", "collection_id"),
    CONSTRAINT "shp_product_collections_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "shp_products"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_product_collections_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "shp_collections"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "shp_product_collections_collection_id_idx" ON "shp_product_collections" ("collection_id");

-- ---------------------------------------------------------------------------
-- Discounts
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_coupons" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "code" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" NUMERIC(10,2),
    "minimum_order_value" NUMERIC(10,2),
    "usage_limit" INTEGER,
    "usage_count" INTEGER NOT NULL DEFAULT 0,
    "per_customer_limit" INTEGER,
    "starts_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_coupons_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_coupons_code_key" UNIQUE ("code"),
    CONSTRAINT "shp_coupons_type_check" CHECK ("type" IN ('PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING'))
);

CREATE TABLE IF NOT EXISTS "shp_automatic_discounts" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" NUMERIC(10,2),
    "minimum_order_value" NUMERIC(10,2),
    "free_shipping_threshold" NUMERIC(10,2),
    "starts_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 0,
    -- 'ALL' reads the whole basket; 'PRODUCTS' only the listings in
    -- shp_automatic_discount_products (069).
    "applies_to" TEXT NOT NULL DEFAULT 'ALL',
    -- How many matched items the basket must hold, pooled across the products.
    "minimum_quantity" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_automatic_discounts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_automatic_discounts_type_check" CHECK ("type" IN ('PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING')),
    CONSTRAINT "shp_automatic_discounts_applies_to_check" CHECK ("applies_to" IN ('ALL', 'PRODUCTS')),
    CONSTRAINT "shp_automatic_discounts_minimum_quantity_check" CHECK ("minimum_quantity" IS NULL OR "minimum_quantity" >= 1)
);

CREATE TABLE IF NOT EXISTS "shp_automatic_discount_products" (
    "discount_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,

    CONSTRAINT "shp_automatic_discount_products_pkey" PRIMARY KEY ("discount_id", "product_id"),
    CONSTRAINT "shp_automatic_discount_products_discount_id_fkey" FOREIGN KEY ("discount_id") REFERENCES "shp_automatic_discounts"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_automatic_discount_products_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "shp_products"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "shp_automatic_discount_products_product_id_idx" ON "shp_automatic_discount_products" ("product_id");

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------

-- Backs the order number generator (lib/order-number.ts) - a DB sequence
-- rather than a COUNT(*)-based scheme so concurrent checkouts can never
-- collide on the same order number.
CREATE SEQUENCE IF NOT EXISTS "shp_order_number_seq" START 1;

CREATE TABLE IF NOT EXISTS "shp_orders" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "order_number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    -- Nullable, no FK - guest orders have no member; Members module is optional
    "member_id" TEXT,

    -- Customer snapshot (captured at order time, not a live relation)
    "customer_email" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    -- The organisation the order was placed on behalf of, where the shop asks
    -- for one. A contact detail beside the name, not part of an address: it says
    -- who the customer is rather than where the parcel goes.
    "customer_organisation" TEXT,
    "customer_phone" TEXT,

    -- Addresses (ShpAddress shape)
    "shipping_address" JSONB NOT NULL,
    "billing_address" JSONB,

    -- What the customer wants the driver to know: a gate code, a side entrance,
    -- somewhere safe to leave it (046_delivery_instructions.sql). Deliberately
    -- NOT part of shipping_address: an instruction is about this delivery, not
    -- about the door, so it must not follow a saved address into next month's
    -- order. It travels - the purchase order raised against this order carries
    -- it onto the label the supplier's driver reads on a drop-ship.
    "delivery_instructions" TEXT,

    -- Financials
    "subtotal" NUMERIC(10,2) NOT NULL,
    "discount_amount" NUMERIC(10,2) NOT NULL DEFAULT 0,
    "shipping_amount" NUMERIC(10,2) NOT NULL DEFAULT 0,
    "tax_amount" NUMERIC(10,2) NOT NULL DEFAULT 0,
    "total" NUMERIC(10,2) NOT NULL,
    -- INCLUSIVE | EXCLUSIVE, snapshot of shopConfig.taxMode at order time
    "tax_mode" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'GBP',

    -- Coupon
    "coupon_id" TEXT,
    "coupon_code" TEXT,

    -- Payment
    "payment_method" TEXT NOT NULL,
    "payment_status" TEXT NOT NULL DEFAULT 'PENDING',
    "payment_reference" TEXT,
    "paid_at" TIMESTAMP(3),

    -- Shipping (snapshot - rate itself may later change or be deleted)
    "shipping_rate_id" TEXT,
    "shipping_rate_name" TEXT,

    -- What the shopper ticked at checkout, worded exactly as they saw it.
    -- A snapshot rather than a list of ids on purpose: an owner who later
    -- rewrites a statement must not be able to change what a past order
    -- appears to have agreed to. NULL on orders placed before the shop had
    -- any tickboxes, and on shops that have never switched one on.
    "agreements" JSONB,

    -- How the customer asked to be kept posted (see migration 020). Email is on
    -- by default and texting is opt-in; notify_phone is the number chosen for
    -- updates, which is not necessarily the delivery number in customer_phone.
    "notify_email" BOOLEAN NOT NULL DEFAULT true,
    "notify_sms" BOOLEAN NOT NULL DEFAULT false,
    "notify_phone" TEXT,

    -- Whether the completion email may ask for a review (065). Staff switch it
    -- off on an order that went badly; it gates {{#if hasReviewRequest}}.
    "ask_for_review" BOOLEAN NOT NULL DEFAULT true,

    -- What this order IS (052_replacement_orders.sql). 'SALE' for anything
    -- somebody bought; 'REPLACEMENT' for a part sent out to put an earlier
    -- order right, which is an order only because every parcel and every scrap
    -- of delivery tracking hangs off one. Money follows payment_status, counts
    -- follow this.
    "kind" TEXT NOT NULL DEFAULT 'SALE',
    -- The order being put right, on a replacement. NULL on every sale.
    "parent_order_id" TEXT,

    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_orders_order_number_key" UNIQUE ("order_number"),
    CONSTRAINT "shp_orders_kind_check" CHECK ("kind" IN ('SALE', 'REPLACEMENT')),
    CONSTRAINT "shp_orders_parent_order_id_fkey" FOREIGN KEY ("parent_order_id") REFERENCES "shp_orders"("id") ON DELETE SET NULL,
    CONSTRAINT "shp_orders_status_check" CHECK ("status" IN ('PENDING', 'PROCESSING', 'PREPARING', 'SHIPPED', 'COMPLETED', 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'ON_HOLD')),
    -- No closed CHECK on payment_method: module-contributed providers (via the
    -- shop.payment-providers extension point) use their own method codes, which
    -- shop can't enumerate. The payment provider registry validates the code.
    CONSTRAINT "shp_orders_payment_status_check" CHECK ("payment_status" IN ('PENDING', 'PAID', 'PARTIALLY_REFUNDED', 'REFUNDED', 'FAILED', 'AWAITING_CONFIRMATION')),
    CONSTRAINT "shp_orders_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "shp_coupons"("id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "shp_orders_status_created_at_idx" ON "shp_orders" ("status", "created_at");
CREATE INDEX IF NOT EXISTS "shp_orders_payment_status_idx" ON "shp_orders" ("payment_status");
CREATE INDEX IF NOT EXISTS "shp_orders_customer_email_idx" ON "shp_orders" ("customer_email");
-- "What has been sent out to put this order right" - the customer's order page.
-- Partial: NULL on every ordinary order, and there is no sense indexing those.
CREATE INDEX IF NOT EXISTS "shp_orders_parent_order_id_idx" ON "shp_orders" ("parent_order_id") WHERE "parent_order_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "shp_orders_kind_idx" ON "shp_orders" ("kind");
CREATE INDEX IF NOT EXISTS "shp_orders_member_id_idx" ON "shp_orders" ("member_id");
CREATE INDEX IF NOT EXISTS "shp_orders_coupon_id_idx" ON "shp_orders" ("coupon_id");

CREATE TABLE IF NOT EXISTS "shp_order_items" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "order_id" TEXT NOT NULL,
    -- Nullable, SET NULL on delete - product may later be deleted; snapshot fields below survive it
    "product_id" TEXT,
    "product_name" TEXT NOT NULL,
    "product_sku" TEXT,
    "product_type" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price" NUMERIC(10,2) NOT NULL,
    "tax_rate" NUMERIC(5,4) NOT NULL,
    "tax_amount" NUMERIC(10,2) NOT NULL,
    "total" NUMERIC(10,2) NOT NULL,
    "refunded_qty" INTEGER NOT NULL DEFAULT 0,
    "is_pre_order" BOOLEAN NOT NULL DEFAULT false,
    "pre_order_dispatch_date" TIMESTAMP(3),
    -- Normalised personalisation snapshot ({ fields: [{ label, value, href? }] })
    -- priced server-side by a shop.cart-line-resolver provider. NULL when the
    -- line carries no personalisation.
    "line_meta" JSONB,
    -- What came off this line's unit price for order size, snapshotted so the
    -- order can still say so after the catalogue has moved on
    -- (042_order_size_deduction.sql). Per unit, and already taken off
    -- "unit_price" - it is a record of what happened, never an amount to
    -- subtract again. NULL on every line that carried none.
    "order_size_deduction" NUMERIC(10,2),
    -- Whether this line may be sent back, resolved and snapshotted at checkout
    -- (043_returnable.sql). Snapshotted rather than read back off the product
    -- because the product can be deleted, and because flipping a product to
    -- non-returnable must not strip the right from orders already placed.
    "returnable" BOOLEAN NOT NULL DEFAULT true,
    -- The wording the customer is given, resolved at checkout from the LISTING
    -- (an order line's product is the hidden variation child, which never
    -- carries one) and snapshotted with the flag it explains. NULL falls back to
    -- the stock sentence in lib/returnable.ts.
    "non_returnable_note" TEXT,
    -- Whether this line's return is at the shop's discretion, resolved and
    -- snapshotted beside the flag above (045_returns_discretion.sql). false on
    -- every line placed before the column existed, which is what they were sold
    -- under.
    "returns_discretionary" BOOLEAN NOT NULL DEFAULT false,
    -- Which line of which earlier order this part is putting right
    -- (052_replacement_orders.sql). NULL on every ordinary line. A replacement
    -- is almost never the thing that was bought - nobody sends a second chair,
    -- they send the gas lift out of it - so the part needs to name the line it
    -- belongs to or the original order can never say where it went.
    "replaces_order_item_id" TEXT,
    -- The supplier's clearance code the line was actually charged under,
    -- snapshotted at checkout (061_order_item_sale_sku.sql). NULL on every
    -- ordinary line, and NULL on a sale-eligible product bought at full price -
    -- read back off the product it would drift as the sale is turned on and off.
    "sale_sku" TEXT,

    CONSTRAINT "shp_order_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shp_orders"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "shp_products"("id") ON DELETE SET NULL,
    -- SET NULL, not RESTRICT: the line pointed at cannot be deleted while its
    -- order exists, so RESTRICT would only ever block the parent order's own
    -- deletion long after the part was delivered and forgotten about.
    CONSTRAINT "shp_order_items_replaces_order_item_id_fkey" FOREIGN KEY ("replaces_order_item_id") REFERENCES "shp_order_items"("id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "shp_order_items_replaces_order_item_id_idx" ON "shp_order_items" ("replaces_order_item_id") WHERE "replaces_order_item_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "shp_order_items_order_id_idx" ON "shp_order_items" ("order_id");
CREATE INDEX IF NOT EXISTS "shp_order_items_product_id_idx" ON "shp_order_items" ("product_id");

-- ---------------------------------------------------------------------------
-- Checkout drafts (see migrations/025_checkout_drafts.sql for the full note)
--
-- An order that has not been paid for yet, and so is not an order yet. Payment
-- methods that take the money on their own site put the whole order-to-be here
-- and create the order itself only once the money is real, so an abandoned
-- checkout leaves nothing behind in the orders list. The row is deleted in the
-- same transaction that creates the order from it.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_checkout_drafts" (
    -- Not defaulted: the caller mints this, because the payment provider is
    -- told it before the row is written. It becomes the order's own id.
    "id" TEXT NOT NULL,
    "order_number" TEXT NOT NULL,
    "payment_method" TEXT NOT NULL,
    "customer_email" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    "total" NUMERIC(10,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'GBP',
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shp_checkout_drafts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_checkout_drafts_order_number_key" UNIQUE ("order_number")
);

CREATE INDEX IF NOT EXISTS "shp_checkout_drafts_expires_at_idx" ON "shp_checkout_drafts" ("expires_at");

-- ---------------------------------------------------------------------------
-- Payments that were taken and produced no order.
--
-- A draft becomes an order at settlement, on the far side of the money, so a
-- failure there leaves the shop paid for something it has no record of. This is
-- what materialiseDraftOrder writes down before re-throwing, and what the orders
-- screen shouts about. See migrations/048_stranded_payments.sql for the whole
-- story; the two are kept identical so a fresh install and an updated one land
-- in the same place.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_stranded_payments" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "draft_id" TEXT NOT NULL,
    "order_number" TEXT NOT NULL,
    "payment_method" TEXT NOT NULL,
    "customer_email" TEXT,
    "customer_name" TEXT,
    "total" NUMERIC(10,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'GBP',
    "error" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_stranded_payments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "shp_stranded_payments_draft_id_key" ON "shp_stranded_payments" ("draft_id");
CREATE INDEX IF NOT EXISTS "shp_stranded_payments_last_seen_at_idx" ON "shp_stranded_payments" ("last_seen_at");

-- ---------------------------------------------------------------------------
-- Digital downloads
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_digital_downloads" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "order_id" TEXT NOT NULL,
    "order_item_id" TEXT NOT NULL,
    "file_id" TEXT NOT NULL,
    "token" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "download_count" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_digital_downloads_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_digital_downloads_token_key" UNIQUE ("token"),
    CONSTRAINT "shp_digital_downloads_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shp_orders"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_digital_downloads_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "shp_order_items"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_digital_downloads_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "shp_digital_files"("id") ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS "shp_digital_downloads_order_id_idx" ON "shp_digital_downloads" ("order_id");

-- ---------------------------------------------------------------------------
-- Refunds
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_refunds" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "order_id" TEXT NOT NULL,
    "amount" NUMERIC(10,2) NOT NULL,
    "reason" TEXT,
    "provider_refund_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    -- What this refund was asked to cover: [{orderItemId, quantity, amount}].
    -- Intent only, so a refund stranded mid-flight can still be settled later.
    -- shp_refund_items stays the record of what was actually refunded.
    "intended_items" JSONB,
    -- The invoice that was raised without this refund on it, where one was.
    -- A refund is either credited by a credit note or taken off the invoice
    -- before it goes out, never both, and this is the record of which happened.
    -- See migration 037 for why dates cannot answer it.
    "netted_off_invoice_id" TEXT,
    -- The delivery part of the refund, tax and all, included in "amount".
    -- See migration 060.
    "shipping_amount" NUMERIC(10,2) NOT NULL DEFAULT 0,
    -- A cancellation charge kept back out of this refund, tax included. NOT
    -- part of "amount". See migration 089.
    "cancellation_charge" NUMERIC(10,2) NOT NULL DEFAULT 0,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_refunds_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_refunds_status_check" CHECK ("status" IN ('PENDING', 'COMPLETED', 'FAILED')),
    CONSTRAINT "shp_refunds_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shp_orders"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "shp_refunds_order_id_idx" ON "shp_refunds" ("order_id");
CREATE INDEX IF NOT EXISTS "shp_refunds_netted_off_invoice_id_idx" ON "shp_refunds" ("netted_off_invoice_id");

CREATE TABLE IF NOT EXISTS "shp_refund_items" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "refund_id" TEXT NOT NULL,
    "order_item_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "amount" NUMERIC(10,2) NOT NULL,

    CONSTRAINT "shp_refund_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_refund_items_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "shp_refunds"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_refund_items_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "shp_order_items"("id") ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS "shp_refund_items_refund_id_idx" ON "shp_refund_items" ("refund_id");
CREATE INDEX IF NOT EXISTS "shp_refund_items_order_item_id_idx" ON "shp_refund_items" ("order_item_id");

-- ---------------------------------------------------------------------------
-- Shipments (partial dispatch)
--
-- Same shape as the refunds pair above: a header row per dispatch event and a
-- line per order item with the quantity that went out, so an order can be part
-- shipped. Dispatched quantity is DERIVED by summing shp_shipment_items - there
-- is deliberately no dispatched_qty counter column to drift.
--
-- Also shipped as migrations/008_shipments.sql for installs that predate this
-- block; both are idempotent, so the overlap is harmless.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_shipments" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "order_id" TEXT NOT NULL,
    -- When the parcel actually left, which is not always when it was recorded.
    "shipped_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tracking_number" TEXT,
    -- The carrier's own "where is my parcel" link, so the dispatch email can
    -- offer a button rather than a number to paste somewhere. Also shipped as
    -- migrations/035_shipment_tracking_url.sql for existing installs.
    "tracking_url" TEXT,
    "carrier" TEXT,
    -- Which configured courier that name came from, where it came from the
    -- list rather than being typed in. See deliveryCouriers in lib/config.ts.
    "courier_id" TEXT,
    -- The delivery day and the window on it, as text rather than DATE/TIME on
    -- purpose: a delivery day is a day in the customer's world, and a DATE read
    -- back through Prisma is a UTC-midnight instant that prints as the day
    -- before in any timezone west of UTC. Also shipped as
    -- migrations/039_delivery_slots.sql for existing installs.
    "delivery_date" TEXT,
    "delivery_slot_start" TEXT,
    "delivery_slot_end" TEXT,
    -- Set the first time the slot email goes out, so correcting a typo on the
    -- parcel afterwards does not send it again.
    "slot_notified_at" TIMESTAMP(3),
    -- Which window that email carried, 'YYYY-MM-DD HH:MM-HH:MM'
    -- (072_slot_notified_window.sql), so a moved window is judged against what
    -- the customer read.
    "slot_notified_window" TEXT,
    -- Set once somebody has been told the tracking that was not known when the
    -- parcel went (054_tracking_notified.sql). NULL is "nobody has been told",
    -- and only a parcel that GAINS tracking it did not have ever sends one.
    "tracking_notified_at" TIMESTAMP(3),
    -- Set by staff once the courier has said they will ring the customer to
    -- rebook a failed delivery (063_courier_rearranging.sql). Cleared when the
    -- courier's stage moves on.
    "courier_rearranging_at" TIMESTAMP(3),
    -- Set by staff when the customer must contact the courier themselves to
    -- arrange the delivery (073_courier_contact.sql).
    "courier_contact_at" TIMESTAMP(3),
    -- Set once the customer is emailed about a failed attempt (063); cleared
    -- when the courier's stage moves on, so a second failure is a second email.
    "failed_notified_at" TIMESTAMP(3),
    -- Set once the customer is told this parcel (or the whole order) has
    -- arrived (085_delivered_notified.sql). Never cleared.
    "delivered_notified_at" TIMESTAMP(3),
    -- Set when staff take the parcel back to "not delivered"; a courier
    -- reading of "delivered" counts only when it is newer than this. Cleared
    -- when the tracking link changes (088_delivery_reopened.sql).
    "delivery_reopened_at" TIMESTAMP(3),
    -- The courier's consignment number, load, delivering depot and its phone,
    -- and estimated arrival (090_carrier_details.sql).
    "carrier_details" JSONB,
    -- Recorded from a supplier's tracking while the shop was set to "record
    -- only": no email that can follow from this parcel is sent (068).
    "quiet_customer_emails" BOOLEAN NOT NULL DEFAULT false,
    -- A delay the shop has reported to the customer (070_delivery_delays.sql):
    -- 'today' (running late, still trying today) or 'rebooking' (new day to
    -- follow); NULL once a new day is given. The missed day, when it was
    -- reported, and an optional sentence for the customer sit alongside.
    "delivery_delay" TEXT,
    "delivery_delayed_at" TIMESTAMP(3),
    "delivery_delayed_from" TEXT,
    "delivery_delay_note" TEXT,
    -- Why: 'ours' (held up on the shop's side) or 'missed' (the courier
    -- called and nobody could take it). NULL reads as 'ours'. Kept once the
    -- delay closes, so the new-date email still knows which it was. Also
    -- shipped as migrations/082_delivery_delay_reason.sql.
    "delivery_delay_reason" TEXT,
    -- Where the courier's own tracking says the parcel has got to, read on a
    -- schedule rather than while a customer waits. The stage is kept in the
    -- courier's own words and translated at READ time, so an owner correcting
    -- what a stage means fixes the parcels already recorded too. Also shipped
    -- as migrations/040_tracking_stages.sql for existing installs.
    "tracking_stage" TEXT,
    "tracking_stage_at" TIMESTAMP(3),
    "tracking_checked_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    -- Where the van is, while it is out with this parcel, and the courier's own
    -- sentence about how far off it is. Positions are TEXT in the courier's own
    -- digits: they are copied and handed to a map, never summed. `fixed_at` is
    -- when the VAN reported, `polled_at` when we last read one - the gap between
    -- them is what tells a customer whether the van is stopped or the feed is.
    -- Also shipped as migrations/041_delivery_live_tracking.sql.
    "tracking_client_id" TEXT,
    "tracking_route_id" TEXT,
    "crew_line" TEXT,
    "drops_away" INTEGER,
    "vehicle_lat" TEXT,
    "vehicle_lng" TEXT,
    "vehicle_heading" INTEGER,
    "vehicle_fixed_at" TIMESTAMP(3),
    "vehicle_polled_at" TIMESTAMP(3),
    -- Where the courier's van is heading, as their page gives it. Their pin
    -- rather than our address: it is what the crew is actually driving to.
    "destination_lat" TEXT,
    "destination_lng" TEXT,
    -- What a carrier's own systems know beyond the stage: the scan history in
    -- their words, the window the van is working to today, where this parcel
    -- sits on the round, and who is driving. The short code is the tail of a
    -- courier's follow-my-parcel link and is a SESSION KEY, not an identifier -
    -- it unlocks all of the above and cannot be derived from a parcel number.
    -- Also shipped as migrations/049_carrier_scan_tracking.sql.
    "tracking_short_code" TEXT,
    "tracking_events" JSONB,
    -- One delivery the courier splits into several boxes, each with its own
    -- parcel number and its own day. The courier's reference for the whole
    -- delivery, and every parcel in it with what its own tracking last said -
    -- see lib/consignment-parcels.ts. NULL until the courier has been asked;
    -- a one-box delivery holds a list of one. Also shipped as
    -- migrations/074_consignment_parcels.sql.
    "consignment_number" TEXT,
    "consignment_parcels" JSONB,
    -- Follow-my-parcel links DPD would not check when they were saved, waiting
    -- for the tracking check to put each on its box. Also shipped as
    -- migrations/078_pending_parcel_links.sql.
    "pending_parcel_links" TEXT[],
    -- The delivery day the courier's own tracking booked, which delivery_date
    -- follows until staff type a different one. Also shipped as
    -- migrations/079_courier_day.sql.
    "courier_day" TEXT,
    "delivery_window_from" TIMESTAMP(3),
    "delivery_window_to" TIMESTAMP(3),
    "stop_number" INTEGER,
    "stops_completed" INTEGER,
    "stops_total" INTEGER,
    "minutes_to_stop" INTEGER,
    "driver_name" TEXT,
    -- The courier's own "it is on a van today", where they report one at all.
    -- NULL means they do not, and the stage settings decide instead. See
    -- migrations/050_carrier_out_for_delivery.sql.
    "carrier_out_for_delivery" BOOLEAN,
    -- Proof of delivery, kept as OUR copy of the courier's image rather than a
    -- link to theirs. Also in migrations/041_delivery_live_tracking.sql.
    "signed_by" TEXT,
    "signed_at" TIMESTAMP(3),
    "signature_url" TEXT,
    "signature_key" TEXT,
    -- The courier's photograph of the delivery, beside the signature. Also in
    -- migrations/080_delivery_photo.sql.
    "delivery_photo_url" TEXT,
    "delivery_photo_key" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_shipments_delivery_date_check"
        CHECK ("delivery_date" IS NULL OR "delivery_date" ~ '^\d{4}-\d{2}-\d{2}$'),
    CONSTRAINT "shp_shipments_delivery_slot_check"
        CHECK (
            ("delivery_slot_start" IS NULL OR "delivery_slot_start" ~ '^([01]\d|2[0-3]):[0-5]\d$')
            AND ("delivery_slot_end" IS NULL OR "delivery_slot_end" ~ '^([01]\d|2[0-3]):[0-5]\d$')
        ),
    CONSTRAINT "shp_shipments_delivery_delay_check"
        CHECK (
            ("delivery_delay" IS NULL OR "delivery_delay" IN ('today', 'rebooking'))
            AND ("delivery_delayed_from" IS NULL OR "delivery_delayed_from" ~ '^\d{4}-\d{2}-\d{2}$')
        ),
    CONSTRAINT "shp_shipments_delivery_delay_reason_check"
        CHECK ("delivery_delay_reason" IS NULL OR "delivery_delay_reason" IN ('ours', 'missed')),
    CONSTRAINT "shp_shipments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_shipments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shp_orders"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "shp_shipments_order_id_idx" ON "shp_shipments" ("order_id");
CREATE INDEX IF NOT EXISTS "shp_shipments_tracking_poll_idx"
    ON "shp_shipments" ("tracking_checked_at")
    WHERE "tracking_url" IS NOT NULL AND "delivered_at" IS NULL;

-- A parcel whose only feed is a follow-my-parcel code, which the query above
-- would never see. See migrations/049_carrier_scan_tracking.sql.
CREATE INDEX IF NOT EXISTS "shp_shipments_tracking_poll_code_idx"
    ON "shp_shipments" ("tracking_checked_at")
    WHERE "tracking_short_code" IS NOT NULL AND "delivered_at" IS NULL;

-- The same poller's catch-up pass: a parcel on an order somebody completed by
-- hand, still without its proof of delivery. See
-- migrations/042_signature_catchup_index.sql.
CREATE INDEX IF NOT EXISTS "shp_shipments_signature_catchup_idx"
    ON "shp_shipments" ("tracking_checked_at")
    WHERE "tracking_url" IS NOT NULL AND "signature_url" IS NULL;

CREATE TABLE IF NOT EXISTS "shp_shipment_items" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "shipment_id" TEXT NOT NULL,
    "order_item_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "shp_shipment_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_shipment_items_quantity_check" CHECK ("quantity" > 0),
    CONSTRAINT "shp_shipment_items_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shp_shipments"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_shipment_items_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "shp_order_items"("id") ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS "shp_shipment_items_shipment_id_idx" ON "shp_shipment_items" ("shipment_id");
CREATE INDEX IF NOT EXISTS "shp_shipment_items_order_item_id_idx" ON "shp_shipment_items" ("order_item_id");

-- ---------------------------------------------------------------------------
-- Customer cancel and return requests
--
-- The third table pair in the same shape: a header row per request and a line
-- per order item with the quantity it covers. A cancel covers the whole order
-- and writes no item rows - "everything" is not a list.
--
-- A request is the asking, not the act. Approving one calls the existing cancel
-- or refund machinery; nothing here moves money or stock by itself.
--
-- Also shipped as migrations/015_order_requests.sql for installs that predate
-- this block; both are idempotent, so the overlap is harmless.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_order_requests" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "order_id" TEXT NOT NULL,
    -- Nullable for the same reason shp_orders.member_id is: an order can be a
    -- guest's, and guest orders are claimed by an account later.
    "member_id" TEXT,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    -- A code from a fixed list (lib/order-requests.ts), not free text: it is
    -- what the owner filters on. The shopper's own words go in customer_note.
    "reason" TEXT NOT NULL,
    "customer_note" TEXT,
    -- Shown to the customer with the decision. Private notes go on shp_order_notes.
    "admin_note" TEXT,
    -- What the shop keeps back for collecting the goods, entered on approval
    -- (045_returns_discretion.sql). NULL is "none recorded", not zero.
    "return_charge" NUMERIC(10,2),
    "decided_at" TIMESTAMP(3),
    -- Core User id. Plain TEXT, no FK, as shp_refunds.created_by is.
    "decided_by" TEXT,
    -- The replacement order sent out for this report, where one was
    -- (052_replacement_orders.sql). Joins the asking to the doing, so the trail
    -- reads end to end: photographs, decision, part, parcel, delivery.
    "replacement_order_id" TEXT,
    -- When the owner asked for photographs on an issue report, and what they
    -- asked to see (081_issue_reports.sql). NULL until somebody asks.
    "photos_requested_at" TIMESTAMP(3),
    "photos_request_note" TEXT,
    -- Core User id where staff raised the request on the customer's behalf;
    -- NULL where the customer raised it (081_issue_reports.sql).
    "raised_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_order_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_order_requests_type_check" CHECK ("type" IN ('CANCEL', 'RETURN', 'DAMAGE')),
    CONSTRAINT "shp_order_requests_status_check" CHECK ("status" IN ('PENDING', 'APPROVED', 'DECLINED', 'WITHDRAWN')),
    CONSTRAINT "shp_order_requests_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shp_orders"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_order_requests_replacement_order_id_fkey" FOREIGN KEY ("replacement_order_id") REFERENCES "shp_orders"("id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "shp_order_requests_order_id_idx" ON "shp_order_requests" ("order_id");
CREATE INDEX IF NOT EXISTS "shp_order_requests_member_id_idx" ON "shp_order_requests" ("member_id");
CREATE INDEX IF NOT EXISTS "shp_order_requests_status_created_at_idx" ON "shp_order_requests" ("status", "created_at");

-- One open request per order: two racing to approval would refund the same
-- lines twice. A damage report is counted separately (045_returns_discretion.sql)
-- - it refunds nothing by itself, and a second parcel arriving broken must not
-- have to wait for a return to be decided.
CREATE UNIQUE INDEX IF NOT EXISTS "shp_order_requests_one_open_idx"
    ON "shp_order_requests" ("order_id") WHERE "status" = 'PENDING' AND "type" <> 'DAMAGE';
CREATE UNIQUE INDEX IF NOT EXISTS "shp_order_requests_one_open_damage_idx"
    ON "shp_order_requests" ("order_id") WHERE "status" = 'PENDING' AND "type" = 'DAMAGE';

CREATE TABLE IF NOT EXISTS "shp_order_request_items" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "request_id" TEXT NOT NULL,
    "order_item_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    -- On a "something is missing" issue report: WHOLE or PARTS, per line
    -- (081_issue_reports.sql). NULL everywhere else.
    "missing" TEXT,

    CONSTRAINT "shp_order_request_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_order_request_items_quantity_check" CHECK ("quantity" > 0),
    CONSTRAINT "shp_order_request_items_missing_check" CHECK ("missing" IN ('WHOLE', 'PARTS')),
    CONSTRAINT "shp_order_request_items_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "shp_order_requests"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_order_request_items_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "shp_order_items"("id") ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS "shp_order_request_items_request_id_idx" ON "shp_order_request_items" ("request_id");
CREATE UNIQUE INDEX IF NOT EXISTS "shp_order_request_items_request_item_idx"
    ON "shp_order_request_items" ("request_id", "order_item_id");

-- The photographs on a damage report (045_returns_discretion.sql). Nobody
-- arranges a replacement off a sentence.
CREATE TABLE IF NOT EXISTS "shp_order_request_photos" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "request_id" TEXT NOT NULL,
    -- Core Media id. Plain TEXT, no FK, as "decided_by" is.
    "media_id" TEXT,
    -- Snapshotted beside the id so the queue needs no join into core.
    "url" TEXT NOT NULL,
    -- Core User id where staff added it from the queue; NULL where the
    -- customer sent it (081_issue_reports.sql).
    "added_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_order_request_photos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_order_request_photos_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "shp_order_requests"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "shp_order_request_photos_request_id_idx" ON "shp_order_request_photos" ("request_id");

-- ---------------------------------------------------------------------------
-- Order notes and email log
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_order_notes" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "order_id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    -- false = visible in a customer-facing email/portal
    "is_internal" BOOLEAN NOT NULL DEFAULT true,
    -- null = system-generated note
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_order_notes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_order_notes_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shp_orders"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "shp_order_notes_order_id_idx" ON "shp_order_notes" ("order_id");

CREATE TABLE IF NOT EXISTS "shp_order_emails" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "order_id" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- ORDER_CONFIRMED | STATUS_UPDATED | MANUAL | REPLY_CATCHER
    "trigger" TEXT NOT NULL,

    CONSTRAINT "shp_order_emails_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_order_emails_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shp_orders"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "shp_order_emails_order_id_idx" ON "shp_order_emails" ("order_id");

-- ---------------------------------------------------------------------------
-- Saved addresses (Members module optional - no FK, memberId is a bare string)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_saved_addresses" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "member_id" TEXT NOT NULL,
    "label" TEXT,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "address" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_saved_addresses_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "shp_saved_addresses_member_id_idx" ON "shp_saved_addresses" ("member_id");

-- ---------------------------------------------------------------------------
-- Member baskets (see 016_member_carts.sql - same table, kept here so a fresh
-- install gets it in one pass). One row per member, the whole basket in one
-- jsonb array in the shape the browser already stores. No FK on member_id, for
-- the same reason shp_saved_addresses has none.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_member_carts" (
    "member_id" TEXT NOT NULL,
    "lines" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_member_carts_pkey" PRIMARY KEY ("member_id")
);

-- ---------------------------------------------------------------------------
-- Email templates (seeded below)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_email_templates" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "trigger" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body_html" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_email_templates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_email_templates_trigger_key" UNIQUE ("trigger")
);

INSERT INTO "shp_email_templates" ("trigger", "subject", "body_html") VALUES
    ('ORDER_CONFIRMED', 'Your order {{orderNumber}} is confirmed', '<p>Hi {{customerName}},</p><p>Thanks for your order <strong>{{orderNumber}}</strong> - we''re getting it ready.</p><p>{{orderItems}}</p><p>Total: {{orderTotal}}</p>{{#if hasPreOrderItems}}<p>Pre-order notice: your order contains a pre-order item ({{preOrderItemName}}), expected to dispatch on or before {{preOrderDispatchDate}}.</p>{{/if}}<p>Shipping to: {{shippingAddress}}</p>'),
    ('STATUS_PROCESSING', 'Your order {{orderNumber}} is being processed', '<p>Hi {{customerName}},</p><p>Your order <strong>{{orderNumber}}</strong> is now being processed.</p>'),
    ('STATUS_SHIPPED', 'Your order {{orderNumber}} is on its way', '<p>Hi {{customerName}},</p><p>Your order <strong>{{orderNumber}}</strong> is on its way.</p>'),
    ('STATUS_COMPLETED', 'Your order {{orderNumber}} is complete', '<p>Hi {{customerName}},</p><p>Your order <strong>{{orderNumber}}</strong> is now complete. Thanks for shopping with us.</p>'),
    ('STATUS_CANCELLED', 'Your order {{orderNumber}} has been cancelled', '<p>Hi {{customerName}},</p><p>Your order <strong>{{orderNumber}}</strong> has been cancelled.</p>'),
    ('ADMIN_NEW_ORDER', 'New order received: {{orderNumber}}', '<p>New order <strong>{{orderNumber}}</strong> from {{customerName}} ({{customerEmail}}).</p><p>Total: {{orderTotal}}</p>'),
    ('LOW_STOCK', 'Low stock alert: {{productName}}', '<p>{{productName}} is running low on stock ({{stockCount}} remaining).</p>'),
    ('BACK_IN_STOCK', '{{productName}} is back in stock', '<p>Good news - {{productName}} is back in stock.</p><p><a href="{{productUrl}}">View product</a></p><p><a href="{{unsubscribeUrl}}">Unsubscribe from this alert</a></p>'),
    ('IMPORT_COMPLETE', 'Product import complete: {{createdCount}} created, {{updatedCount}} updated', '<p>Your product import has finished.</p><p>Created: {{createdCount}}, Updated: {{updatedCount}}, Skipped: {{skippedCount}}.</p>')
ON CONFLICT ("trigger") DO NOTHING;

-- Part-dispatch (see migrations/008_shipments.sql, which seeds the same row for
-- installs that already exist). Kept as its own statement so the block above is
-- left exactly as it was. STATUS_SHIPPED cannot cover this: it tells the
-- customer the whole order is on its way, which is a lie when three of five
-- items are still on the shelf. The {{#if}} blocks are the same
-- literal-'true' flags lib/email.ts supports, and they carry the final parcel
-- too, so one template serves every shipment.
INSERT INTO "shp_email_templates" ("trigger", "subject", "body_html") VALUES
    ('PARTIAL_SHIPPED', '{{#if hasOutstanding}}Part of your order {{orderNumber}} is on its way{{/if}}{{#if isFinalPart}}The last part of your order {{orderNumber}} is on its way{{/if}}', '<p>Hi {{customerName}},</p>{{#if hasOutstanding}}<p>Good news - part of your order <strong>{{orderNumber}}</strong> is on its way. The rest of it is still with us, and we will email you again as soon as it is dispatched.</p>{{/if}}{{#if isFinalPart}}<p>Good news - the last part of your order <strong>{{orderNumber}}</strong> is on its way. That is everything from this order now dispatched.</p>{{/if}}<p><strong>In this parcel:</strong></p><p>{{dispatchedItems}}</p>{{#if hasOutstanding}}<p><strong>Still to come:</strong></p><p>{{outstandingItems}}</p>{{/if}}{{#if hasCarrier}}<p>Sent with {{carrier}}.</p>{{/if}}{{#if hasTracking}}<p>Tracking number: {{trackingNumber}}</p>{{/if}}<p>Parcels sent separately can arrive a day or two apart, so please do not worry if they turn up at different times.</p><p>Thanks for shopping with {{shopName}}.</p>')
ON CONFLICT ("trigger") DO NOTHING;

-- ---------------------------------------------------------------------------
-- Back-in-stock subscriptions (addendum A)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_back_in_stock_subscriptions" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "product_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    -- Nullable, no FK - guest subscriptions have no member
    "member_id" TEXT,
    -- Null until notification is sent; rows are retained afterwards for reporting
    "notified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- The variation asked about, where the listing has them; null for the
    -- listing itself (086_restock_expected_date.sql).
    "variant_product_id" TEXT,

    CONSTRAINT "shp_back_in_stock_subscriptions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_back_in_stock_subscriptions_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "shp_products"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_back_in_stock_subscriptions_variant_product_id_fkey" FOREIGN KEY ("variant_product_id") REFERENCES "shp_products"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "shp_back_in_stock_subscriptions_product_id_idx" ON "shp_back_in_stock_subscriptions" ("product_id");
-- One alert per person per listing-or-variation. COALESCE so the listing-wide
-- alert (no variation) cannot be taken twice.
CREATE UNIQUE INDEX IF NOT EXISTS "shp_back_in_stock_subscriptions_target_email_key"
  ON "shp_back_in_stock_subscriptions" ("product_id", (COALESCE("variant_product_id", '')), "email");
CREATE INDEX IF NOT EXISTS "shp_back_in_stock_subscriptions_pending_idx"
  ON "shp_back_in_stock_subscriptions" ("created_at")
  WHERE "notified_at" IS NULL;

-- ---------------------------------------------------------------------------
-- CSV import jobs (addendum C)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_import_jobs" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "filename" TEXT NOT NULL,
    "total_rows" INTEGER NOT NULL DEFAULT 0,
    "processed_rows" INTEGER NOT NULL DEFAULT 0,
    "created_count" INTEGER NOT NULL DEFAULT 0,
    "updated_count" INTEGER NOT NULL DEFAULT 0,
    "skipped_count" INTEGER NOT NULL DEFAULT 0,
    -- Array of { row: number, reason: string }
    "errors" JSONB,
    -- User-defined column mapping
    "column_map" JSONB,
    "created_by" TEXT NOT NULL,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_import_jobs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_import_jobs_status_check" CHECK ("status" IN ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'))
);

CREATE INDEX IF NOT EXISTS "shp_import_jobs_created_at_idx" ON "shp_import_jobs" ("created_at");

-- ---------------------------------------------------------------------------
-- Related products, upsells, and per-product automatic exclusions (addendum D)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_related_products" (
    "product_id" TEXT NOT NULL,
    "related_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "shp_related_products_pkey" PRIMARY KEY ("product_id", "related_id"),
    CONSTRAINT "shp_related_products_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "shp_products"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_related_products_related_id_fkey" FOREIGN KEY ("related_id") REFERENCES "shp_products"("id") ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "shp_upsell_products" (
    "product_id" TEXT NOT NULL,
    "upsell_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "shp_upsell_products_pkey" PRIMARY KEY ("product_id", "upsell_id"),
    CONSTRAINT "shp_upsell_products_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "shp_products"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_upsell_products_upsell_id_fkey" FOREIGN KEY ("upsell_id") REFERENCES "shp_products"("id") ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "shp_auto_exclude_products" (
    "product_id" TEXT NOT NULL,
    "excluded_id" TEXT NOT NULL,

    CONSTRAINT "shp_auto_exclude_products_pkey" PRIMARY KEY ("product_id", "excluded_id"),
    CONSTRAINT "shp_auto_exclude_products_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "shp_products"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_auto_exclude_products_excluded_id_fkey" FOREIGN KEY ("excluded_id") REFERENCES "shp_products"("id") ON DELETE CASCADE
);

-- ---------------------------------------------------------------------------
-- Settings (singleton) - stores the whole ShpConfig blob as one JSON column,
-- same approach as SiteConfig.membersConfig/consentBannerConfig in core but
-- at module-table level (Q2 - no shopConfig column added to core SiteConfig).
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "shp_settings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "config" JSONB NOT NULL DEFAULT '{}',
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_settings_singleton" CHECK ("id" = 'singleton')
);

INSERT INTO "shp_settings" ("id") VALUES ('singleton') ON CONFLICT ("id") DO NOTHING;

-- ---------------------------------------------------------------------------
-- Master category link (forward reference - shp_categories is created above).
-- ON DELETE SET NULL: removing a category clears it as any product's master
-- rather than blocking the delete; the product keeps its other memberships.
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    ALTER TABLE "shp_products"
        ADD CONSTRAINT "shp_products_master_category_id_fkey"
        FOREIGN KEY ("master_category_id") REFERENCES "shp_categories"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "shp_products_master_category_id_idx" ON "shp_products" ("master_category_id");

-- ---------------------------------------------------------------------------
-- Invoices (see migrations/023_invoices.sql for the full reasoning). Snapshots
-- in JSONB rather than joins, numbered from a sequence so two orders completing
-- in the same second cannot share a number, one live invoice per order.
-- ---------------------------------------------------------------------------

CREATE SEQUENCE IF NOT EXISTS "shp_invoice_number_seq" START 1;

CREATE TABLE IF NOT EXISTS "shp_invoices" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "order_id" TEXT NOT NULL,
    -- Snapshot of the order's own number. The FK is there for the join, but the
    -- number is printed on the document and must survive whatever happens to the
    -- order it came from.
    "order_number" TEXT NOT NULL DEFAULT '',
    "invoice_number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ISSUED',
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tax_point_date" DATE NOT NULL,
    "due_date" DATE,
    "currency" TEXT NOT NULL,
    "currency_symbol" TEXT NOT NULL DEFAULT '',
    "tax_mode" TEXT NOT NULL,
    "subtotal" NUMERIC(10,2) NOT NULL,
    "discount_amount" NUMERIC(10,2) NOT NULL DEFAULT 0,
    "shipping_amount" NUMERIC(10,2) NOT NULL DEFAULT 0,
    "tax_amount" NUMERIC(10,2) NOT NULL DEFAULT 0,
    "total" NUMERIC(10,2) NOT NULL,
    "seller" JSONB NOT NULL DEFAULT '{}',
    "customer" JSONB NOT NULL DEFAULT '{}',
    "lines" JSONB NOT NULL DEFAULT '[]',
    "tax_breakdown" JSONB NOT NULL DEFAULT '[]',
    "wording" JSONB NOT NULL DEFAULT '{}',
    "issued_by" TEXT NOT NULL DEFAULT 'AUTO',
    "issue_trigger" TEXT,
    "created_by_user_id" TEXT,
    "sink_results" JSONB NOT NULL DEFAULT '[]',
    -- Corrections to who the document is made out to that do NOT change the
    -- party being billed - an accounts department that has moved floor. What it
    -- said before, per correction, so the trail survives the edit. See
    -- migration 036 for why the other kind of correction is not an edit at all.
    "customer_amendments" JSONB NOT NULL DEFAULT '[]',
    -- Set when this invoice has been credited in full and replaced, because the
    -- company being billed changed. It stays ISSUED - it WAS issued, and a
    -- credit note has undone it; VOID would say it never took effect and would
    -- have the books reverse the same sale twice.
    "superseded_at" TIMESTAMP(3),
    "superseded_by_invoice_id" TEXT,
    "supersede_reason" TEXT,
    "voided_at" TIMESTAMP(3),
    "void_reason" TEXT,
    -- The paid charge (a redelivery fee) this invoice is for. NULL on an order
    -- invoice. No foreign key: shp_order_charges is created further down, and
    -- a charge only ever goes with its order, whose cascade takes this row too.
    "order_charge_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_invoices_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_invoices_invoice_number_key" UNIQUE ("invoice_number"),
    CONSTRAINT "shp_invoices_status_check" CHECK ("status" IN ('ISSUED', 'VOID')),
    CONSTRAINT "shp_invoices_issued_by_check" CHECK ("issued_by" IN ('AUTO', 'MANUAL')),
    CONSTRAINT "shp_invoices_order_id_fkey"
        FOREIGN KEY ("order_id") REFERENCES "shp_orders"("id") ON DELETE CASCADE,
    -- Self-referential and ON DELETE SET NULL: the replacement's number is
    -- printed on a document that has already gone out, so losing the row must
    -- never take the paperwork's own reference with it.
    CONSTRAINT "shp_invoices_superseded_by_fkey"
        FOREIGN KEY ("superseded_by_invoice_id") REFERENCES "shp_invoices"("id") ON DELETE SET NULL
);

-- One LIVE invoice per order: a superseded one does not count, or a replacement
-- could never be inserted at all.
-- Charge invoices (a paid redelivery fee, migration 077) have their own rule.
CREATE UNIQUE INDEX IF NOT EXISTS "shp_invoices_order_live_key"
    ON "shp_invoices" ("order_id")
    WHERE "status" = 'ISSUED' AND "superseded_at" IS NULL AND "order_charge_id" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "shp_invoices_charge_live_key"
    ON "shp_invoices" ("order_charge_id")
    WHERE "status" = 'ISSUED' AND "superseded_at" IS NULL AND "order_charge_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "shp_invoices_superseded_by_idx" ON "shp_invoices" ("superseded_by_invoice_id");
CREATE INDEX IF NOT EXISTS "shp_invoices_order_id_idx" ON "shp_invoices" ("order_id");
CREATE INDEX IF NOT EXISTS "shp_invoices_issued_at_idx" ON "shp_invoices" ("issued_at" DESC);
CREATE INDEX IF NOT EXISTS "shp_invoices_tax_point_idx" ON "shp_invoices" ("tax_point_date");


-- ---------------------------------------------------------------------------
-- Credit notes
-- ---------------------------------------------------------------------------
--
-- A separate table rather than a `kind` column on shp_invoices, deliberately.
-- That table carries a partial unique index of one live invoice per order, and
-- an order can have any number of credit notes against it. Widening the index
-- to dodge that would leave every existing query on shp_invoices silently able
-- to pick up a credit note.
CREATE SEQUENCE IF NOT EXISTS "shp_credit_note_number_seq" START 1;

CREATE TABLE IF NOT EXISTS "shp_credit_notes" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "order_id" TEXT NOT NULL,
    -- Snapshots of the numbers printed on the document, copied rather than
    -- looked up, for the same reason the invoice copies them: paperwork does
    -- not go and ask the order what it is called.
    "order_number" TEXT NOT NULL DEFAULT '',
    "credit_note_number" TEXT NOT NULL,

    -- The invoice being credited. A credit note that does not name its invoice
    -- is not a credit note - it is the reference that lets anyone reading the
    -- books, or HMRC, tie the two documents together. The FK is ON DELETE SET
    -- NULL rather than CASCADE: the number stays printed on a document that has
    -- already gone out, so losing the row must not lose the credit note.
    "invoice_id" TEXT,
    "invoice_number" TEXT NOT NULL DEFAULT '',

    -- The refund that caused it. One credit note per refund, enforced below -
    -- the refund route and a retry must not raise two for the same money.
    "refund_id" TEXT,

    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- The tax point of the CREDIT, not of the sale: the day the money went
    -- back. A credit dated into the quarter the sale was in would reopen a
    -- return that has very likely already been filed.
    "tax_point_date" DATE NOT NULL,

    "currency" TEXT NOT NULL,
    "currency_symbol" TEXT NOT NULL DEFAULT '',
    "tax_mode" TEXT NOT NULL,

    -- Positive magnitudes, every one of them. The document declares its own
    -- direction in its heading, which is how a credit note is written and what
    -- a customer expects to read; a column of minus signs reads as an error.
    -- Whoever consumes it does the negating - which is exactly what the books
    -- already do for a voided invoice.
    "subtotal" NUMERIC(10,2) NOT NULL DEFAULT 0,
    "shipping_amount" NUMERIC(10,2) NOT NULL DEFAULT 0,
    "tax_amount" NUMERIC(10,2) NOT NULL DEFAULT 0,
    "total" NUMERIC(10,2) NOT NULL,

    -- Same shapes as the invoice's, so one set of document blocks draws both.
    "seller" JSONB NOT NULL DEFAULT '{}',
    "customer" JSONB NOT NULL DEFAULT '{}',
    "lines" JSONB NOT NULL DEFAULT '[]',
    "tax_breakdown" JSONB NOT NULL DEFAULT '[]',
    "wording" JSONB NOT NULL DEFAULT '{}',

    -- Why the money went back, in the words whoever refunded it typed.
    -- The cancellation charge kept back from the refund behind it, snapshotted
    -- and printed under the totals. See migration 089.
    "cancellation_charge" NUMERIC(10,2) NOT NULL DEFAULT 0,

    "reason" TEXT,

    -- AUTO for one raised off the back of a refund, MANUAL for one somebody
    -- pressed the button for.
    "issued_by" TEXT NOT NULL DEFAULT 'AUTO',
    "created_by_user_id" TEXT,

    -- What the bookkeeping sinks made of it. Same reasoning as the invoice's:
    -- a credit that quietly failed to reach the books leaves the shop paying
    -- VAT on money it handed back, and nobody notices until the return is due.
    "sink_results" JSONB NOT NULL DEFAULT '[]',

    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_credit_notes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_credit_notes_number_key" UNIQUE ("credit_note_number"),
    CONSTRAINT "shp_credit_notes_issued_by_check" CHECK ("issued_by" IN ('AUTO', 'MANUAL')),
    CONSTRAINT "shp_credit_notes_order_id_fkey"
        FOREIGN KEY ("order_id") REFERENCES "shp_orders"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_credit_notes_invoice_id_fkey"
        FOREIGN KEY ("invoice_id") REFERENCES "shp_invoices"("id") ON DELETE SET NULL,
    CONSTRAINT "shp_credit_notes_refund_id_fkey"
        FOREIGN KEY ("refund_id") REFERENCES "shp_refunds"("id") ON DELETE SET NULL
);

-- One credit note per refund, enforced in the database rather than by a read
-- followed by a write. The refund route raises one as the refund settles, and
-- the retry button on the order screen raises one for a refund that did not get
-- its own; both can genuinely be in flight at once, and two credit notes for
-- one refund is money credited twice.
CREATE UNIQUE INDEX IF NOT EXISTS "shp_credit_notes_refund_key"
    ON "shp_credit_notes" ("refund_id") WHERE "refund_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "shp_credit_notes_order_id_idx" ON "shp_credit_notes" ("order_id");
CREATE INDEX IF NOT EXISTS "shp_credit_notes_invoice_id_idx" ON "shp_credit_notes" ("invoice_id");
CREATE INDEX IF NOT EXISTS "shp_credit_notes_issued_at_idx" ON "shp_credit_notes" ("issued_at" DESC);
CREATE INDEX IF NOT EXISTS "shp_credit_notes_tax_point_idx" ON "shp_credit_notes" ("tax_point_date");

-- Failed attempts to prove a guest is the person an order is going to.
--
-- Mirror of 038_order_access_attempts.sql, which is the file existing installs
-- pick this up from. See there for why the postcode needs defending and why
-- this is keyed on the order rather than on the guesser's address.
CREATE TABLE IF NOT EXISTS "shp_order_access_attempts" (
    "order_id" TEXT NOT NULL,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shp_order_access_attempts_pkey" PRIMARY KEY ("order_id"),
    CONSTRAINT "shp_order_access_attempts_order_id_fkey"
        FOREIGN KEY ("order_id") REFERENCES "shp_orders"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "shp_order_access_attempts_updated_at_idx"
    ON "shp_order_access_attempts" ("updated_at");

-- Mirror of 059_product_slug_redirects.sql. Old product and variation addresses
-- forward permanently when a listing is renamed or removed with a redirect set.
CREATE TABLE IF NOT EXISTS "shp_product_slug_redirects" (
    "slug" TEXT NOT NULL,
    "target_slug" TEXT,
    "target_path" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "shp_product_slug_redirects_pkey" PRIMARY KEY ("slug"),
    CONSTRAINT "shp_product_slug_redirects_target_check" CHECK (
        ("target_slug" IS NOT NULL AND "target_path" IS NULL)
        OR ("target_slug" IS NULL AND "target_path" IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS "shp_product_slug_redirects_target_slug_idx"
    ON "shp_product_slug_redirects" ("target_slug")
    WHERE "target_slug" IS NOT NULL;

-- Mirror of 084_category_slug_redirects.sql. Old category addresses forward
-- permanently when a category is renamed, or removed with a redirect set.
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

-- Mirror of 064_order_charges.sql and 066_redelivery_charges.sql. A redelivery
-- fee raised on an order after a failed delivery, which the customer pays from
-- their order page, or has kept back out of their refund - with any
-- cancellation charge on top - if they cancel instead.
CREATE TABLE IF NOT EXISTS "shp_order_charges" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "order_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "net_amount" NUMERIC(10,2) NOT NULL,
    "tax_rate" NUMERIC(6,3) NOT NULL DEFAULT 0,
    "tax_amount" NUMERIC(10,2) NOT NULL DEFAULT 0,
    "total" NUMERIC(10,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "hold_order" BOOLEAN NOT NULL DEFAULT true,
    "held_from_status" TEXT,
    "payment_method" TEXT,
    "payment_reference" TEXT,
    "paid_at" TIMESTAMP(3),
    "refund_id" TEXT,
    "resolved_at" TIMESTAMP(3),
    "resolved_by" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancellation_net" NUMERIC(10,2) NOT NULL DEFAULT 0,
    "cancellation_tax" NUMERIC(10,2) NOT NULL DEFAULT 0,
    "cancellation_total" NUMERIC(10,2) NOT NULL DEFAULT 0,
    "cancellation_note" TEXT,

    CONSTRAINT "shp_order_charges_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shp_order_charges_order_id_fkey"
        FOREIGN KEY ("order_id") REFERENCES "shp_orders"("id") ON DELETE CASCADE,
    CONSTRAINT "shp_order_charges_status_check" CHECK ("status" IN ('PENDING', 'PAID', 'KEPT', 'WAIVED', 'REPLACED')),
    CONSTRAINT "shp_order_charges_total_check" CHECK ("total" > 0 AND "net_amount" > 0 AND "tax_amount" >= 0),
    CONSTRAINT "shp_order_charges_cancellation_check"
        CHECK ("cancellation_net" >= 0 AND "cancellation_tax" >= 0 AND "cancellation_total" >= 0)
);

CREATE INDEX IF NOT EXISTS "shp_order_charges_order_id_idx" ON "shp_order_charges" ("order_id");
CREATE UNIQUE INDEX IF NOT EXISTS "shp_order_charges_one_pending_key"
    ON "shp_order_charges" ("order_id") WHERE "status" = 'PENDING';
