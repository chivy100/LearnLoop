-- STATUS: UNEXECUTED — NOT AUTHORIZED FOR EXECUTION
-- BATCH: 008_community_content_moderation

CREATE TABLE community_posts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  study_group_id BIGINT UNSIGNED NOT NULL,
  author_user_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  visibility_status ENUM('visible', 'deleted_by_author', 'hidden_by_mod', 'removed_by_mod') NOT NULL DEFAULT 'visible',
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_cp_group_vis_created (study_group_id, visibility_status, created_at),
  CONSTRAINT chk_cp_body_len CHECK (CHAR_LENGTH(body) <= 5000),
  CONSTRAINT fk_cp_group_id FOREIGN KEY (study_group_id) REFERENCES study_groups (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_cp_author_id FOREIGN KEY (author_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE post_comments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  community_post_id BIGINT UNSIGNED NOT NULL,
  parent_comment_id BIGINT UNSIGNED NULL,
  depth TINYINT UNSIGNED NOT NULL DEFAULT 1,
  author_user_id BIGINT UNSIGNED NOT NULL,
  body TEXT NOT NULL,
  visibility_status ENUM('visible', 'deleted_by_author', 'hidden_by_mod', 'removed_by_mod') NOT NULL DEFAULT 'visible',
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_pc_post_parent_created (community_post_id, parent_comment_id, created_at),
  CONSTRAINT chk_pc_depth CHECK (depth IN (1, 2)),
  CONSTRAINT chk_pc_parent_depth CHECK (
    (depth = 1 AND parent_comment_id IS NULL) OR
    (depth = 2 AND parent_comment_id IS NOT NULL)
  ),
  CONSTRAINT chk_pc_body_len CHECK (CHAR_LENGTH(body) <= 1500),
  CONSTRAINT fk_pc_post_id FOREIGN KEY (community_post_id) REFERENCES community_posts (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_pc_parent_id FOREIGN KEY (parent_comment_id) REFERENCES post_comments (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_pc_author_id FOREIGN KEY (author_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE content_reactions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  post_id BIGINT UNSIGNED NULL,
  comment_id BIGINT UNSIGNED NULL,
  reaction_type ENUM('like', 'helpful', 'insightful', 'thanks') NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_crx_user_post (user_id, post_id),
  UNIQUE KEY uq_crx_user_comment (user_id, comment_id),
  KEY idx_crx_post_type (post_id, reaction_type),
  KEY idx_crx_comment_type (comment_id, reaction_type),
  CONSTRAINT chk_crx_target CHECK (
    (post_id IS NOT NULL AND comment_id IS NULL) OR
    (post_id IS NULL AND comment_id IS NOT NULL)
  ),
  CONSTRAINT fk_crx_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_crx_post_id FOREIGN KEY (post_id) REFERENCES community_posts (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_crx_comment_id FOREIGN KEY (comment_id) REFERENCES post_comments (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE content_reports (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  reporter_user_id BIGINT UNSIGNED NOT NULL,
  study_group_id BIGINT UNSIGNED NOT NULL,
  post_id BIGINT UNSIGNED NULL,
  comment_id BIGINT UNSIGNED NULL,
  reason_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  reason_detail VARCHAR(500) NULL,
  status ENUM('open', 'under_review', 'escalated', 'resolved', 'dismissed') NOT NULL DEFAULT 'open',
  active_open_flag TINYINT GENERATED ALWAYS AS (IF(status IN ('open', 'under_review', 'escalated'), 1, NULL)) VIRTUAL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  UNIQUE KEY uq_cre_open_post (reporter_user_id, post_id, active_open_flag),
  UNIQUE KEY uq_cre_open_comment (reporter_user_id, comment_id, active_open_flag),
  KEY idx_cre_group_status (study_group_id, status, created_at),
  CONSTRAINT chk_cre_target CHECK (
    (post_id IS NOT NULL AND comment_id IS NULL) OR
    (post_id IS NULL AND comment_id IS NOT NULL)
  ),
  CONSTRAINT fk_cre_reporter_id FOREIGN KEY (reporter_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_cre_group_id FOREIGN KEY (study_group_id) REFERENCES study_groups (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_cre_post_id FOREIGN KEY (post_id) REFERENCES community_posts (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_cre_comment_id FOREIGN KEY (comment_id) REFERENCES post_comments (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE moderation_actions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  content_report_id BIGINT UNSIGNED NULL,
  study_group_id BIGINT UNSIGNED NULL,
  post_id BIGINT UNSIGNED NULL,
  comment_id BIGINT UNSIGNED NULL,
  moderator_user_id BIGINT UNSIGNED NOT NULL,
  moderator_scope ENUM('group_moderator', 'platform_moderator', 'platform_admin') NOT NULL,
  action_type ENUM('hide_content', 'remove_content', 'restore_content', 'warn_author', 'dismiss_report', 'escalate_to_platform') NOT NULL,
  reason_text VARCHAR(500) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  PRIMARY KEY (id),
  KEY idx_ma_report (content_report_id, created_at),
  KEY idx_ma_group_scope (study_group_id, moderator_scope, created_at),
  CONSTRAINT chk_ma_group_scope_id CHECK (moderator_scope <> 'group_moderator' OR study_group_id IS NOT NULL),
  CONSTRAINT fk_ma_report_id FOREIGN KEY (content_report_id) REFERENCES content_reports (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ma_group_id FOREIGN KEY (study_group_id) REFERENCES study_groups (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ma_post_id FOREIGN KEY (post_id) REFERENCES community_posts (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ma_comment_id FOREIGN KEY (comment_id) REFERENCES post_comments (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ma_mod_user FOREIGN KEY (moderator_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
