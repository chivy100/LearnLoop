-- BATCH: 020_role_governance (forward-only, additive)
-- Platform power is asked for by one Platform Admin and decided by another.
-- A proposal remembers who wrote it, so its author cannot approve it.

CREATE TABLE platform_role_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  target_user_id BIGINT UNSIGNED NOT NULL,
  role_code ENUM('platform_admin', 'platform_moderator') NOT NULL,
  action ENUM('grant', 'revoke') NOT NULL,
  status ENUM('pending', 'approved', 'rejected', 'cancelled') NOT NULL DEFAULT 'pending',
  requested_by_user_id BIGINT UNSIGNED NOT NULL,
  reason VARCHAR(500) NOT NULL,
  evidence_ref VARCHAR(200) NOT NULL,
  operator_ref VARCHAR(200) NULL,
  decided_by_user_id BIGINT UNSIGNED NULL,
  requested_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  decided_at DATETIME(3) NULL,
  pending_flag TINYINT GENERATED ALWAYS AS (CASE WHEN status = 'pending' THEN 1 ELSE NULL END) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_prr_public_id (public_id),
  UNIQUE KEY uq_prr_pending (target_user_id, role_code, pending_flag),
  KEY idx_prr_status (status, expires_at),
  CONSTRAINT fk_prr_target FOREIGN KEY (target_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_prr_requester FOREIGN KEY (requested_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_prr_decider FOREIGN KEY (decided_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_prr_not_self CHECK (target_user_id <> requested_by_user_id),
  CONSTRAINT chk_prr_two_people CHECK (status = 'cancelled' OR decided_by_user_id IS NULL OR decided_by_user_id <> requested_by_user_id)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE improvement_proposals
  ADD COLUMN created_by_user_id BIGINT UNSIGNED NULL AFTER owner_user_id,
  ADD CONSTRAINT fk_ip_created_by FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Backfill only where the audit record and the first history row both exist, are unique and name the
-- same person. Every other proposal stays "author unknown".
UPDATE improvement_proposals p
  JOIN (
    SELECT target_ref, organization_id, MIN(actor_user_id) AS actor_user_id
      FROM audit_logs
     WHERE action_code = 'EDU_PROPOSAL_CREATED' AND target_type = 'improvement_proposal'
       AND outcome = 'success' AND actor_user_id IS NOT NULL
     GROUP BY target_ref, organization_id
    HAVING COUNT(*) = 1
  ) a ON a.target_ref = CAST(p.id AS CHAR) AND a.organization_id = p.organization_id
  JOIN (
    SELECT improvement_proposal_id, MIN(author_user_id) AS author_user_id
      FROM proposal_updates
     WHERE previous_status IS NULL AND new_status = 'draft'
     GROUP BY improvement_proposal_id
    HAVING COUNT(*) = 1
  ) h ON h.improvement_proposal_id = p.id AND h.author_user_id = a.actor_user_id
   SET p.created_by_user_id = a.actor_user_id
 WHERE p.created_by_user_id IS NULL;
