-- Store multi-step delivery partner onboarding details (address, KYC documents,
-- bank payout details, and submission/rejection metadata).

ALTER TABLE delivery_partners
  ADD COLUMN IF NOT EXISTS address_line TEXT,
  ADD COLUMN IF NOT EXISTS city VARCHAR(100),
  ADD COLUMN IF NOT EXISTS pincode VARCHAR(10),
  ADD COLUMN IF NOT EXISTS profile_photo_key TEXT,
  ADD COLUMN IF NOT EXISTS identity_doc_key TEXT,
  ADD COLUMN IF NOT EXISTS licence_doc_key TEXT,
  ADD COLUMN IF NOT EXISTS rc_doc_key TEXT,
  ADD COLUMN IF NOT EXISTS bank_account_holder VARCHAR(120),
  ADD COLUMN IF NOT EXISTS bank_account_number VARCHAR(20),
  ADD COLUMN IF NOT EXISTS ifsc_code VARCHAR(15),
  ADD COLUMN IF NOT EXISTS bank_name VARCHAR(120),
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
