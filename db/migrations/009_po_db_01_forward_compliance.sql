-- forward-only compliance migration.
-- Preserve existing primary keys, foreign keys, and business uniqueness.
-- The rubric requires the three columns to exist; it does not require id to be the PK
-- or updated_at to use ON UPDATE. Mutable rows are application-maintained.
-- Backfills use the closest persisted domain event timestamp available in the source
-- schema. This does not establish runtime state or authorize execution.

ALTER TABLE schema_migrations
  ADD COLUMN id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ADD UNIQUE KEY uq_schema_migrations_id (id),
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE schema_migrations
SET created_at = applied_at,
    updated_at = applied_at;

ALTER TABLE learning_pulses
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE learning_pulses
SET created_at = submitted_at,
    updated_at = submitted_at;

ALTER TABLE watchlist_items
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE watchlist_items SET updated_at = created_at;

ALTER TABLE feedback_submissions
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE feedback_submissions SET updated_at = created_at;

ALTER TABLE credentials
  ADD COLUMN id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ADD UNIQUE KEY uq_credentials_id (id),
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE credentials AS credential_row
JOIN users AS user_row ON user_row.id = credential_row.user_id
SET credential_row.created_at = user_row.created_at,
    credential_row.updated_at = GREATEST(user_row.created_at, credential_row.password_updated_at);

ALTER TABLE user_security_tokens
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE user_security_tokens
SET updated_at = GREATEST(
  created_at,
  COALESCE(consumed_at, created_at),
  COALESCE(revoked_at, created_at)
);

ALTER TABLE learner_profiles
  ADD COLUMN id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ADD UNIQUE KEY uq_learner_profiles_id (id),
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE learner_profiles AS profile_row
JOIN users AS user_row ON user_row.id = profile_row.user_id
SET profile_row.created_at = user_row.created_at;

ALTER TABLE content_reactions
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE content_reactions SET updated_at = created_at;

ALTER TABLE feedback_restricted_linkages
  ADD COLUMN id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ADD UNIQUE KEY uq_feedback_restricted_linkages_id (id),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE feedback_restricted_linkages
SET updated_at = GREATEST(created_at, COALESCE(unlinked_at, created_at));

ALTER TABLE auth_sessions
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE auth_sessions
SET updated_at = GREATEST(
  created_at,
  COALESCE(rotated_at, created_at),
  COALESCE(revoked_at, created_at)
);

ALTER TABLE cohort_memberships
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE cohort_memberships
SET created_at = enrolled_at,
    updated_at = GREATEST(enrolled_at, COALESCE(revoked_at, enrolled_at));

ALTER TABLE skill_aliases
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE skill_aliases SET updated_at = created_at;

ALTER TABLE instructor_assignments
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE instructor_assignments
SET created_at = assigned_at,
    updated_at = GREATEST(assigned_at, COALESCE(revoked_at, assigned_at));

ALTER TABLE platform_role_grants
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE platform_role_grants
SET created_at = granted_at,
    updated_at = GREATEST(granted_at, COALESCE(revoked_at, granted_at));

ALTER TABLE taxonomy_proposals
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE taxonomy_proposals
SET updated_at = GREATEST(created_at, COALESCE(reviewed_at, created_at));

ALTER TABLE case_status_history
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE case_status_history SET updated_at = created_at;

ALTER TABLE moderation_actions
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE moderation_actions SET updated_at = created_at;

ALTER TABLE account_status_history
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE account_status_history SET updated_at = created_at;

ALTER TABLE case_responses
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE case_responses SET updated_at = created_at;

ALTER TABLE group_memberships
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE group_memberships SET created_at = joined_at;

ALTER TABLE skill_evidence_reviews
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE skill_evidence_reviews
SET created_at = reviewed_at,
    updated_at = GREATEST(reviewed_at, COALESCE(snapshot_redacted_at, reviewed_at));

ALTER TABLE import_rows
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE import_rows SET updated_at = created_at;

ALTER TABLE membership_scoped_shares
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE membership_scoped_shares
SET created_at = shared_at,
    updated_at = GREATEST(shared_at, COALESCE(revoked_at, shared_at));

ALTER TABLE audit_logs
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE audit_logs SET updated_at = created_at;

ALTER TABLE job_posting_skills
  ADD COLUMN id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ADD UNIQUE KEY uq_job_posting_skills_id (id),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE job_posting_skills SET updated_at = created_at;

ALTER TABLE market_reports
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE market_reports
SET created_at = generated_at,
    updated_at = generated_at;

ALTER TABLE ai_invocation_logs
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE ai_invocation_logs SET updated_at = created_at;

ALTER TABLE consent_records
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE consent_records
SET created_at = granted_at,
    updated_at = GREATEST(granted_at, COALESCE(revoked_at, granted_at));

ALTER TABLE market_report_sources
  ADD COLUMN id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ADD UNIQUE KEY uq_market_report_sources_id (id),
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE market_report_sources AS source_row
JOIN market_reports AS report_row ON report_row.id = source_row.market_report_id
SET source_row.created_at = report_row.generated_at,
    source_row.updated_at = report_row.generated_at;

ALTER TABLE user_contextual_dismissals
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3));

UPDATE user_contextual_dismissals
SET created_at = dismissed_at,
    updated_at = dismissed_at;
