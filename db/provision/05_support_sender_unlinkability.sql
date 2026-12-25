-- Admin-run after migration 017 and 04_support_identity_boundary.sql; rerunnable.
-- Moves what older releases wrote about senders out of the application's reach. Nothing is discarded:
-- the first original of every row is kept in the archive tables. Back up the database first.
START TRANSACTION;

INSERT IGNORE INTO support_sender_audit_archive
  (audit_id, request_id, actor_user_id, organization_id, action_code, target_type, target_ref, outcome, reason_text, metadata_json, created_at)
SELECT id, request_id, actor_user_id, organization_id, action_code, target_type, target_ref, outcome, reason_text, metadata_json, created_at
  FROM audit_logs
 WHERE action_code IN ('SUPPORT_FEEDBACK_SUBMITTED', 'SUPPORT_SENDER_CASES_VIEW', 'SUPPORT_CASE_VERIFIED', 'SUPPORT_CASE_CLOSED_BY_SENDER');

DELETE a FROM audit_logs a INNER JOIN support_sender_audit_archive r ON r.audit_id = a.id;

INSERT IGNORE INTO support_sender_field_archive (source_table, source_id, actor_user_id, created_at, updated_at)
SELECT 'case_status_history', id, changed_by_user_id, created_at, NULL FROM case_status_history WHERE actor_role_label = 'learner';

INSERT IGNORE INTO support_sender_field_archive (source_table, source_id, actor_user_id, created_at, updated_at)
SELECT 'feedback_submissions', id, NULL, created_at, updated_at FROM feedback_submissions;

INSERT IGNORE INTO support_sender_field_archive (source_table, source_id, actor_user_id, created_at, updated_at)
SELECT 'support_cases', id, NULL, created_at, updated_at FROM support_cases;

-- A case whose latest step was the sender's carries that step's time in updated_at.
UPDATE support_cases c
   SET c.updated_at = DATE(c.updated_at)
 WHERE (SELECT h.actor_role_label FROM case_status_history h WHERE h.support_case_id = c.id ORDER BY h.id DESC LIMIT 1) = 'learner';

UPDATE support_cases SET created_at = DATE(created_at), updated_at = updated_at;

UPDATE feedback_submissions SET created_at = DATE(created_at), updated_at = DATE(updated_at);

UPDATE case_status_history SET changed_by_user_id = NULL, created_at = DATE(created_at) WHERE actor_role_label = 'learner';

COMMIT;
