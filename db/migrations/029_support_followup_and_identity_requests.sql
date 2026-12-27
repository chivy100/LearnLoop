-- BATCH: 029_support_followup_and_identity_requests (forward-only, additive)

-- What staff write for each other is kept apart from what the sender reads. Earlier reasons stay where
-- they are: the sender could already read them, and none of them becomes visible to anyone new.
ALTER TABLE case_status_history
  ADD COLUMN internal_note VARCHAR(500) NULL AFTER reason_text;

-- A sender step is kept to the day. updated_at still carried its exact time.
UPDATE case_status_history SET updated_at = created_at WHERE actor_role_label = 'learner';

-- Staff ask for a sender's identity here. The approval itself is still issued outside the application.
CREATE TABLE support_identity_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  support_case_id BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NOT NULL,
  requested_by_user_id BIGINT UNSIGNED NOT NULL,
  reason_text VARCHAR(500) NOT NULL,
  declined_by_user_id BIGINT UNSIGNED NULL,
  decline_reason VARCHAR(500) NULL,
  declined_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_sir_case (support_case_id, id),
  CONSTRAINT chk_sir_declined CHECK ((declined_at IS NULL) = (declined_by_user_id IS NULL)),
  CONSTRAINT fk_sir_case_id FOREIGN KEY (support_case_id) REFERENCES support_cases (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_sir_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_sir_requester_id FOREIGN KEY (requested_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_sir_decliner_id FOREIGN KEY (declined_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
