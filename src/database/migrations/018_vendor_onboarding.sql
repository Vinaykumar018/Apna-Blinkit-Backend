-- Store 3-step vendor onboarding application details (store profile, photos,
-- KYC documents, bank payout details, and submission/rejection metadata).

ALTER TABLE vendors
  ADD COLUMN IF NOT EXISTS category_name VARCHAR(120),
  ADD COLUMN IF NOT EXISTS address_line TEXT,
  ADD COLUMN IF NOT EXISTS location_coords VARCHAR(80),
  ADD COLUMN IF NOT EXISTS store_photo_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS aadhaar_doc_key TEXT,
  ADD COLUMN IF NOT EXISTS business_proof_key TEXT,
  ADD COLUMN IF NOT EXISTS bank_account_number VARCHAR(20),
  ADD COLUMN IF NOT EXISTS ifsc_code VARCHAR(15),
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
