-- STATUS: UNEXECUTED — NOT AUTHORIZED FOR EXECUTION
-- BATCH: 000_schema_migrations (1 table — Operational Control)

CREATE TABLE schema_migrations (
  version VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  checksum_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  description VARCHAR(255) NOT NULL,
  execution_ms INT UNSIGNED NOT NULL,
  status ENUM('applied', 'rolled_back_forward_fixed') NOT NULL DEFAULT 'applied',
  applied_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (version)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
