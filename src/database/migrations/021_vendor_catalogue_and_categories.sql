-- Phase 3 vendor catalogue, custom store categories, listing photos, and missing-product requests.

ALTER TABLE store_listings
  ADD COLUMN IF NOT EXISTS photo_keys JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS vendor_product_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id UUID NOT NULL REFERENCES vendors (id) ON DELETE CASCADE,
  store_id UUID REFERENCES stores (id) ON DELETE SET NULL,
  product_name VARCHAR(160) NOT NULL,
  pack_size VARCHAR(80),
  category_name VARCHAR(120),
  notes TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  admin_note TEXT,
  requested_by_user_id UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS vendor_product_requests_vendor_idx
  ON vendor_product_requests (vendor_id, created_at DESC);

DROP TRIGGER IF EXISTS vendor_product_requests_updated_at ON vendor_product_requests;
CREATE TRIGGER vendor_product_requests_updated_at BEFORE UPDATE ON vendor_product_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS store_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  name VARCHAR(60) NOT NULL,
  created_by_user_id UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS store_categories_unique_name_idx
  ON store_categories (store_id, LOWER(name));
