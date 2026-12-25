-- CANDIDATE ONLY: not present in db/migrations/manifest.json and not executable by the current migration CLI.
-- Purpose: persist the immutable preview payload digest used by idempotent retries.
-- Existing rows remain NULL because historical CSV bytes cannot be reconstructed; such rows must not be replayed as if verified.
ALTER TABLE import_batches
  MODIFY COLUMN status ENUM('created', 'uploaded', 'mapped', 'validated', 'confirmed', 'committed', 'cancelled', 'failed') NOT NULL DEFAULT 'created',
  ADD COLUMN payload_fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER idempotency_key,
  ADD COLUMN payload_fingerprint_version TINYINT UNSIGNED NULL AFTER payload_fingerprint,
  ADD CONSTRAINT chk_ib_payload_fingerprint_pair CHECK (
    (payload_fingerprint IS NULL AND payload_fingerprint_version IS NULL)
    OR (payload_fingerprint IS NOT NULL AND payload_fingerprint_version IS NOT NULL AND payload_fingerprint_version = 1)
  );
