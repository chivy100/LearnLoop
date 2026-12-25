-- Goal: no sender identity, direct or inferred, readable by the application)
-- BATCH: 017_support_sender_unlinkability (forward-only)
-- Schema only. db/provision/05_support_sender_unlinkability.sql (admin-run) moves existing data:
-- originals go to the archive tables, which have no application grant.

-- Sender-originated events: no actor, no case, day precision. The application may only insert.
CREATE TABLE support_sender_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NULL,
  action_code VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  outcome ENUM('success', 'denied', 'failed') NOT NULL,
  occurred_on DATE NOT NULL,
  PRIMARY KEY (id),
  KEY idx_sse_day (occurred_on, action_code)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE support_sender_audit_archive (
  audit_id BIGINT UNSIGNED NOT NULL,
  request_id CHAR(36) NULL,
  actor_user_id BIGINT UNSIGNED NULL,
  organization_id BIGINT UNSIGNED NULL,
  action_code VARCHAR(80) NOT NULL,
  target_type VARCHAR(64) NOT NULL,
  target_ref VARCHAR(128) NULL,
  outcome VARCHAR(16) NOT NULL,
  reason_text VARCHAR(500) NULL,
  metadata_json JSON NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (audit_id)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE support_sender_field_archive (
  source_table VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_id BIGINT UNSIGNED NOT NULL,
  actor_user_id BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NULL,
  PRIMARY KEY (source_table, source_id)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
