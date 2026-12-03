-- Central product master (decision D-022: admin owns canonical product data).
-- A product describes the item; a variant is one pack size of it. Prices and
-- stock never live here: they belong to store listings (docs 01_BUSINESS_OPERATIONS
-- /02_CATALOGUE_AND_INVENTORY_OPERATIONS §1, "Never store one global stock quantity").

-- ---------------------------------------------------------------- products
CREATE TABLE products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES categories (id) ON DELETE RESTRICT,
  name VARCHAR(160) NOT NULL,
  slug VARCHAR(180) NOT NULL UNIQUE,
  brand VARCHAR(100),
  description TEXT,
  -- Other names customers search with, e.g. "doodh" for milk.
  search_aliases TEXT[] NOT NULL DEFAULT '{}',
  -- Tax class. Stored only once verified; nothing is calculated from it yet.
  hsn_code VARCHAR(8) CHECK (hsn_code ~ '^[0-9]{4,8}$'),
  -- Items that need an age check or similar before sale.
  is_restricted BOOLEAN NOT NULL DEFAULT FALSE,
  -- New products start switched off; going live needs an active variant.
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID REFERENCES users (id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX products_category_idx ON products (category_id) WHERE is_active;
CREATE INDEX products_name_idx ON products (LOWER(name));
CREATE TRIGGER products_updated_at BEFORE UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- variants
-- One sellable pack: "500 g", "1 L", "6 pieces". Orders copy these details
-- at placement (docs 03_DATABASE_DESIGN §5), so editing a variant never
-- changes past orders.
CREATE TABLE product_variants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products (id) ON DELETE RESTRICT,
  name VARCHAR(80) NOT NULL,
  sku VARCHAR(40) NOT NULL UNIQUE,
  barcode VARCHAR(32) UNIQUE,
  base_unit VARCHAR(10) NOT NULL
    CHECK (base_unit IN ('g', 'kg', 'ml', 'l', 'piece', 'pack', 'dozen', 'bunch')),
  unit_quantity NUMERIC(10, 3) NOT NULL CHECK (unit_quantity > 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, name)
);
CREATE INDEX product_variants_product_idx ON product_variants (product_id);
CREATE TRIGGER product_variants_updated_at BEFORE UPDATE ON product_variants
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
