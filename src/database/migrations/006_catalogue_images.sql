-- Pictures for the catalogue. The files live in object storage (Supabase
-- Storage, behind src/services/storage); the database keeps only each file's
-- key in the bucket, so the storage host can change without touching rows.

-- ---------------------------------------------------------------- product images
-- A product can have several pictures. They are shown in sort_order; the first
-- one is the main picture used in lists.
CREATE TABLE product_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products (id) ON DELETE RESTRICT,
  storage_key TEXT NOT NULL UNIQUE,
  content_type VARCHAR(40) NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX product_images_product_idx ON product_images (product_id, sort_order);

-- ---------------------------------------------------------------- category image
-- One picture per category (or none).
ALTER TABLE categories ADD COLUMN image_key TEXT;
