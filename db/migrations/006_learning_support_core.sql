-- STATUS: UNEXECUTED — NOT AUTHORIZED FOR EXECUTION
-- BATCH: 006_learning_support_core

CREATE TABLE learning_pulses (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NULL,
  cohort_id BIGINT UNSIGNED NULL,
  confidence_score TINYINT UNSIGNED NOT NULL,
  difficulty_level TINYINT UNSIGNED NOT NULL,
  notes VARCHAR(1000) NULL,
  submitted_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_lpul_org_coh_time_user (organization_id, cohort_id, submitted_at, user_id),
  KEY idx_lpul_user_time (user_id, submitted_at),
  CONSTRAINT chk_lpul_scores CHECK (confidence_score BETWEEN 1 AND 5 AND difficulty_level BETWEEN 1 AND 5),
  CONSTRAINT fk_lpul_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_lpul_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_lpul_cohort_id FOREIGN KEY (cohort_id) REFERENCES cohorts (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE feedback_submissions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  organization_id BIGINT UNSIGNED NULL,
  cohort_id BIGINT UNSIGNED NULL,
  study_group_id BIGINT UNSIGNED NULL,
  target_recipient_user_id BIGINT UNSIGNED NULL,
  audience_scope ENUM('public_in_group', 'private_to_recipient', 'anonymous_mode') NOT NULL,
  topic VARCHAR(160) NOT NULL,
  body TEXT NOT NULL,
  display_period_bucket VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_fs_public_id (public_id),
  KEY idx_fs_org_coh_created (organization_id, cohort_id, created_at),
  KEY idx_fs_recipient_created (target_recipient_user_id, created_at),
  CONSTRAINT chk_fs_scope_target CHECK (
    (audience_scope = 'public_in_group' AND study_group_id IS NOT NULL AND target_recipient_user_id IS NULL)
    OR (audience_scope IN ('private_to_recipient', 'anonymous_mode') AND target_recipient_user_id IS NOT NULL)
  ),
  CONSTRAINT fk_fs_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_fs_cohort_id FOREIGN KEY (cohort_id) REFERENCES cohorts (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_fs_group_id FOREIGN KEY (study_group_id) REFERENCES study_groups (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_fs_recipient_id FOREIGN KEY (target_recipient_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE feedback_restricted_linkages (
  feedback_id BIGINT UNSIGNED NOT NULL,
  sender_user_id BIGINT UNSIGNED NULL,
  linkage_status ENUM('active', 'unlinked') NOT NULL DEFAULT 'active',
  -- [CONDITIONAL_Q5_LEGAL_TTL_OPEN]: Unlink fields populated only after approved Legal TTL & case closure
  unlinked_at DATETIME(3) NULL,
  unlink_reason_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (feedback_id),
  KEY idx_frl_sender_status (sender_user_id, linkage_status, feedback_id),
  CONSTRAINT chk_frl_state CHECK (
    (linkage_status = 'active' AND sender_user_id IS NOT NULL AND unlinked_at IS NULL) OR
    (linkage_status = 'unlinked' AND sender_user_id IS NULL AND unlinked_at IS NOT NULL)
  ),
  CONSTRAINT fk_frl_feedback_id FOREIGN KEY (feedback_id) REFERENCES feedback_submissions (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_frl_sender_id FOREIGN KEY (sender_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE support_cases (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  case_ref VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  feedback_id BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NULL,
  assigned_handler_user_id BIGINT UNSIGNED NULL,
  status ENUM('received', 'classified', 'assigned', 'in_progress', 'responded', 'verified', 'rejected', 'closed') NOT NULL DEFAULT 'received',
  sender_rating TINYINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_scase_ref (case_ref),
  UNIQUE KEY uq_scase_feedback (feedback_id),
  KEY idx_scase_org_status_handler (organization_id, status, assigned_handler_user_id),
  CONSTRAINT chk_scase_rating CHECK (sender_rating IS NULL OR (sender_rating >= 1 AND sender_rating <= 5)),
  CONSTRAINT fk_scase_feedback_id FOREIGN KEY (feedback_id) REFERENCES feedback_submissions (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_scase_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_scase_handler_id FOREIGN KEY (assigned_handler_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE case_status_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  support_case_id BIGINT UNSIGNED NOT NULL,
  from_status ENUM('received', 'classified', 'assigned', 'in_progress', 'responded', 'verified', 'rejected', 'closed') NULL,
  to_status ENUM('received', 'classified', 'assigned', 'in_progress', 'responded', 'verified', 'rejected', 'closed') NOT NULL,
  changed_by_user_id BIGINT UNSIGNED NULL,
  actor_role_label VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  reason_text VARCHAR(500) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_csh_case_created (support_case_id, created_at),
  CONSTRAINT fk_csh_case_id FOREIGN KEY (support_case_id) REFERENCES support_cases (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_csh_actor_id FOREIGN KEY (changed_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE case_responses (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  support_case_id BIGINT UNSIGNED NOT NULL,
  responder_type ENUM('handler', 'sender_masked') NOT NULL,
  responder_user_id BIGINT UNSIGNED NULL,
  body TEXT NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_cresp_case_created (support_case_id, created_at),
  CONSTRAINT fk_cresp_case_id FOREIGN KEY (support_case_id) REFERENCES support_cases (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_cresp_responder_id FOREIGN KEY (responder_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
