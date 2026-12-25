-- BATCH: 021_two_approvals_and_reviews (forward-only, additive)
-- Every approval of a platform role is its own record; a grant needs two of them.
-- Suspending a platform role and resigning are separate from suspending an account.
-- D6: a proposal with no known author needs two recorded reviews.
-- D3: a report has a severity, an owner and a time it was escalated, so it cannot be quietly forgotten.

ALTER TABLE platform_role_grants
  MODIFY COLUMN status ENUM('active', 'revoked', 'suspended') NOT NULL DEFAULT 'active';

ALTER TABLE platform_role_requests
  MODIFY COLUMN action ENUM('grant', 'revoke', 'suspend', 'resign') NOT NULL,
  DROP CHECK chk_prr_not_self;

ALTER TABLE platform_role_requests
  ADD CONSTRAINT chk_prr_self CHECK ((action = 'resign') = (target_user_id = requested_by_user_id));

CREATE TABLE platform_role_request_approvals (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  request_id BIGINT UNSIGNED NOT NULL,
  approver_user_id BIGINT UNSIGNED NULL,
  operator_ref VARCHAR(200) NULL,
  decision ENUM('approve', 'reject', 'recuse') NOT NULL,
  decided_at DATETIME(3) NOT NULL,
  operator_flag TINYINT GENERATED ALWAYS AS (CASE WHEN operator_ref IS NULL THEN NULL ELSE 1 END) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_prra_person (request_id, approver_user_id),
  UNIQUE KEY uq_prra_operator (request_id, operator_flag),
  CONSTRAINT fk_prra_request FOREIGN KEY (request_id) REFERENCES platform_role_requests (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_prra_approver FOREIGN KEY (approver_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_prra_one_source CHECK ((approver_user_id IS NULL) <> (operator_ref IS NULL))
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE account_security_incidents (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  incident_ref VARCHAR(100) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  opened_by_user_id BIGINT UNSIGNED NOT NULL,
  opened_at DATETIME(3) NOT NULL,
  reviewed_by_user_id BIGINT UNSIGNED NULL,
  operator_ref VARCHAR(200) NULL,
  review_note VARCHAR(500) NULL,
  reviewed_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_asi_public_id (public_id),
  KEY idx_asi_waiting (reviewed_at, opened_at),
  CONSTRAINT fk_asi_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_asi_opener FOREIGN KEY (opened_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_asi_reviewer FOREIGN KEY (reviewed_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_asi_reviewer CHECK (reviewed_by_user_id IS NULL OR (reviewed_by_user_id <> opened_by_user_id AND reviewed_by_user_id <> user_id))
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE proposal_reviews (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  improvement_proposal_id BIGINT UNSIGNED NOT NULL,
  reviewer_user_id BIGINT UNSIGNED NOT NULL,
  decision ENUM('approve', 'reject', 'recuse') NOT NULL,
  reason VARCHAR(500) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_pr_reviewer (improvement_proposal_id, reviewer_user_id),
  CONSTRAINT fk_prv_proposal FOREIGN KEY (improvement_proposal_id) REFERENCES improvement_proposals (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_prv_reviewer FOREIGN KEY (reviewer_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE content_reports
  ADD COLUMN severity ENUM('normal', 'high') NOT NULL DEFAULT 'normal' AFTER reason_detail,
  ADD COLUMN assigned_to_user_id BIGINT UNSIGNED NULL,
  ADD COLUMN assigned_at DATETIME(3) NULL,
  ADD COLUMN escalated_at DATETIME(3) NULL,
  ADD KEY idx_cre_waiting (status, severity, created_at),
  ADD CONSTRAINT fk_cre_assignee FOREIGN KEY (assigned_to_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- An escalated report is not changed again until it is handled, so its last change is when it was escalated.
UPDATE content_reports SET escalated_at = updated_at WHERE status = 'escalated' AND escalated_at IS NULL;
