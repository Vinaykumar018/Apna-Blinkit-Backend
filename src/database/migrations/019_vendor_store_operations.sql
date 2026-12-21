-- Phase 1 vendor store management: category, description, town,
-- delivery radius, temporary close flag/reason, and uploaded store photos.

ALTER TABLE stores
  ADD COLUMN IF NOT EXISTS category_name VARCHAR(120),
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS town VARCHAR(120),
  ADD COLUMN IF NOT EXISTS delivery_radius_km NUMERIC(5, 2) NOT NULL DEFAULT 5.0
    CHECK (delivery_radius_km > 0 AND delivery_radius_km <= 50),
  ADD COLUMN IF NOT EXISTS temporarily_closed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS temporary_close_reason TEXT,
  ADD COLUMN IF NOT EXISTS photo_keys JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Backfill store category and photos from linked vendor onboarding data when unset.
UPDATE stores s
SET
  category_name = COALESCE(s.category_name, v.category_name),
  photo_keys = CASE
    WHEN s.photo_keys = '[]'::jsonb
      AND jsonb_array_length(COALESCE(v.store_photo_keys, '[]'::jsonb)) > 0
      THEN v.store_photo_keys
    ELSE s.photo_keys
  END
FROM vendors v
WHERE s.vendor_id = v.id;
