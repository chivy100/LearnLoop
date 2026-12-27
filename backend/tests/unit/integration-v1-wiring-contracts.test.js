import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  computeMigrationChecksum,
  computeMigrationProfileSha256,
  loadMigrationPlan,
  loadMigrationProfileRegistry,
  resolveMigrationProfile,
} from '../../src/db/migrator.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const RUNTIME = path.join(ROOT, 'backend/src/runtime/create-app-runtime.js');
const GROWTH_EVIDENCE_ROUTES = path.join(ROOT, 'backend/src/modules/growth/growth-evidence.routes.js');
const AUTHZ_TX = path.join(ROOT, 'backend/src/modules/trust-governance/authz-tx.js');
const ACCOUNT_LIFECYCLE = path.join(ROOT, 'backend/src/modules/identity/account-lifecycle.service.js');
const MIGRATIONS_DIR = path.join(ROOT, 'db/migrations');

test('create-app-runtime.js composes all Identity-Onboarding cross-Epic seams and unified shutdown', async () => {
  const src = await fs.readFile(RUNTIME, 'utf8');
  assert.match(src, /createCommunityClosureParticipant\(\{\s*auditWriter\s*\}\)/);
  assert.match(src, /accountClosureParticipants:\s*composedAccountClosureParticipants/);
  assert.match(src, /identityGate:\s*createMysqlIdentityGate\(\{\s*dbGateway\s*\}\)/);
  assert.match(src, /createEducationHierarchyService\(/);
  assert.match(src, /createRl4RateLimiters\(\{\s*now\s*\}\)/);
  assert.match(src, /rl4IpLimiter:\s*rl4RateLimiters\.rl4Ip/);
  assert.match(src, /rl4UserLimiter:\s*rl4RateLimiters\.rl4User/);
  assert.match(src, /aiUc03Enabled:\s*config\.AI_UC_03_ENABLED\s*===\s*true/);
  assert.match(src, /createGroundedDeterministicAiUc01Adapter/);
  assert.match(src, /createLocalOllamaAiUc01Adapter/);
  assert.match(src, /createMockDeterministicAiUc02Adapter/);
  assert.doesNotMatch(src, /createLocalOllamaAiUc02Adapter/);
  assert.match(src, /uc02Adapter\s*=\s*deterministicUc02Fallback;/);
  assert.match(src, /minFreeRamBytes:\s*DEFAULT_OLLAMA_MIN_FREE_RAM_BYTES/);
  assert.match(src, /createOnboardingService/);
  assert.match(src, /app\.use\('\/api\/v1\/onboarding',\s*onboardingRouter\)/);
  assert.match(src, /app\.use\('\/api\/v1\/onboarding',\s*contextualDismissalRouter\)/);
  assert.match(src, /await rateLimiters\.shutdown\(\);[\s\S]*await rl4RateLimiters\.shutdown\(\);[\s\S]*await aiRateLimiters\.shutdown\(\);/);

  // Specific prefixes must mount before catch-all /api/v1 routers.
  const marketIdx = src.indexOf("app.use('/api/v1/admin/market/data-sources'");
  const adminIdx = src.indexOf("app.use('/api/v1/admin', platformAdminRouter)");
  const catchAllIdx = src.indexOf("app.use('/api/v1', learningPulseRouter)");
  assert.ok(marketIdx > 0 && adminIdx > marketIdx && catchAllIdx > adminIdx);
});

test('authz-tx.js preserves both Market deadlock retry helper and Identity closure participants', async () => {
  const src = await fs.readFile(AUTHZ_TX, 'utf8');
  assert.match(src, /export async function runTransactionWithDeadlockRetry/);
  assert.match(src, /export const MAX_DEADLOCK_RETRIES = 2/);
  assert.match(src, /accountClosureParticipants\s*=\s*\[\]/);
  assert.match(src, /normalizeClosureCommunityOwnerSuccessors/);
  assert.match(src, /participant\.execute\(/);
});

test('growth-evidence.routes.js uses isolated personalGrowth standard authenticated rate limit limiters', async () => {
  const src = await fs.readFile(GROWTH_EVIDENCE_ROUTES, 'utf8');
  assert.match(src, /rateLimiters\.personalGrowthIp/);
  assert.match(src, /rateLimiters\.personalGrowthUser/);
  assert.doesNotMatch(src, /meContextsIp|meContextsUser/);
});

test('account-lifecycle.service.js keeps generic audit_logs.reason_text null for changeStatus', async () => {
  const src = await fs.readFile(ACCOUNT_LIFECYCLE, 'utf8');
  assert.match(src, /auditOverrides:\s*\{\s*targetType:\s*'user',\s*targetRef:\s*target\.publicId,\s*reasonText:\s*null/);
  assert.match(src, /outcome:\s*'success',\s*reasonText:\s*null\s*\}/);
});

test('migrator validates g5-foundation@2 unchanged and g6-domain@16 PO_APPROVED covering 010..030', async () => {
  const registry = await loadMigrationProfileRegistry(MIGRATIONS_DIR);
  const g5Plan = await loadMigrationPlan(MIGRATIONS_DIR, { manifestFile: 'manifest.json' });
  const g6Plan = await loadMigrationPlan(MIGRATIONS_DIR, { manifestFile: 'manifest.g6-domain.json' });
  const g5 = resolveMigrationProfile(registry, 'g5-foundation', g5Plan);
  const g6 = resolveMigrationProfile(registry, 'g6-domain', g6Plan, {
    manifestPlans: { 'manifest.json': g5Plan, 'manifest.g6-domain.json': g6Plan },
  });

  assert.equal(g5.approved, true);
  assert.equal(g5.profileSha256, '39bd766c19af5eb51f69ab8ced2eedfa7de950fcc99f0efc720919d8ee4d9862');
  assert.equal(g6.profile.version, 16);
  assert.equal(g6.approved, true);
  assert.equal(g6.profile.status, 'PO_APPROVED');
  assert.equal(g6.profile.approval?.decisionRef, 'Approved g6-domain@16 by the project owner (verified skill level and archived skills).');
  assert.equal(g6.profileSha256, computeMigrationProfileSha256(g6.profile));
  assert.deepEqual(g6.plan.migrations.map((m) => m.version), [
    '010_selected_v1_progress_and_proposals',
    '011_import_batch_payload_fingerprint',
    '012_market_source_governance',
    '013_learning_pulse_optional_fields',
    '014_community_post_type',
    '015_support_exceptional_approvals',
    '016_support_identity_boundary', '017_support_sender_unlinkability', '018_email_outbox', '019_org_share_grants', '020_role_governance', '021_two_approvals_and_reviews', '022_analytics_query_ledger', '023_standard_record_columns', '024_job_postings_url_unique', '025_user_notifications', '026_account_closure_requests', '027_group_ownership_and_content_edits', '028_taxonomy_change_proposals', '029_support_followup_and_identity_requests', '030_verified_level_and_archive',
  ]);

  const sql015 = await fs.readFile(path.join(MIGRATIONS_DIR, '015_support_exceptional_approvals.sql'), 'utf8');
  assert.equal(computeMigrationChecksum(sql015), 'd6b92d81304ced669f4249ccc2d62bc0c835410ebfce4378258abf7315b3a03b');
  assert.match(sql015, /CONSTRAINT fk_sea_case_id FOREIGN KEY \(support_case_id\) REFERENCES support_cases \(id\)/);
});
