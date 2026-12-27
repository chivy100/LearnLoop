-- BATCH: 025_user_notifications (forward-only, additive)
-- In-app notices for one person. No personal name is stored here, and nothing that ties a sender to
-- restricted feedback: what a sender has not read yet is worked out from the pseudonymous link instead.

CREATE TABLE user_notifications (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NULL,
  event_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  subject_ref VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NULL,
  params_json JSON NOT NULL,
  read_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_un_user_recent (user_id, id),
  KEY idx_un_user_unread (user_id, read_at, event_code, subject_ref),
  KEY idx_un_organization (organization_id),
  CONSTRAINT fk_un_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_un_organization_id FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- How far the sender has looked: a step number and a count, never a time or an account.
ALTER TABLE feedback_sender_refs
  ADD COLUMN seen_history_id BIGINT UNSIGNED NULL AFTER sender_ref,
  ADD COLUMN seen_disclosures INT UNSIGNED NOT NULL DEFAULT 0 AFTER seen_history_id;
-- What happened before this version counts as seen, so nobody is shown a pile of old updates.
UPDATE feedback_sender_refs r INNER JOIN support_cases c ON c.feedback_id = r.feedback_id
  SET r.seen_history_id = (SELECT MAX(h.id) FROM case_status_history h WHERE h.support_case_id = c.id),
      r.seen_disclosures = (SELECT COUNT(*) FROM support_identity_disclosures d
                             WHERE d.support_case_id = c.id AND d.sender_visible_at IS NOT NULL);
