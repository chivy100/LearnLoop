-- BATCH: 026_account_closure_requests (forward-only, additive)
-- Closing someone else's account takes two Platform Admins: one asks, another confirms.

CREATE TABLE account_closure_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  target_user_id BIGINT UNSIGNED NOT NULL,
  requested_by_user_id BIGINT UNSIGNED NOT NULL,
  reason VARCHAR(500) NOT NULL,
  successors_json JSON NOT NULL,
  status ENUM('pending', 'approved', 'rejected', 'cancelled') NOT NULL DEFAULT 'pending',
  decided_by_user_id BIGINT UNSIGNED NULL,
  requested_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  decided_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  pending_flag TINYINT GENERATED ALWAYS AS (CASE WHEN status = 'pending' THEN 1 ELSE NULL END) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_acr_public_id (public_id),
  UNIQUE KEY uq_acr_pending (target_user_id, pending_flag),
  KEY idx_acr_status (status, expires_at),
  KEY idx_acr_requester (requested_by_user_id),
  KEY idx_acr_decider (decided_by_user_id),
  CONSTRAINT fk_acr_target FOREIGN KEY (target_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_acr_requester FOREIGN KEY (requested_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_acr_decider FOREIGN KEY (decided_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_acr_not_self CHECK (target_user_id <> requested_by_user_id),
  CONSTRAINT chk_acr_two_people CHECK (status = 'cancelled' OR decided_by_user_id IS NULL OR decided_by_user_id <> requested_by_user_id)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- incident_ref now holds the number the system gives; a number from another tool is kept apart and is optional.
ALTER TABLE account_security_incidents
  ADD COLUMN external_ref VARCHAR(100) NULL AFTER incident_ref;

-- The number of an outside identity check is optional as well.
ALTER TABLE platform_role_requests
  MODIFY COLUMN evidence_ref VARCHAR(200) NULL;

-- The owner is told by email when the password of the account was changed.
ALTER TABLE email_outbox
  MODIFY COLUMN mail_kind ENUM('email_verification', 'password_reset', 'password_changed') NOT NULL;
