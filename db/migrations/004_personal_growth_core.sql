-- STATUS: UNEXECUTED — NOT AUTHORIZED FOR EXECUTION
-- BATCH: 004_personal_growth_core
-- NOTE: skill_check_attempts, user_onboarding_progress, and user_onboarding_step_progress have conditional FKs to Batch 003
--       and are listed separately in 004b_conditional_catalog_attempts_progress.BLOCKED.txt.

CREATE TABLE watchlists (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(120) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_wl_owner_name (owner_user_id, name),
  CONSTRAINT fk_wl_owner_id FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE watchlist_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  watchlist_id BIGINT UNSIGNED NOT NULL,
  canonical_role_id BIGINT UNSIGNED NULL,
  canonical_skill_id BIGINT UNSIGNED NULL,
  job_posting_id BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_wli_role (watchlist_id, canonical_role_id),
  UNIQUE KEY uq_wli_skill (watchlist_id, canonical_skill_id),
  UNIQUE KEY uq_wli_job (watchlist_id, job_posting_id),
  CONSTRAINT chk_wli_single_target CHECK (
    (canonical_role_id IS NOT NULL AND canonical_skill_id IS NULL AND job_posting_id IS NULL) OR
    (canonical_role_id IS NULL AND canonical_skill_id IS NOT NULL AND job_posting_id IS NULL) OR
    (canonical_role_id IS NULL AND canonical_skill_id IS NULL AND job_posting_id IS NOT NULL)
  ),
  CONSTRAINT fk_wli_wl_id FOREIGN KEY (watchlist_id) REFERENCES watchlists (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_wli_role_id FOREIGN KEY (canonical_role_id) REFERENCES canonical_roles (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_wli_skill_id FOREIGN KEY (canonical_skill_id) REFERENCES canonical_skills (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_wli_job_id FOREIGN KEY (job_posting_id) REFERENCES job_postings (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE learner_profiles (
  user_id BIGINT UNSIGNED NOT NULL,
  headline VARCHAR(200) NULL,
  bio VARCHAR(1500) NULL,
  headline_visibility ENUM('private', 'org_reviewers', 'public_in_community') NOT NULL DEFAULT 'private',
  bio_visibility ENUM('private', 'org_reviewers', 'public_in_community') NOT NULL DEFAULT 'private',
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (user_id),
  CONSTRAINT fk_lp_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE career_goals (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  canonical_role_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(160) NOT NULL,
  current_level ENUM('explorer', 'beginner', 'intermediate', 'advanced') NULL,
  target_date DATE NULL,
  weekly_time_budget_hours TINYINT UNSIGNED NULL,
  is_primary TINYINT(1) NOT NULL DEFAULT 0,
  status ENUM('active', 'completed', 'paused', 'archived') NOT NULL DEFAULT 'active',
  active_primary_flag TINYINT GENERATED ALWAYS AS (IF(is_primary = 1 AND status = 'active', 1, NULL)) VIRTUAL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_cg_owner_active_primary (owner_user_id, active_primary_flag),
  KEY idx_cg_owner_status (owner_user_id, status),
  KEY idx_cg_owner_primary (owner_user_id, is_primary, status),
  CONSTRAINT chk_cg_budget_hours CHECK (weekly_time_budget_hours IS NULL OR (weekly_time_budget_hours >= 1 AND weekly_time_budget_hours <= 168)),
  CONSTRAINT fk_cg_owner_id FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_cg_role_id FOREIGN KEY (canonical_role_id) REFERENCES canonical_roles (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE user_skills (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  canonical_skill_id BIGINT UNSIGNED NOT NULL,
  proficiency_level ENUM('beginner', 'intermediate', 'advanced') NOT NULL DEFAULT 'beginner',
  verification_status ENUM('self_reported', 'assessed', 'verified') NOT NULL DEFAULT 'self_reported',
  last_assessed_at DATETIME(3) NULL,
  last_verified_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_us_owner_skill (owner_user_id, canonical_skill_id),
  CONSTRAINT fk_us_owner_id FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_us_skill_id FOREIGN KEY (canonical_skill_id) REFERENCES canonical_skills (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE skill_evidence (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  user_skill_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(160) NOT NULL,
  evidence_type ENUM('github', 'portfolio', 'public_demo', 'external_document') NOT NULL DEFAULT 'github',
  description VARCHAR(1000) NULL,
  evidence_url VARCHAR(500) NULL,
  completed_on DATE NULL,
  visibility ENUM('private', 'shared_scoped') NOT NULL DEFAULT 'private',
  review_status ENUM('unreviewed', 'pending_review', 'approved', 'needs_revision', 'rejected') NOT NULL DEFAULT 'unreviewed',
  status ENUM('active', 'withdrawn') NOT NULL DEFAULT 'active',
  redaction_state ENUM('active', 'redacted') NOT NULL DEFAULT 'active',
  withdrawn_at DATETIME(3) NULL,
  redacted_at DATETIME(3) NULL,
  redaction_reason VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_se_owner_skill (owner_user_id, user_skill_id, status),
  KEY idx_se_review_status (review_status, status),
  CONSTRAINT chk_se_url_redaction CHECK (
    (redaction_state = 'active' AND redacted_at IS NULL AND evidence_url IS NOT NULL AND (evidence_url LIKE 'https://%' OR evidence_url LIKE 'http://%'))
    OR (redaction_state = 'redacted' AND redacted_at IS NOT NULL AND evidence_url IS NULL AND status = 'withdrawn')
  ),
  CONSTRAINT fk_se_owner_id FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_se_user_skill_id FOREIGN KEY (user_skill_id) REFERENCES user_skills (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE skill_evidence_reviews (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  skill_evidence_id BIGINT UNSIGNED NOT NULL,
  user_skill_id BIGINT UNSIGNED NOT NULL,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  reviewer_user_id BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NOT NULL,
  evidence_url_snapshot VARCHAR(500) NULL,
  -- Snapshot redaction rules are not defined yet.
  snapshot_redacted_at DATETIME(3) NULL,
  assessment_outcome ENUM('approved', 'needs_revision', 'rejected') NOT NULL,
  reviewer_comment VARCHAR(1000) NULL,
  reviewed_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_ser_evidence (skill_evidence_id, reviewed_at),
  KEY idx_ser_skill (user_skill_id, assessment_outcome),
  KEY idx_ser_org_reviewer (organization_id, reviewer_user_id, reviewed_at),
  CONSTRAINT chk_ser_no_self_verify CHECK (reviewer_user_id <> owner_user_id),
  CONSTRAINT fk_ser_evidence_id FOREIGN KEY (skill_evidence_id) REFERENCES skill_evidence (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ser_user_skill_id FOREIGN KEY (user_skill_id) REFERENCES user_skills (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ser_owner_id FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ser_reviewer_id FOREIGN KEY (reviewer_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ser_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE membership_scoped_shares (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  skill_evidence_id BIGINT UNSIGNED NOT NULL,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  org_membership_id BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NOT NULL,
  share_status ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
  shared_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  revoked_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_mss_org_status (organization_id, share_status, skill_evidence_id),
  KEY idx_mss_membership (org_membership_id, share_status),
  CONSTRAINT fk_mss_evidence_id FOREIGN KEY (skill_evidence_id) REFERENCES skill_evidence (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_mss_owner_id FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_mss_membership_id FOREIGN KEY (org_membership_id) REFERENCES org_memberships (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_mss_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE roadmaps (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  career_goal_id BIGINT UNSIGNED NULL,
  title VARCHAR(160) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_rm_owner (owner_user_id, updated_at),
  CONSTRAINT fk_rm_owner_id FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_rm_goal_id FOREIGN KEY (career_goal_id) REFERENCES career_goals (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE roadmap_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  roadmap_id BIGINT UNSIGNED NOT NULL,
  canonical_skill_id BIGINT UNSIGNED NULL,
  title VARCHAR(200) NOT NULL,
  item_order SMALLINT UNSIGNED NOT NULL,
  priority ENUM('low', 'medium', 'high') NOT NULL DEFAULT 'medium',
  due_date DATE NULL,
  status ENUM('not_started', 'in_progress', 'blocked', 'completed', 'skipped') NOT NULL DEFAULT 'not_started',
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_rmi_roadmap_order (roadmap_id, item_order),
  CONSTRAINT fk_rmi_roadmap_id FOREIGN KEY (roadmap_id) REFERENCES roadmaps (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_rmi_skill_id FOREIGN KEY (canonical_skill_id) REFERENCES canonical_skills (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE learning_journals (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(180) NOT NULL,
  body MEDIUMTEXT NOT NULL,
  is_private TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_lj_owner_created (owner_user_id, created_at),
  CONSTRAINT fk_lj_owner_id FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE consent_records (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  grantee_user_id BIGINT UNSIGNED NOT NULL,
  learning_journal_id BIGINT UNSIGNED NULL,
  org_scope_id BIGINT UNSIGNED NULL,
  purpose_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  status ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
  granted_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  revoked_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_con_owner_status (owner_user_id, status),
  KEY idx_con_grantee_journal (grantee_user_id, learning_journal_id, status),
  KEY idx_con_owner_org (owner_user_id, org_scope_id, status),
  CONSTRAINT fk_con_owner_id FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_con_grantee_id FOREIGN KEY (grantee_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_con_journal_id FOREIGN KEY (learning_journal_id) REFERENCES learning_journals (id) ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT fk_con_org_scope FOREIGN KEY (org_scope_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE user_contextual_dismissals (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  context_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  dismissed_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ucd_user_ctx (user_id, context_key),
  CONSTRAINT fk_ucd_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
