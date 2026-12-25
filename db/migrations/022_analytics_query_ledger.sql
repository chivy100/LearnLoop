-- BATCH: 022_analytics_query_ledger (forward-only, additive)
-- Remembers, for 24 hours and as keyed tokens only, which groups of people aggregate reports have shown,
-- so that two reports cannot be subtracted to single out fewer than ten of them.

CREATE TABLE analytics_query_scopes (
  organization_id BIGINT UNSIGNED NOT NULL,
  dataset ENUM('pulse', 'feedback') NOT NULL,
  touched_at DATETIME(3) NOT NULL,
  PRIMARY KEY (organization_id, dataset),
  CONSTRAINT fk_aqs_org FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE analytics_query_releases (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  dataset ENUM('pulse', 'feedback') NOT NULL,
  fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  actor_user_id BIGINT UNSIGNED NOT NULL,
  period_start DATETIME(3) NOT NULL,
  period_end DATETIME(3) NOT NULL,
  member_tokens JSON NOT NULL,
  created_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_aqr_release (organization_id, dataset, fingerprint),
  KEY idx_aqr_expiry (organization_id, dataset, expires_at),
  CONSTRAINT fk_aqr_scope FOREIGN KEY (organization_id, dataset) REFERENCES analytics_query_scopes (organization_id, dataset) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_aqr_actor FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
