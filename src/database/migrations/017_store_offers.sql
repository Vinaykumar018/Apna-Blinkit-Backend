-- Store offers / promotions created by vendors for all products or selected listings.
-- Fixed-amount discounts and minimum order amounts use integer paise (₹1 = 100 paise).

CREATE TABLE store_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  discount_type VARCHAR(20) NOT NULL CHECK (discount_type IN ('percentage', 'fixed_amount')),
  discount_value INTEGER NOT NULL CHECK (discount_value > 0),
  applies_to VARCHAR(20) NOT NULL DEFAULT 'all_products'
    CHECK (applies_to IN ('all_products', 'selected_products')),
  min_order_paise INTEGER CHECK (min_order_paise IS NULL OR min_order_paise >= 0),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users (id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT store_offers_percent_range CHECK (
    discount_type <> 'percentage' OR (discount_value >= 1 AND discount_value <= 100)
  ),
  CONSTRAINT store_offers_window_valid CHECK (ends_at > starts_at)
);

CREATE INDEX store_offers_store_idx ON store_offers (store_id, starts_at, ends_at);

CREATE TRIGGER store_offers_updated_at BEFORE UPDATE ON store_offers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE store_offer_listings (
  offer_id UUID NOT NULL REFERENCES store_offers (id) ON DELETE CASCADE,
  listing_id UUID NOT NULL REFERENCES store_listings (id) ON DELETE CASCADE,
  PRIMARY KEY (offer_id, listing_id)
);

CREATE INDEX store_offer_listings_listing_idx ON store_offer_listings (listing_id);

-- Express-only tables; keep hosted DB roles out by default.
ALTER TABLE store_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_offer_listings ENABLE ROW LEVEL SECURITY;
