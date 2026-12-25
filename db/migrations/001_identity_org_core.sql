-- STATUS: UNEXECUTED — NOT AUTHORIZED FOR EXECUTION
-- BATCH: 001_identity_org_core

CREATE TABLE users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  email_normalized VARCHAR(255) NOT NULL,
  email_display VARCHAR(255) NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  status ENUM('pending_verification', 'active', 'suspended', 'disabled_pseudonymized') NOT NULL DEFAULT 'pending_verification',
  token_version BIGINT UNSIGNED NOT NULL DEFAULT 1,
  email_verified_at DATETIME(3) NULL,
  suspended_at DATETIME(3) NULL,
  pseudonymized_at DATETIME(3) NULL,
  -- 'self_delete_conditional' is reserved for a future self-service deletion.
  deletion_source ENUM('none', 'platform_admin', 'self_delete_conditional') NOT NULL DEFAULT 'none',
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_public_id (public_id),
  UNIQUE KEY uq_users_email_norm (email_normalized),
  KEY idx_users_status_created (status, created_at)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE credentials (
  user_id BIGINT UNSIGNED NOT NULL,
  password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  hash_algorithm VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'argon2id',
  password_updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (user_id),
  CONSTRAINT fk_cred_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE user_security_tokens (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  token_purpose ENUM('email_verification', 'password_reset') NOT NULL,
  token_hash BINARY(32) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  consumed_at DATETIME(3) NULL,
  revoked_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ust_token_hash (token_hash),
  KEY idx_ust_user_purpose (user_id, token_purpose, consumed_at, revoked_at, expires_at),
  CONSTRAINT fk_ust_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE auth_sessions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  token_family_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  refresh_token_hash BINARY(32) NOT NULL,
  token_version_snapshot BIGINT UNSIGNED NOT NULL,
  status ENUM('active', 'rotated', 'revoked', 'compromised_reused') NOT NULL DEFAULT 'active',
  replaced_by_session_id BIGINT UNSIGNED NULL,
  rotated_at DATETIME(3) NULL,
  -- Grace window for repeated refresh requests.
  grace_hit_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
  user_agent_summary VARCHAR(255) NULL,
  ip_prefix VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  idle_expires_at DATETIME(3) NOT NULL,
  absolute_expires_at DATETIME(3) NOT NULL,
  revoked_at DATETIME(3) NULL,
  revoke_reason VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_as_refresh_hash (refresh_token_hash),
  KEY idx_as_family_status (token_family_id, status, revoked_at),
  KEY idx_as_user_active (user_id, status, idle_expires_at),
  KEY idx_as_replaced_by (replaced_by_session_id),
  CONSTRAINT chk_as_state_consistency CHECK (
    (status = 'active' AND rotated_at IS NULL AND revoked_at IS NULL AND replaced_by_session_id IS NULL)
    OR (status = 'rotated' AND rotated_at IS NOT NULL AND replaced_by_session_id IS NOT NULL)
    OR (status IN ('revoked', 'compromised_reused') AND revoked_at IS NOT NULL)
  ),
  CONSTRAINT fk_as_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_as_replaced_by FOREIGN KEY (replaced_by_session_id) REFERENCES auth_sessions (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE platform_role_grants (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  role_code ENUM('learner', 'platform_moderator', 'platform_admin') NOT NULL,
  status ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
  active_flag TINYINT GENERATED ALWAYS AS (IF(status = 'active', 1, NULL)) VIRTUAL,
  granted_by_user_id BIGINT UNSIGNED NULL,
  granted_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  revoked_by_user_id BIGINT UNSIGNED NULL,
  revoked_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_prg_active (user_id, role_code, active_flag),
  KEY idx_prg_role_status (role_code, status, user_id),
  CONSTRAINT fk_prg_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_prg_granted_by FOREIGN KEY (granted_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_prg_revoked_by FOREIGN KEY (revoked_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE account_status_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  previous_status ENUM('pending_verification', 'active', 'suspended', 'disabled_pseudonymized') NULL,
  new_status ENUM('pending_verification', 'active', 'suspended', 'disabled_pseudonymized') NOT NULL,
  actor_user_id BIGINT UNSIGNED NULL,
  reason_text VARCHAR(500) NULL,
  request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_ash_user_created (user_id, created_at),
  KEY idx_ash_actor (actor_user_id, created_at),
  CONSTRAINT fk_ash_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ash_actor_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE organizations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  slug VARCHAR(120) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(200) NOT NULL,
  description VARCHAR(1000) NULL,
  status ENUM('draft', 'approved', 'suspended') NOT NULL DEFAULT 'draft',
  created_by_user_id BIGINT UNSIGNED NOT NULL,
  verified_by_user_id BIGINT UNSIGNED NULL,
  verified_at DATETIME(3) NULL,
  suspended_at DATETIME(3) NULL,
  suspend_reason VARCHAR(500) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_orgs_public_id (public_id),
  UNIQUE KEY uq_orgs_slug (slug),
  KEY idx_orgs_status_name (status, name(120)),
  CONSTRAINT fk_orgs_created_by FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_orgs_verified_by FOREIGN KEY (verified_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE org_memberships (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NOT NULL,
  status ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
  permission_version BIGINT UNSIGNED NOT NULL DEFAULT 1,
  assigned_by_user_id BIGINT UNSIGNED NOT NULL,
  revoked_by_user_id BIGINT UNSIGNED NULL,
  revoked_at DATETIME(3) NULL,
  revoke_reason VARCHAR(500) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_om_user_org (user_id, organization_id),
  KEY idx_om_org_status (organization_id, status, user_id),
  KEY idx_om_user_status (user_id, status),
  CONSTRAINT fk_om_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_om_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_om_assigned_by FOREIGN KEY (assigned_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_om_revoked_by FOREIGN KEY (revoked_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE membership_roles (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  org_membership_id BIGINT UNSIGNED NOT NULL,
  role_code ENUM('learner', 'instructor', 'mentor', 'employer', 'org_admin') NOT NULL,
  status ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
  assigned_by_user_id BIGINT UNSIGNED NOT NULL,
  revoked_by_user_id BIGINT UNSIGNED NULL,
  revoked_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_mr_membership_role (org_membership_id, role_code),
  KEY idx_mr_role_status (role_code, status, org_membership_id),
  CONSTRAINT fk_mr_membership_id FOREIGN KEY (org_membership_id) REFERENCES org_memberships (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_mr_assigned_by FOREIGN KEY (assigned_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_mr_revoked_by FOREIGN KEY (revoked_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE audit_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  actor_user_id BIGINT UNSIGNED NULL,
  organization_id BIGINT UNSIGNED NULL,
  action_code VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  target_type VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  target_ref VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  outcome ENUM('success', 'denied', 'failed') NOT NULL DEFAULT 'success',
  reason_text VARCHAR(500) NULL,
  metadata_json JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_audit_org_created (organization_id, created_at),
  KEY idx_audit_actor_created (actor_user_id, created_at),
  KEY idx_audit_action_created (action_code, created_at),
  KEY idx_audit_request_id (request_id),
  CONSTRAINT fk_audit_actor_user FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_audit_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ai_invocation_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  use_case_id ENUM('AI-UC-01', 'AI-UC-02', 'AI-UC-03') NOT NULL,
  user_id BIGINT UNSIGNED NULL,
  organization_id BIGINT UNSIGNED NULL,
  provider_name VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  model_name VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  status ENUM('success', 'fallback_deterministic', 'timeout', 'validation_failed', 'budget_blocked', 'error') NOT NULL,
  latency_ms INT UNSIGNED NOT NULL,
  prompt_tokens INT UNSIGNED NULL,
  completion_tokens INT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_ai_uc_created (use_case_id, created_at),
  KEY idx_ai_user_created (user_id, created_at),
  KEY idx_ai_request_id (request_id),
  CONSTRAINT fk_ai_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ai_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
