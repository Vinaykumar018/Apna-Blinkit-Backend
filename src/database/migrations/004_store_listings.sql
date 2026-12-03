-- Store listings: one pack size (variant) offered at one store or hub, with that
-- store's price (docs 01_BUSINESS_OPERATIONS/02_CATALOGUE_AND_INVENTORY_OPERATIONS §3).
-- Money is integer paise (docs 03_DATABASE_DESIGN §1).

CREATE TABLE store_listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE RESTRICT,
  variant_id UUID NOT NULL REFERENCES product_variants (id) ON DELETE RESTRICT,
  price_paise INTEGER NOT NULL CHECK (price_paise > 0),
  -- Printed MRP where the item has one; the selling price may not exceed it.
  mrp_paise INTEGER CHECK (mrp_paise > 0),
  -- tracked: availability follows stock counts (hubs, Phase 2 inventory).
  -- untracked: the store marks items available or out of stock by hand.
  stock_mode VARCHAR(10) NOT NULL DEFAULT 'untracked' CHECK (stock_mode IN ('tracked', 'untracked')),
  -- Out of stock / temporarily unavailable, set by the store or admin.
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  -- Switched off = the store no longer sells it.
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, variant_id),
  CONSTRAINT store_listings_price_within_mrp CHECK (mrp_paise IS NULL OR price_paise <= mrp_paise)
);
-- docs §6: "active store listings by store/category".
CREATE INDEX store_listings_store_idx ON store_listings (store_id) WHERE is_active;
CREATE INDEX store_listings_variant_idx ON store_listings (variant_id);
CREATE TRIGGER store_listings_updated_at BEFORE UPDATE ON store_listings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
