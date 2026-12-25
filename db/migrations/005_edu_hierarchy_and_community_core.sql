-- STATUS: UNEXECUTED — NOT AUTHORIZED FOR EXECUTION
-- BATCH: 005_edu_hierarchy_and_community_core

CREATE TABLE education_units (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  code VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(160) NOT NULL,
  status ENUM('active', 'archived') NOT NULL DEFAULT 'active',
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_eu_org_code (organization_id, code),
  CONSTRAINT fk_eu_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE programs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  education_unit_id BIGINT UNSIGNED NULL,
  code VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(160) NOT NULL,
  status ENUM('active', 'archived') NOT NULL DEFAULT 'active',
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_prog_org_code (organization_id, code),
  KEY idx_prog_unit (education_unit_id),
  CONSTRAINT fk_prog_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_prog_unit_id FOREIGN KEY (education_unit_id) REFERENCES education_units (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE cohorts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  program_id BIGINT UNSIGNED NULL,
  code VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(160) NOT NULL,
  term_label VARCHAR(80) NOT NULL,
  start_date DATE NULL,
  end_date DATE NULL,
  similarity_pool_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NULL,
  status ENUM('planned', 'active', 'completed', 'archived') NOT NULL DEFAULT 'active',
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_coh_org_code (organization_id, code),
  KEY idx_coh_pool_status (organization_id, similarity_pool_key, status),
  CONSTRAINT chk_coh_dates CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
  CONSTRAINT fk_coh_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_coh_program_id FOREIGN KEY (program_id) REFERENCES programs (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE cohort_memberships (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  cohort_id BIGINT UNSIGNED NOT NULL,
  org_membership_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  status ENUM('active', 'completed', 'revoked') NOT NULL DEFAULT 'active',
  enrolled_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  revoked_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_cm_cohort_user (cohort_id, user_id),
  KEY idx_cm_membership (org_membership_id, status),
  CONSTRAINT fk_cm_cohort_id FOREIGN KEY (cohort_id) REFERENCES cohorts (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_cm_membership_id FOREIGN KEY (org_membership_id) REFERENCES org_memberships (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_cm_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE instructor_assignments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  cohort_id BIGINT UNSIGNED NOT NULL,
  org_membership_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NOT NULL,
  role_scope ENUM('instructor', 'mentor') NOT NULL,
  status ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
  assigned_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  revoked_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ia_cohort_user_role (cohort_id, user_id, role_scope),
  KEY idx_ia_org_user_status (organization_id, user_id, status),
  CONSTRAINT fk_ia_cohort_id FOREIGN KEY (cohort_id) REFERENCES cohorts (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ia_membership_id FOREIGN KEY (org_membership_id) REFERENCES org_memberships (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ia_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ia_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE study_groups (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  visibility ENUM('public', 'restricted', 'org_restricted') NOT NULL DEFAULT 'public',
  organization_id BIGINT UNSIGNED NULL,
  name VARCHAR(160) NOT NULL,
  description VARCHAR(1000) NULL,
  created_by_user_id BIGINT UNSIGNED NOT NULL,
  status ENUM('active', 'archived') NOT NULL DEFAULT 'active',
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_sg_public_id (public_id),
  KEY idx_sg_vis_org (visibility, organization_id, status),
  CONSTRAINT chk_sg_org_scope CHECK (
    (visibility = 'org_restricted' AND organization_id IS NOT NULL) OR
    (visibility IN ('public', 'restricted') AND organization_id IS NULL)
  ),
  CONSTRAINT fk_sg_org_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_sg_created_by FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE group_memberships (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  study_group_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  role_code ENUM('member', 'group_moderator', 'group_owner') NOT NULL DEFAULT 'member',
  status ENUM('pending', 'active', 'left', 'removed') NOT NULL DEFAULT 'active',
  joined_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_gm_group_user (study_group_id, user_id),
  KEY idx_gm_group_role_status (study_group_id, role_code, status),
  CONSTRAINT fk_gm_group_id FOREIGN KEY (study_group_id) REFERENCES study_groups (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_gm_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
