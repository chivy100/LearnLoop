-- Adds the persistence required to govern market data sources.
-- Existing records remain nullable for newly introduced evidence fields; never invent licensing evidence.
ALTER TABLE data_sources
  ADD COLUMN publisher_owner VARCHAR(200) NULL AFTER name,
  ADD COLUMN reference_url VARCHAR(2048) NULL AFTER publisher_owner,
  ADD COLUMN evidence_reference_url VARCHAR(2048) NULL AFTER reference_url,
  ADD COLUMN tos_data_rights_notes TEXT NULL AFTER tos_legal_basis,
  MODIFY COLUMN status ENUM('candidate', 'verified_active', 'hidden', 'archived', 'rejected') NOT NULL DEFAULT 'candidate';
