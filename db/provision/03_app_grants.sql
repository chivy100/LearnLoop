-- LearnLoop runtime account: table privileges on learnloop_dev.
-- Least privilege: each operation below is required by a statement the server, the
-- market sync, the admin bootstrap or the demo seed runs. No schema or global grants,
-- no DDL, no GRANT OPTION. backend/tests/unit/app-grants.test.js fails on a missing
-- and on an unused privilege.
-- Run as a MySQL administrator AFTER both migration profiles. GRANT only adds: on a
-- database that already has broader rights, revoke the extra ones explicitly.

GRANT SELECT, INSERT, UPDATE ON learnloop_dev.account_closure_requests TO 'learnloop_app'@'localhost';
GRANT INSERT ON learnloop_dev.account_status_history TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT ON learnloop_dev.aggregate_snapshots TO 'learnloop_app'@'localhost';
GRANT INSERT ON learnloop_dev.ai_invocation_logs TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT ON learnloop_dev.audit_logs TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.auth_sessions TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.canonical_roles TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.canonical_skills TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.career_goals TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT ON learnloop_dev.case_responses TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT ON learnloop_dev.case_status_history TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.email_outbox TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.org_share_grants TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.platform_role_requests TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT ON learnloop_dev.platform_role_request_approvals TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.account_security_incidents TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT ON learnloop_dev.proposal_reviews TO 'learnloop_app'@'localhost';
GRANT INSERT, UPDATE ON learnloop_dev.analytics_query_scopes TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, DELETE ON learnloop_dev.analytics_query_releases TO 'learnloop_app'@'localhost';
-- Sender events are write-only for the application.
GRANT INSERT ON learnloop_dev.support_sender_events TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.cohort_memberships TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.cohorts TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.community_posts TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.consent_records TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.content_reactions TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.content_reports TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.credentials TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.data_sources TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.education_units TO 'learnloop_app'@'localhost';
-- Identity linkage: write only. Read access exists only through 04_support_identity_boundary.sql.
GRANT INSERT ON learnloop_dev.feedback_restricted_linkages TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE (seen_history_id, seen_disclosures) ON learnloop_dev.feedback_sender_refs TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.feedback_submissions TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.group_memberships TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.group_owner_offers TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.import_batches TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.import_rows TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.improvement_proposals TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.instructor_assignments TO 'learnloop_app'@'localhost';
-- SELECT, INSERT: used by demo seed; DELETE: removes stale import-extracted skills during market sync.
GRANT SELECT, INSERT, DELETE ON learnloop_dev.job_posting_skills TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.job_postings TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.learner_profiles TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.learning_journals TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.learning_pulses TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.market_report_sources TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.market_reports TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.membership_roles TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.membership_scoped_shares TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT ON learnloop_dev.moderation_actions TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.org_memberships TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.organizations TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.platform_role_grants TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.post_comments TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.programs TO 'learnloop_app'@'localhost';
-- SELECT: used by the demo seed only (npm run db:seed:demo).
GRANT SELECT, INSERT ON learnloop_dev.proposal_updates TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.roadmap_items TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.roadmaps TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, DELETE ON learnloop_dev.role_skill_requirements TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, DELETE ON learnloop_dev.skill_aliases TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, DELETE ON learnloop_dev.skill_check_attempts TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.skill_evidence TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.skill_evidence_reviews TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.study_groups TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT ON learnloop_dev.support_cases TO 'learnloop_app'@'localhost';
GRANT UPDATE (status, assigned_handler_user_id, sender_rating, updated_at) ON learnloop_dev.support_cases TO 'learnloop_app'@'localhost';
GRANT SELECT ON learnloop_dev.support_identity_disclosures TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.support_identity_requests TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.taxonomy_proposals TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.user_contextual_dismissals TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.user_notifications TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.user_onboarding_progress TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.user_onboarding_step_progress TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.user_security_tokens TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.user_skills TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.users TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, DELETE ON learnloop_dev.watchlist_items TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.watchlists TO 'learnloop_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.you_said_we_did_items TO 'learnloop_app'@'localhost';
