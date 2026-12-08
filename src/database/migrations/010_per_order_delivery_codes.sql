-- Store per-checkout delivery-code material without keeping the readable code in the database.
-- Existing tasks retain static mode so in-flight development deliveries remain readable.
ALTER TABLE delivery_tasks
  ADD COLUMN otp_mode VARCHAR(12) NOT NULL DEFAULT 'static'
    CHECK (otp_mode IN ('per_order', 'static', 'disabled')),
  ADD COLUMN otp_code_nonce BYTEA,
  ADD COLUMN otp_code_hash BYTEA,
  ADD CONSTRAINT delivery_tasks_code_material_matches_mode CHECK (
    (otp_mode = 'per_order' AND octet_length(otp_code_nonce) = 32 AND octet_length(otp_code_hash) = 32)
    OR (otp_mode IN ('static', 'disabled') AND otp_code_nonce IS NULL AND otp_code_hash IS NULL)
  );
