-- STATUS: UNEXECUTED — NOT AUTHORIZED FOR EXECUTION
-- BATCH: 002_market_sources_taxonomy

CREATE TABLE data_sources (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  source_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(200) NOT NULL,
  source_kind ENUM('real', 'synthetic') NOT NULL,
  geography_default ENUM('vn_onsite_hybrid', 'vn_eligible_remote', 'international_labeled') NOT NULL,
  tos_legal_basis VARCHAR(500) NOT NULL,
  rubric_score_json JSON NULL,
  status ENUM('candidate', 'verified_active', 'hidden', 'archived') NOT NULL DEFAULT 'candidate',
  created_by_user_id BIGINT UNSIGNED NOT NULL,
  verified_by_user_id BIGINT UNSIGNED NULL,
  verified_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ds_source_key (source_key),
  KEY idx_ds_status_kind (status, source_kind),
  CONSTRAINT fk_ds_created_by FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ds_verified_by FOREIGN KEY (verified_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE canonical_roles (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(150) NOT NULL,
  domain_track ENUM('software_engineering', 'ai_data', 'cloud_infrastructure', 'cybersecurity_conditional', 'qa_conditional') NOT NULL,
  status ENUM('active', 'deprecated') NOT NULL DEFAULT 'active',
  replaced_by_role_id BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_cr_code (code),
  KEY idx_cr_track_status (domain_track, status),
  CONSTRAINT fk_cr_replaced_by FOREIGN KEY (replaced_by_role_id) REFERENCES canonical_roles (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE canonical_skills (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(150) NOT NULL,
  category VARCHAR(80) NULL,
  status ENUM('active', 'deprecated') NOT NULL DEFAULT 'active',
  replaced_by_skill_id BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_cs_code (code),
  KEY idx_cs_status_name (status, name(120)),
  CONSTRAINT fk_cs_replaced_by FOREIGN KEY (replaced_by_skill_id) REFERENCES canonical_skills (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE skill_aliases (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  canonical_skill_id BIGINT UNSIGNED NOT NULL,
  alias_normalized VARCHAR(150) NOT NULL,
  alias_display VARCHAR(150) NOT NULL,
  created_by_user_id BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_sa_alias_norm (alias_normalized),
  KEY idx_sa_skill_id (canonical_skill_id),
  CONSTRAINT fk_sa_skill_id FOREIGN KEY (canonical_skill_id) REFERENCES canonical_skills (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_sa_created_by FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE role_skill_requirements (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  canonical_role_id BIGINT UNSIGNED NOT NULL,
  canonical_skill_id BIGINT UNSIGNED NOT NULL,
  importance_tier ENUM('core_required', 'nice_to_have') NOT NULL DEFAULT 'core_required',
  weight_pct DECIMAL(5, 2) NOT NULL DEFAULT 1.00,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_rsr_role_skill (canonical_role_id, canonical_skill_id),
  KEY idx_rsr_skill (canonical_skill_id, importance_tier),
  CONSTRAINT chk_rsr_weight CHECK (weight_pct >= 0.00 AND weight_pct <= 100.00),
  CONSTRAINT fk_rsr_role_id FOREIGN KEY (canonical_role_id) REFERENCES canonical_roles (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_rsr_skill_id FOREIGN KEY (canonical_skill_id) REFERENCES canonical_skills (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE taxonomy_proposals (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  proposal_kind ENUM('alias_to_skill', 'new_skill', 'new_role') NOT NULL,
  proposed_term VARCHAR(150) NOT NULL,
  target_skill_id BIGINT UNSIGNED NULL,
  target_role_id BIGINT UNSIGNED NULL,
  origin_type ENUM('manual', 'import', 'ai_uc_01') NOT NULL,
  ai_confidence DECIMAL(4, 3) NULL,
  status ENUM('pending_human_review', 'approved', 'rejected') NOT NULL DEFAULT 'pending_human_review',
  proposed_by_user_id BIGINT UNSIGNED NULL,
  reviewed_by_user_id BIGINT UNSIGNED NULL,
  review_note VARCHAR(500) NULL,
  reviewed_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_tp_status_created (status, created_at),
  CONSTRAINT fk_tp_target_skill FOREIGN KEY (target_skill_id) REFERENCES canonical_skills (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_tp_target_role FOREIGN KEY (target_role_id) REFERENCES canonical_roles (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_tp_proposed_by FOREIGN KEY (proposed_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_tp_reviewed_by FOREIGN KEY (reviewed_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE import_batches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  data_source_id BIGINT UNSIGNED NOT NULL,
  uploaded_by_user_id BIGINT UNSIGNED NOT NULL,
  idempotency_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  original_filename VARCHAR(255) NOT NULL,
  file_size_bytes INT UNSIGNED NOT NULL,
  row_count INT UNSIGNED NOT NULL DEFAULT 0,
  valid_row_count INT UNSIGNED NOT NULL DEFAULT 0,
  error_row_count INT UNSIGNED NOT NULL DEFAULT 0,
  status ENUM('uploaded', 'mapped', 'validated', 'confirmed', 'committed', 'cancelled', 'failed') NOT NULL DEFAULT 'uploaded',
  column_mapping_json JSON NULL,
  committed_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ib_idempotency (idempotency_key),
  KEY idx_ib_source_status (data_source_id, status, created_at),
  CONSTRAINT fk_ib_source_id FOREIGN KEY (data_source_id) REFERENCES data_sources (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ib_uploaded_by FOREIGN KEY (uploaded_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE import_rows (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  import_batch_id BIGINT UNSIGNED NOT NULL,
  `row_number` INT UNSIGNED NOT NULL,
  raw_row_json JSON NOT NULL,
  validation_status ENUM('pending', 'valid', 'invalid', 'duplicate_skipped', 'committed') NOT NULL DEFAULT 'pending',
  error_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  error_message VARCHAR(500) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ir_batch_row (import_batch_id, `row_number`),
  KEY idx_ir_batch_status (import_batch_id, validation_status),
  CONSTRAINT fk_ir_batch_id FOREIGN KEY (import_batch_id) REFERENCES import_batches (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE job_postings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  data_source_id BIGINT UNSIGNED NOT NULL,
  import_batch_id BIGINT UNSIGNED NULL,
  external_record_id VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  title VARCHAR(255) NOT NULL,
  company_name VARCHAR(200) NULL,
  canonical_role_id BIGINT UNSIGNED NULL,
  career_level ENUM('intern', 'fresher', 'junior', 'mid', 'senior', 'lead_other', 'unspecified') NOT NULL DEFAULT 'unspecified',
  geography_scope ENUM('vn_onsite_hybrid', 'vn_eligible_remote', 'international_labeled') NOT NULL,
  location_label VARCHAR(120) NULL,
  salary_min DECIMAL(14, 2) NULL,
  salary_max DECIMAL(14, 2) NULL,
  currency_code CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NULL,
  description_summary VARCHAR(2000) NULL,
  source_url VARCHAR(500) NULL,
  collected_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  source_published_at DATETIME(3) NULL,
  source_updated_at DATETIME(3) NULL,
  freshness_status ENUM('known', 'unknown') NOT NULL DEFAULT 'unknown',
  dedup_fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  fingerprint_version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_jp_source_ext (data_source_id, external_record_id),
  KEY idx_jp_geo_fresh_coll (geography_scope, freshness_status, collected_at),
  KEY idx_jp_role_level_active (canonical_role_id, career_level, is_active, collected_at),
  KEY idx_jp_source_coll (data_source_id, collected_at),
  KEY idx_jp_dedup (dedup_fingerprint, fingerprint_version),
  CONSTRAINT chk_jp_salary_range CHECK (salary_max IS NULL OR salary_min IS NULL OR salary_max >= salary_min),
  CONSTRAINT fk_jp_source_id FOREIGN KEY (data_source_id) REFERENCES data_sources (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_jp_batch_id FOREIGN KEY (import_batch_id) REFERENCES import_batches (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_jp_role_id FOREIGN KEY (canonical_role_id) REFERENCES canonical_roles (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE job_posting_skills (
  job_posting_id BIGINT UNSIGNED NOT NULL,
  canonical_skill_id BIGINT UNSIGNED NOT NULL,
  extraction_source ENUM('import', 'manual', 'taxonomy_approved') NOT NULL DEFAULT 'import',
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (job_posting_id, canonical_skill_id),
  KEY idx_jps_skill_job (canonical_skill_id, job_posting_id),
  CONSTRAINT fk_jps_job_id FOREIGN KEY (job_posting_id) REFERENCES job_postings (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_jps_skill_id FOREIGN KEY (canonical_skill_id) REFERENCES canonical_skills (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE market_reports (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  canonical_role_id BIGINT UNSIGNED NULL,
  geography_scope ENUM('vn_onsite_hybrid', 'vn_eligible_remote', 'international_labeled', 'all_v1_separated') NOT NULL,
  period_start_date DATE NOT NULL,
  period_end_date DATE NOT NULL,
  sample_size INT UNSIGNED NOT NULL,
  freshness_unknown_count INT UNSIGNED NOT NULL DEFAULT 0,
  provenance_summary VARCHAR(1000) NOT NULL,
  metrics_snapshot_json JSON NOT NULL,
  ai_interpretation_text TEXT NULL,
  generated_by_user_id BIGINT UNSIGNED NULL,
  generated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_mrp_public_id (public_id),
  KEY idx_mrp_role_geo_gen (canonical_role_id, geography_scope, generated_at),
  CONSTRAINT chk_mrp_period CHECK (period_end_date >= period_start_date),
  CONSTRAINT fk_mrp_role_id FOREIGN KEY (canonical_role_id) REFERENCES canonical_roles (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_mrp_gen_by FOREIGN KEY (generated_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE market_report_sources (
  market_report_id BIGINT UNSIGNED NOT NULL,
  data_source_id BIGINT UNSIGNED NOT NULL,
  record_count_contributed INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (market_report_id, data_source_id),
  KEY idx_mrs_source (data_source_id, market_report_id),
  CONSTRAINT fk_mrs_report_id FOREIGN KEY (market_report_id) REFERENCES market_reports (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_mrs_source_id FOREIGN KEY (data_source_id) REFERENCES data_sources (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
