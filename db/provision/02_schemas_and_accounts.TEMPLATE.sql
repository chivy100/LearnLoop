-- STATUS: UNEXECUTED TEMPLATE — NOT AUTHORIZED FOR EXECUTION
-- GUARDRAILS:
--   1. Target instance: MySQL80_2 (127.0.0.1:3307). NEVER touch demo_express or alter my.ini.
--   2. NEVER run GRANT DROP ON learnloop_dev.* or GRANT DROP ON learnloop_test.* (DROP on db.* implies DROP DATABASE / TRUNCATE).
--  3. Replace every <REPLACE_STRONG_PASSWORD_...> placeholder strictly outside Git / chat before running.

CREATE DATABASE IF NOT EXISTS learnloop_dev
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

CREATE DATABASE IF NOT EXISTS learnloop_test
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

-- 1. Least-Privilege Isolated Identities (1 Account : 1 Schema; host strictly '127.0.0.1' / 'localhost')
CREATE USER IF NOT EXISTS 'learnloop_dev_migrator'@'127.0.0.1' IDENTIFIED BY '<REPLACE_STRONG_PASSWORD_DEV_MIGRATOR>';
CREATE USER IF NOT EXISTS 'learnloop_dev_app'@'127.0.0.1' IDENTIFIED BY '<REPLACE_STRONG_PASSWORD_DEV_APP>';
CREATE USER IF NOT EXISTS 'learnloop_test_migrator'@'127.0.0.1' IDENTIFIED BY '<REPLACE_STRONG_PASSWORD_TEST_MIGRATOR>';
CREATE USER IF NOT EXISTS 'learnloop_test_app'@'127.0.0.1' IDENTIFIED BY '<REPLACE_STRONG_PASSWORD_TEST_APP>';

-- 2. Migrator Accounts (DDL + schema_migrations + fixture DELETE cleanup; ZERO DROP ON db.*)
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
  ON learnloop_dev.* TO 'learnloop_dev_migrator'@'127.0.0.1';

GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
  ON learnloop_test.* TO 'learnloop_test_migrator'@'127.0.0.1';

-- 3. App Accounts — Explicit Least-Privilege Table-Level Grants for 54 Unblocked Tables
--    Zero ALL PRIVILEGES, zero DROP, zero TRUNCATE, zero grants on schema_migrations,
--  and ZERO grants on the 11 BLOCKED tables (listed below).

-- =========================
-- 3A. learnloop_dev_app
-- =========================

-- Group A (Full Runtime DML: SELECT, INSERT, UPDATE, DELETE — 18 unblocked tables)
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.credentials TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.user_security_tokens TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.auth_sessions TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.import_rows TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.skill_aliases TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.role_skill_requirements TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.job_posting_skills TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.watchlists TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.watchlist_items TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.learner_profiles TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.career_goals TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.user_skills TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.skill_evidence TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.roadmaps TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.roadmap_items TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.learning_journals TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.content_reactions TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.user_contextual_dismissals TO 'learnloop_dev_app'@'127.0.0.1';

-- Group B Standard (Controlled State DML, NO DELETE: SELECT, INSERT, UPDATE — 26 unblocked tables)
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.users TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.platform_role_grants TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.organizations TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.org_memberships TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.membership_roles TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.data_sources TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.import_batches TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.job_postings TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.canonical_roles TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.canonical_skills TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.taxonomy_proposals TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.membership_scoped_shares TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.consent_records TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.learning_pulses TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.feedback_submissions TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.support_cases TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.education_units TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.programs TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.cohorts TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.cohort_memberships TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.instructor_assignments TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.study_groups TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.group_memberships TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.community_posts TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.post_comments TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_dev.content_reports TO 'learnloop_dev_app'@'127.0.0.1';

-- Group B Narrower (Normal runtime SELECT, INSERT ONLY — 5 unblocked tables)
GRANT SELECT, INSERT ON learnloop_dev.feedback_restricted_linkages TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_dev.skill_evidence_reviews TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_dev.market_reports TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_dev.market_report_sources TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_dev.case_responses TO 'learnloop_dev_app'@'127.0.0.1';

-- Group C (Immutable Append-Only Audit: SELECT, INSERT ONLY — 5 unblocked tables)
GRANT SELECT, INSERT ON learnloop_dev.account_status_history TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_dev.audit_logs TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_dev.ai_invocation_logs TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_dev.case_status_history TO 'learnloop_dev_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_dev.moderation_actions TO 'learnloop_dev_app'@'127.0.0.1';

-- =========================
-- 3B. learnloop_test_app
-- =========================

-- Group A (Full Runtime DML: SELECT, INSERT, UPDATE, DELETE — 18 unblocked tables)
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.credentials TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.user_security_tokens TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.auth_sessions TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.import_rows TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.skill_aliases TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.role_skill_requirements TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.job_posting_skills TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.watchlists TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.watchlist_items TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.learner_profiles TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.career_goals TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.user_skills TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.skill_evidence TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.roadmaps TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.roadmap_items TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.learning_journals TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.content_reactions TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON learnloop_test.user_contextual_dismissals TO 'learnloop_test_app'@'127.0.0.1';

-- Group B Standard (Controlled State DML, NO DELETE: SELECT, INSERT, UPDATE — 26 unblocked tables)
GRANT SELECT, INSERT, UPDATE ON learnloop_test.users TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.platform_role_grants TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.organizations TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.org_memberships TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.membership_roles TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.data_sources TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.import_batches TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.job_postings TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.canonical_roles TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.canonical_skills TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.taxonomy_proposals TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.membership_scoped_shares TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.consent_records TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.learning_pulses TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.feedback_submissions TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.support_cases TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.education_units TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.programs TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.cohorts TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.cohort_memberships TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.instructor_assignments TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.study_groups TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.group_memberships TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.community_posts TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.post_comments TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON learnloop_test.content_reports TO 'learnloop_test_app'@'127.0.0.1';

-- Group B Narrower (Normal runtime SELECT, INSERT ONLY — 5 unblocked tables)
GRANT SELECT, INSERT ON learnloop_test.feedback_restricted_linkages TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_test.skill_evidence_reviews TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_test.market_reports TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_test.market_report_sources TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_test.case_responses TO 'learnloop_test_app'@'127.0.0.1';

-- Group C (Immutable Append-Only Audit: SELECT, INSERT ONLY — 5 unblocked tables)
GRANT SELECT, INSERT ON learnloop_test.account_status_history TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_test.audit_logs TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_test.ai_invocation_logs TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_test.case_status_history TO 'learnloop_test_app'@'127.0.0.1';
GRANT SELECT, INSERT ON learnloop_test.moderation_actions TO 'learnloop_test_app'@'127.0.0.1';

-- ============================================================================
-- NOT GRANTED HERE (tables created by later migrations get rights from 03_app_grants.sql):
-- 1. Reference catalogs:
--    - Group D (SELECT ONLY if Opt A): skill_checks, skill_check_questions, onboarding_programs, onboarding_steps
--    - Group A / B conditional: user_onboarding_progress, user_onboarding_step_progress, skill_check_attempts
-- 2. Snapshots and proposals:
--    - Group B conditional: aggregate_snapshots, improvement_proposals, proposal_updates, you_said_we_did_items
-- ============================================================================
