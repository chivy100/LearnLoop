-- Selected V1 conditional schema for progress tracking and improvement proposals.
-- This migration does not create Batch 003 catalog tables, P3 scheduled snapshots,
-- or the P5 composition ledger. Catalog references persist as stable keys/versions.

-- Parent composite keys make organization scoping enforceable by proposal/snapshot FKs.
ALTER TABLE programs
  ADD UNIQUE KEY uq_programs_organization_id (organization_id, id);

ALTER TABLE cohorts
  ADD UNIQUE KEY uq_cohorts_organization_id (organization_id, id),
  ADD KEY idx_cohorts_organization_program (organization_id, program_id);

ALTER TABLE cohorts
  ADD CONSTRAINT fk_cohorts_organization_program
    FOREIGN KEY (organization_id, program_id)
    REFERENCES programs (organization_id, id)
    ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE skill_check_attempts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  user_skill_id BIGINT UNSIGNED NOT NULL,
  skill_check_code VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  skill_check_version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  idempotency_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NULL,
  score_pct TINYINT UNSIGNED NOT NULL,
  passed TINYINT(1) NOT NULL,
  submitted_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_sca_owner_idem (owner_user_id, idempotency_key),
  KEY idx_sca_user_skill (user_skill_id, submitted_at),
  CONSTRAINT chk_sca_score_pct CHECK (score_pct <= 100),
  CONSTRAINT chk_sca_passed_boolean CHECK (passed IN (0, 1)),
  CONSTRAINT fk_sca_owner_id FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_sca_user_skill_id FOREIGN KEY (user_skill_id) REFERENCES user_skills (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE user_onboarding_progress (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  program_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  latest_completed_version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
  dismissed_major_version INT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_uop_user_prog (user_id, program_key),
  CONSTRAINT fk_uop_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE user_onboarding_step_progress (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_onboarding_progress_id BIGINT UNSIGNED NOT NULL,
  program_version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  step_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  status ENUM('completed', 'skipped') NOT NULL,
  completed_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_uosp_prog_version_step (user_onboarding_progress_id, program_version, step_key),
  CONSTRAINT fk_uosp_progress_id FOREIGN KEY (user_onboarding_progress_id) REFERENCES user_onboarding_progress (id) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE aggregate_snapshots (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  program_id BIGINT UNSIGNED NULL,
  cohort_id BIGINT UNSIGNED NULL,
  report_catalogue_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  period_bucket_key VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  distinct_contributors_count INT UNSIGNED NOT NULL,
  suppression_state ENUM('visible', 'primary_suppressed', 'complementary_suppressed') NOT NULL,
  metrics_payload_json JSON NULL,
  computed_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ags_org_id (organization_id, id),
  UNIQUE KEY uq_ags_org_cohort_id (organization_id, cohort_id, id),
  KEY idx_ags_org_cat_period (organization_id, report_catalogue_code, period_bucket_key, computed_at),
  KEY idx_ags_org_program (organization_id, program_id),
  KEY idx_ags_org_cohort (organization_id, cohort_id),
  CONSTRAINT chk_ags_suppression_guard CHECK (
    (suppression_state = 'visible' AND distinct_contributors_count >= 10 AND metrics_payload_json IS NOT NULL) OR
    (suppression_state IN ('primary_suppressed', 'complementary_suppressed') AND metrics_payload_json IS NULL)
  ),
  CONSTRAINT fk_ags_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ags_org_program FOREIGN KEY (organization_id, program_id) REFERENCES programs (organization_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ags_org_cohort FOREIGN KEY (organization_id, cohort_id) REFERENCES cohorts (organization_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE improvement_proposals (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  cohort_id BIGINT UNSIGNED NULL,
  aggregate_snapshot_id BIGINT UNSIGNED NULL,
  owner_user_id BIGINT UNSIGNED NULL,
  title VARCHAR(200) NOT NULL,
  problem_summary VARCHAR(2000) NOT NULL,
  evidence_summary VARCHAR(2000) NOT NULL,
  status ENUM('draft', 'under_review', 'approved', 'rejected', 'deferred', 'in_progress', 'implemented', 'outcome_reviewed') NOT NULL DEFAULT 'draft',
  decision_reason VARCHAR(500) NULL,
  implementation_note VARCHAR(1500) NULL,
  outcome_summary VARCHAR(1500) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ip_org_id (organization_id, id),
  KEY idx_ip_org_status (organization_id, status, created_at),
  KEY idx_ip_org_cohort (organization_id, cohort_id),
  KEY idx_ip_org_snapshot (organization_id, aggregate_snapshot_id),
  KEY idx_ip_owner (owner_user_id),
  CONSTRAINT chk_ip_lifecycle_notes CHECK (
    (status NOT IN ('rejected', 'deferred') OR decision_reason IS NOT NULL)
    AND (status NOT IN ('implemented', 'outcome_reviewed') OR implementation_note IS NOT NULL)
    AND (status <> 'outcome_reviewed' OR outcome_summary IS NOT NULL)
  ),
  CONSTRAINT fk_ip_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ip_org_cohort FOREIGN KEY (organization_id, cohort_id) REFERENCES cohorts (organization_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ip_org_snapshot FOREIGN KEY (organization_id, aggregate_snapshot_id) REFERENCES aggregate_snapshots (organization_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ip_org_cohort_snapshot FOREIGN KEY (organization_id, cohort_id, aggregate_snapshot_id) REFERENCES aggregate_snapshots (organization_id, cohort_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ip_owner_id FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE proposal_updates (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  improvement_proposal_id BIGINT UNSIGNED NOT NULL,
  author_user_id BIGINT UNSIGNED NOT NULL,
  previous_status ENUM('draft', 'under_review', 'approved', 'rejected', 'deferred', 'in_progress', 'implemented', 'outcome_reviewed') NULL,
  new_status ENUM('draft', 'under_review', 'approved', 'rejected', 'deferred', 'in_progress', 'implemented', 'outcome_reviewed') NOT NULL,
  note_text VARCHAR(1500) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_pu_proposal_created (improvement_proposal_id, created_at),
  KEY idx_pu_author (author_user_id),
  CONSTRAINT fk_pu_proposal_id FOREIGN KEY (improvement_proposal_id) REFERENCES improvement_proposals (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_pu_author_id FOREIGN KEY (author_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE you_said_we_did_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  cohort_id BIGINT UNSIGNED NULL,
  improvement_proposal_id BIGINT UNSIGNED NULL,
  summary_headline VARCHAR(200) NOT NULL,
  status ENUM('received', 'under_review', 'action_taken', 'not_implemented') NOT NULL DEFAULT 'received',
  action_or_reason VARCHAR(2000) NULL,
  published_by_user_id BIGINT UNSIGNED NOT NULL,
  updated_by_user_id BIGINT UNSIGNED NULL,
  published_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_yswd_org_coh_pub (organization_id, cohort_id, published_at),
  KEY idx_yswd_org_status_pub (organization_id, status, published_at),
  KEY idx_yswd_org_proposal (organization_id, improvement_proposal_id),
  KEY idx_yswd_published_by (published_by_user_id),
  KEY idx_yswd_updated_by (updated_by_user_id),
  CONSTRAINT chk_yswd_action_reason CHECK (
    status IN ('received', 'under_review') OR action_or_reason IS NOT NULL
  ),
  CONSTRAINT fk_yswd_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_yswd_org_cohort FOREIGN KEY (organization_id, cohort_id) REFERENCES cohorts (organization_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_yswd_org_proposal FOREIGN KEY (organization_id, improvement_proposal_id) REFERENCES improvement_proposals (organization_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_yswd_pub_by FOREIGN KEY (published_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_yswd_upd_by FOREIGN KEY (updated_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
