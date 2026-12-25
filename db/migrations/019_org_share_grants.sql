-- Purpose: an employer sees only the aggregate results the organization has shared with that membership.
-- BATCH: 019_org_share_grants (forward-only, additive)
-- An employer role alone shows nothing. The organization shares each item with one membership,
-- and can take it back. History of who changed what is in audit_logs.

CREATE TABLE org_share_grants (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  org_membership_id BIGINT UNSIGNED NOT NULL,
  share_code ENUM('ORG_COMPARABLE_COHORT_PULSE', 'ORG_PUBLISHED_OUTCOMES') NOT NULL,
  status ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
  granted_by_user_id BIGINT UNSIGNED NOT NULL,
  granted_at DATETIME(3) NOT NULL,
  revoked_by_user_id BIGINT UNSIGNED NULL,
  revoked_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_osg_membership_code (org_membership_id, share_code),
  KEY idx_osg_org_status (organization_id, status),
  CONSTRAINT fk_osg_organization_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_osg_membership_id FOREIGN KEY (org_membership_id) REFERENCES org_memberships (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_osg_granted_by FOREIGN KEY (granted_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_osg_revoked_by FOREIGN KEY (revoked_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_osg_revocation CHECK ((status = 'active' AND revoked_at IS NULL) OR (status = 'revoked' AND revoked_at IS NOT NULL))
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
