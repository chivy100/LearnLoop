-- BATCH: 027_group_ownership_and_content_edits (forward-only, additive)
-- A group changes hands only when the new owner agrees; members can be blocked; edited content is marked.

CREATE TABLE group_owner_offers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  study_group_id BIGINT UNSIGNED NOT NULL,
  offered_by_user_id BIGINT UNSIGNED NOT NULL,
  offered_to_user_id BIGINT UNSIGNED NOT NULL,
  status ENUM('pending', 'accepted', 'declined', 'cancelled') NOT NULL DEFAULT 'pending',
  decided_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  pending_flag TINYINT GENERATED ALWAYS AS (CASE WHEN status = 'pending' THEN 1 ELSE NULL END) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_goo_pending (study_group_id, pending_flag),
  KEY idx_goo_to (offered_to_user_id, status),
  KEY idx_goo_by (offered_by_user_id),
  CONSTRAINT fk_goo_group FOREIGN KEY (study_group_id) REFERENCES study_groups (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_goo_by FOREIGN KEY (offered_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_goo_to FOREIGN KEY (offered_to_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_goo_two_people CHECK (offered_by_user_id <> offered_to_user_id)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- A removed member may ask to join again; a blocked one may not until the owner lifts the block.
ALTER TABLE group_memberships
  MODIFY COLUMN status ENUM('pending', 'active', 'left', 'removed', 'blocked') NOT NULL DEFAULT 'active',
  ADD COLUMN status_reason VARCHAR(500) NULL,
  ADD COLUMN status_changed_by_user_id BIGINT UNSIGNED NULL,
  ADD CONSTRAINT fk_gm_status_changed_by FOREIGN KEY (status_changed_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Set when the author changes the text after posting.
ALTER TABLE community_posts
  ADD COLUMN edited_at DATETIME(3) NULL;

ALTER TABLE post_comments
  ADD COLUMN edited_at DATETIME(3) NULL;
