-- A product's or category's web address can never go dead without a redirect.
-- Products first; categories (the same net over 084's table) at the bottom.
--
-- 059 gave old product addresses somewhere to forward to, but only the paths
-- that remembered to write a row did: an admin rename, a variation child's
-- slug rebuild, and a single delete where the owner filled in the optional
-- redirect box. Everything else - a bulk delete, a single delete with the box
-- left blank, a listing-merge script deleting the absorbed parents, a hand SQL
-- slug edit - left a 404 behind, query string and all. On a live install that
-- came to hundreds of product addresses Google could no longer reach.
--
-- So the database now does it, whichever path made the change:
--
--   rename   (AFTER UPDATE OF slug) old -> new, chains flattened exactly as
--            recordProductSlugRedirect does (rows that pointed at the old slug
--            now point at the new one).
--   delete   (BEFORE DELETE) the deleted slug gets a row unless it already has
--            one: an explicit choice written first by the app or by a script
--            (a merge pointing at the surviving listing) always wins. With no
--            row, the target is shp_product_default_redirect() below. Rows that
--            pointed AT the deleted slug are repointed to wherever it now goes,
--            so a chain never ends on a dead address.
--   claim    (AFTER INSERT, and the rename above) a live product taking a slug
--            drops any redirect row held on it. The product page checks for a
--            redirect BEFORE it looks for the product, so a row left on a live
--            slug would forward that product's own visitors away from it
--            (renaming B back to A used to leave exactly that: an A -> A row).
--
-- Why BEFORE DELETE and not AFTER: a variations parent's delete cascades its
-- svr_variants rows away, and the foreign-key cascade runs ahead of any AFTER
-- row trigger, so by then nothing says which products were its children or
-- that a child had a parent at all. Before the delete both are still there.
-- The parent's trigger hands each child the parent's own target (one hop, not
-- child -> dead parent -> category). A child deleted on its own forwards to
-- its parent's live page. If a parent and child go in one statement in either
-- order the result is the same: the child row written first is repointed when
-- the parent's turn comes.
--
-- TRUNCATE (backup restore) fires no row triggers. A restore's INSERTs do fire
-- the claim trigger, which only ever removes a row sitting on a live product's
-- slug - a row that was shadowing that product anyway.
--
-- Idempotent: functions are replaced, triggers dropped and recreated.

-- Where a product's old address should go when nothing better was chosen.
--   1. A variation child whose parent still exists: the parent's slug.
--   2. The product's master category page, else its first category, at the
--      storefront's own address for it (/shop/categories/<slug>).
--   3. The shop's front page.
-- Called by the delete trigger and by the admin, which shows the owner this
-- target in the delete dialog before they confirm, so there is one rule.
CREATE OR REPLACE FUNCTION shp_product_default_redirect(p_product_id TEXT, OUT target_slug TEXT, OUT target_path TEXT)
AS $$
DECLARE
  cat_slug TEXT;
BEGIN
  target_slug := NULL;
  target_path := NULL;

  -- svr_variants belongs to shop-variations, which a shop need not have.
  IF to_regclass('svr_variants') IS NOT NULL THEN
    EXECUTE 'SELECT p."slug" FROM "svr_variants" v JOIN "shp_products" p ON p."id" = v."product_id"
             WHERE v."child_product_id" = $1 AND p."id" <> $1 LIMIT 1'
      INTO target_slug USING p_product_id;
    IF target_slug IS NOT NULL THEN RETURN; END IF;
  END IF;

  SELECT c."slug" INTO cat_slug
  FROM "shp_products" p JOIN "shp_categories" c ON c."id" = p."master_category_id"
  WHERE p."id" = p_product_id;

  IF cat_slug IS NULL THEN
    SELECT c."slug" INTO cat_slug
    FROM "shp_product_categories" pc JOIN "shp_categories" c ON c."id" = pc."category_id"
    WHERE pc."product_id" = p_product_id
    ORDER BY c."position", c."slug"
    LIMIT 1;
  END IF;

  IF cat_slug IS NOT NULL THEN
    target_path := '/shop/categories/' || cat_slug;
  ELSE
    target_path := '/shop';
  END IF;
END
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION shp_products_redirect_on_delete() RETURNS trigger AS $$
DECLARE
  t_slug TEXT;
  t_path TEXT;
BEGIN
  SELECT r."target_slug", r."target_path" INTO t_slug, t_path
  FROM "shp_product_slug_redirects" r WHERE r."slug" = OLD."slug";

  IF NOT FOUND THEN
    SELECT d.target_slug, d.target_path INTO t_slug, t_path FROM shp_product_default_redirect(OLD."id") d;
    INSERT INTO "shp_product_slug_redirects" ("slug", "target_slug", "target_path")
    VALUES (OLD."slug", t_slug, t_path)
    ON CONFLICT ("slug") DO NOTHING;
  END IF;

  -- Anything forwarding to this address now forwards to where it goes.
  UPDATE "shp_product_slug_redirects"
  SET "target_slug" = t_slug, "target_path" = t_path
  WHERE "target_slug" = OLD."slug" AND "slug" <> OLD."slug";
  -- The one loop that repoint can make: the target forwarding to itself.
  IF t_slug IS NOT NULL THEN
    DELETE FROM "shp_product_slug_redirects" WHERE "slug" = t_slug AND "target_slug" = t_slug;
  END IF;

  -- A parent's variation children go with it (the svr_variants cascade); each
  -- gets the parent's target unless something already chose one for it.
  IF to_regclass('svr_variants') IS NOT NULL THEN
    EXECUTE 'INSERT INTO "shp_product_slug_redirects" ("slug", "target_slug", "target_path")
             SELECT c."slug", $1, $2
             FROM "svr_variants" v JOIN "shp_products" c ON c."id" = v."child_product_id"
             WHERE v."product_id" = $3 AND c."id" <> $3 AND c."slug" IS DISTINCT FROM $1
             ON CONFLICT ("slug") DO NOTHING'
      USING t_slug, t_path, OLD."id";
  END IF;

  RETURN OLD;
END
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION shp_products_redirect_on_slug_change() RETURNS trigger AS $$
BEGIN
  IF NEW."slug" IS NOT DISTINCT FROM OLD."slug" THEN
    RETURN NEW;
  END IF;

  UPDATE "shp_product_slug_redirects"
  SET "target_slug" = NEW."slug", "target_path" = NULL
  WHERE "target_slug" = OLD."slug";

  -- 'tmpslug-<id>' is the placeholder shop-variations parks children on while
  -- it reshuffles their slugs (child-identity.ts). The repoint above still runs
  -- so old -> placeholder becomes old -> final; only a row FROM the
  -- placeholder, an address nobody ever saw, is not worth keeping.
  IF OLD."slug" NOT LIKE 'tmpslug-%' THEN
    INSERT INTO "shp_product_slug_redirects" ("slug", "target_slug", "target_path")
    VALUES (OLD."slug", NEW."slug", NULL)
    ON CONFLICT ("slug") DO UPDATE
    SET "target_slug" = EXCLUDED."target_slug", "target_path" = NULL;
  END IF;

  DELETE FROM "shp_product_slug_redirects" WHERE "slug" = NEW."slug";
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION shp_products_claim_redirected_slug() RETURNS trigger AS $$
BEGIN
  DELETE FROM "shp_product_slug_redirects" WHERE "slug" = NEW."slug";
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS shp_products_redirect_on_delete ON "shp_products";
CREATE TRIGGER shp_products_redirect_on_delete
  BEFORE DELETE ON "shp_products"
  FOR EACH ROW EXECUTE FUNCTION shp_products_redirect_on_delete();

DROP TRIGGER IF EXISTS shp_products_redirect_on_slug_change ON "shp_products";
CREATE TRIGGER shp_products_redirect_on_slug_change
  AFTER UPDATE OF "slug" ON "shp_products"
  FOR EACH ROW EXECUTE FUNCTION shp_products_redirect_on_slug_change();

DROP TRIGGER IF EXISTS shp_products_claim_redirected_slug ON "shp_products";
CREATE TRIGGER shp_products_claim_redirected_slug
  AFTER INSERT ON "shp_products"
  FOR EACH ROW EXECUTE FUNCTION shp_products_claim_redirected_slug();

-- Rows already sitting on a live product's slug (a product recreated on an old
-- address, or the A -> A left by renaming back) forward that product's own
-- visitors away from it. Clear them; a live product is its own best target.
DELETE FROM "shp_product_slug_redirects" r
USING "shp_products" p
WHERE p."slug" = r."slug";

-- And the self-loops, should any exist without a live product behind them.
DELETE FROM "shp_product_slug_redirects" WHERE "target_slug" = "slug";

-- =============================================================================
-- Categories: the same net over shp_category_slug_redirects (084).
--
-- The admin's delete forwarded only when the owner typed a target, and a
-- category retired by a script or by hand SQL got no row at all, so its old
-- address answered "not found" until somebody remembered to write one.
--
--   rename  (AFTER UPDATE OF slug) old -> new, chains flattened and any row on
--           the new slug dropped, exactly as recordCategorySlugRedirect does.
--   delete  (BEFORE DELETE) unless a row already exists for the slug, forward
--           to the parent category's page, or /shop for a top-level one. Rows
--           pointing at the deleted slug are repointed to where it goes.
--   claim   (AFTER INSERT) a new category on a retired slug drops the row.
--           The category page looks the category up before the redirect, so a
--           stale row never shadowed anything; this only keeps the table true.
--
-- BEFORE DELETE for the same reason as products: deleting a category cascades
-- its whole sub-tree (parent_id ON DELETE CASCADE), the cascade runs ahead of
-- any AFTER row trigger, and by the time a sub-category's AFTER trigger fired
-- its parent would be gone, with no row yet to say where the parent went. The
-- doomed category's trigger instead hands every descendant its own target (one
-- hop, never sub-category -> dead parent -> grandparent), and each descendant's
-- own trigger then finds its row already written and leaves it.
-- =============================================================================

CREATE OR REPLACE FUNCTION shp_categories_redirect_on_delete() RETURNS trigger AS $$
DECLARE
  t_slug TEXT;
  t_path TEXT;
BEGIN
  SELECT r."target_slug", r."target_path" INTO t_slug, t_path
  FROM "shp_category_slug_redirects" r WHERE r."slug" = OLD."slug";

  IF NOT FOUND THEN
    SELECT p."slug" INTO t_slug
    FROM "shp_categories" p
    WHERE p."id" = OLD."parent_id" AND p."id" <> OLD."id";
    IF t_slug IS NULL THEN
      t_path := '/shop';
    END IF;
    INSERT INTO "shp_category_slug_redirects" ("slug", "target_slug", "target_path")
    VALUES (OLD."slug", t_slug, t_path)
    ON CONFLICT ("slug") DO NOTHING;
  END IF;

  UPDATE "shp_category_slug_redirects"
  SET "target_slug" = t_slug, "target_path" = t_path
  WHERE "target_slug" = OLD."slug" AND "slug" <> OLD."slug";
  IF t_slug IS NOT NULL THEN
    DELETE FROM "shp_category_slug_redirects" WHERE "slug" = t_slug AND "target_slug" = t_slug;
  END IF;

  -- The sub-tree goes with it; every descendant follows this category's target
  -- unless something already chose one for it.
  WITH RECURSIVE tree AS (
    SELECT c."id", c."slug" FROM "shp_categories" c WHERE c."parent_id" = OLD."id" AND c."id" <> OLD."id"
    UNION
    SELECT c."id", c."slug" FROM "shp_categories" c JOIN tree t ON c."parent_id" = t."id"
  )
  INSERT INTO "shp_category_slug_redirects" ("slug", "target_slug", "target_path")
  SELECT tree."slug", t_slug, t_path FROM tree
  WHERE tree."slug" IS DISTINCT FROM t_slug
  ON CONFLICT ("slug") DO NOTHING;

  RETURN OLD;
END
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION shp_categories_redirect_on_slug_change() RETURNS trigger AS $$
BEGIN
  IF NEW."slug" IS NOT DISTINCT FROM OLD."slug" THEN
    RETURN NEW;
  END IF;

  UPDATE "shp_category_slug_redirects"
  SET "target_slug" = NEW."slug", "target_path" = NULL
  WHERE "target_slug" = OLD."slug";

  INSERT INTO "shp_category_slug_redirects" ("slug", "target_slug", "target_path")
  VALUES (OLD."slug", NEW."slug", NULL)
  ON CONFLICT ("slug") DO UPDATE
  SET "target_slug" = EXCLUDED."target_slug", "target_path" = NULL;

  DELETE FROM "shp_category_slug_redirects" WHERE "slug" = NEW."slug";
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION shp_categories_claim_redirected_slug() RETURNS trigger AS $$
BEGIN
  DELETE FROM "shp_category_slug_redirects" WHERE "slug" = NEW."slug";
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS shp_categories_redirect_on_delete ON "shp_categories";
CREATE TRIGGER shp_categories_redirect_on_delete
  BEFORE DELETE ON "shp_categories"
  FOR EACH ROW EXECUTE FUNCTION shp_categories_redirect_on_delete();

DROP TRIGGER IF EXISTS shp_categories_redirect_on_slug_change ON "shp_categories";
CREATE TRIGGER shp_categories_redirect_on_slug_change
  AFTER UPDATE OF "slug" ON "shp_categories"
  FOR EACH ROW EXECUTE FUNCTION shp_categories_redirect_on_slug_change();

DROP TRIGGER IF EXISTS shp_categories_claim_redirected_slug ON "shp_categories";
CREATE TRIGGER shp_categories_claim_redirected_slug
  AFTER INSERT ON "shp_categories"
  FOR EACH ROW EXECUTE FUNCTION shp_categories_claim_redirected_slug();

DELETE FROM "shp_category_slug_redirects" r
USING "shp_categories" c
WHERE c."slug" = r."slug";

DELETE FROM "shp_category_slug_redirects" WHERE "target_slug" = "slug";
