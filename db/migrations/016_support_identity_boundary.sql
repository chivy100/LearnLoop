-- BATCH: 016_support_identity_boundary (forward-only)
-- Privileged routines and grants are applied by db/provision/04_support_identity_boundary.sql.

ALTER TABLE support_exceptional_approvals
  ADD COLUMN feedback_id BIGINT UNSIGNED NULL,
  ADD COLUMN approver_label VARCHAR(80) NULL,
  ADD COLUMN revoked_at DATETIME(3) NULL,
  ADD COLUMN revoked_reason_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD COLUMN notice_policy ENUM('notify', 'defer') NOT NULL DEFAULT 'notify',
  ADD COLUMN defer_reason VARCHAR(500) NULL,
  ADD COLUMN follow_up_at DATETIME(3) NULL;

CREATE TABLE feedback_sender_refs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  feedback_id BIGINT UNSIGNED NOT NULL,
  sender_ref BINARY(32) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_fsr_feedback (feedback_id),
  KEY idx_fsr_sender (sender_ref, feedback_id),
  CONSTRAINT fk_fsr_feedback_id FOREIGN KEY (feedback_id) REFERENCES feedback_submissions (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE support_identity_disclosures (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  approval_id BIGINT UNSIGNED NOT NULL,
  support_case_id BIGINT UNSIGNED NOT NULL,
  actor_user_id BIGINT UNSIGNED NOT NULL,
  reason_text VARCHAR(500) NOT NULL,
  disclosed_at DATETIME(3) NOT NULL,
  sender_visible_at DATETIME(3) NULL,
  follow_up_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sid_approval (approval_id),
  KEY idx_sid_case (support_case_id, sender_visible_at),
  CONSTRAINT fk_sid_approval_id FOREIGN KEY (approval_id) REFERENCES support_exceptional_approvals (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_sid_case_id FOREIGN KEY (support_case_id) REFERENCES support_cases (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_sid_actor_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
