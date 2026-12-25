-- BATCH: 015_support_exceptional_approvals (forward-only; hash-only single-use approvals)

CREATE TABLE support_exceptional_approvals (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  approval_ref_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  support_case_id BIGINT UNSIGNED NOT NULL,
  case_ref CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  actor_user_id BIGINT UNSIGNED NOT NULL,
  target_type VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  action_code VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  consumed_at DATETIME(3) NULL,
  consumed_request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_sea_ref_hash (approval_ref_sha256),
  KEY idx_sea_case_actor (support_case_id, actor_user_id, consumed_at),
  KEY idx_sea_expires (expires_at),
  CONSTRAINT chk_sea_sha256_hex CHECK (REGEXP_LIKE(approval_ref_sha256, '^[0-9a-f]{64}$', 'c')),
  CONSTRAINT chk_sea_consumed_req CHECK (consumed_at IS NULL OR consumed_request_id IS NOT NULL),
  CONSTRAINT fk_sea_case_id FOREIGN KEY (support_case_id) REFERENCES support_cases (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_sea_actor_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
