-- BATCH: 023_standard_record_columns (forward-only, additive)
-- Existing rows take their times from the event columns they already have.
-- Tables tied to a sender who must stay unidentifiable keep day precision only (see 017):
-- an exact time there could be matched against the case and point back to the person.

ALTER TABLE account_security_incidents
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3);
UPDATE account_security_incidents SET created_at = opened_at, updated_at = COALESCE(reviewed_at, opened_at);

ALTER TABLE analytics_query_releases
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3);
UPDATE analytics_query_releases SET updated_at = created_at;

ALTER TABLE analytics_query_scopes
  ADD COLUMN id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  ADD UNIQUE KEY uq_aqs_id (id);
UPDATE analytics_query_scopes SET created_at = touched_at, updated_at = touched_at;

ALTER TABLE org_share_grants
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3);
UPDATE org_share_grants SET created_at = granted_at, updated_at = COALESCE(revoked_at, granted_at);

ALTER TABLE platform_role_requests
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3);
UPDATE platform_role_requests SET created_at = requested_at, updated_at = COALESCE(decided_at, requested_at);

ALTER TABLE platform_role_request_approvals
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3);
UPDATE platform_role_request_approvals SET created_at = decided_at, updated_at = decided_at;

ALTER TABLE proposal_reviews
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3);
UPDATE proposal_reviews SET updated_at = created_at;

ALTER TABLE support_identity_disclosures
  ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3);
UPDATE support_identity_disclosures SET created_at = disclosed_at, updated_at = COALESCE(follow_up_at, sender_visible_at, disclosed_at);

ALTER TABLE feedback_sender_refs
  ADD COLUMN created_at DATE NOT NULL DEFAULT (CURRENT_DATE),
  ADD COLUMN updated_at DATE NOT NULL DEFAULT (CURRENT_DATE);
UPDATE feedback_sender_refs r INNER JOIN feedback_submissions f ON f.id = r.feedback_id
  SET r.created_at = DATE(f.created_at), r.updated_at = DATE(f.created_at);

ALTER TABLE support_sender_events
  ADD COLUMN created_at DATE NOT NULL DEFAULT (CURRENT_DATE),
  ADD COLUMN updated_at DATE NOT NULL DEFAULT (CURRENT_DATE);
UPDATE support_sender_events SET created_at = occurred_on, updated_at = occurred_on;

ALTER TABLE support_sender_audit_archive
  ADD COLUMN id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  ADD UNIQUE KEY uq_ssaa_id (id);
UPDATE support_sender_audit_archive SET updated_at = created_at;

ALTER TABLE support_sender_field_archive
  ADD COLUMN id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ADD UNIQUE KEY uq_ssfa_id (id);
