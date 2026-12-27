import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertSafeDbTarget } from '../env-guard.js';
import { localizeDemoText } from './demo-text.js';
import { createSenderRefFactory } from '../../../backend/src/modules/support/sender-ref.js';

export const DEMO_SEED_NAMESPACE = 'demo-learnloop-v1';
// example.test is reserved for testing: no message to it can reach a real person.
export const DEMO_EMAIL_DOMAIN = 'example.test';
const FORMER_DEMO_EMAIL_DOMAIN = 'demo.learnloop.invalid';
export const DEMO_SYNTHETIC_BADGE = 'SYNTHETIC_DEMO';

const DEFAULT_DEMO_PASSWORD_ENV = 'LEARNLOOP_DEMO_SEED_PASSWORD';

function demoUuid(suffix) {
  return `00000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`;
}

export const DEMO_ENTITIES = Object.freeze({
  organizations: Object.freeze([
    {
      publicId: demoUuid(101),
      slug: 'demo-academy-active',
      name: 'Demo Tech Academy (Active)',
      description: 'SYNTHETIC_DEMO active organization for Academic/Demo workflows.',
      status: 'approved',
      suspendReason: null,
    },
    {
      publicId: demoUuid(102),
      slug: 'demo-academy-suspended',
      name: 'Demo Legacy Institute (Suspended)',
      description: 'SYNTHETIC_DEMO suspended organization verifying (403 ORG_SUSPENDED).',
      status: 'suspended',
      suspendReason: 'Synthetic fixture verifying suspended-org blocking.',
    },
  ]),
  canonicalRoles: Object.freeze([
    { code: 'demo-software-engineer', name: 'Software Engineer', domainTrack: 'software_engineering' },
    { code: 'demo-data-engineer', name: 'Data Engineer', domainTrack: 'ai_data' },
  ]),
  canonicalSkills: Object.freeze([
    { code: 'demo-javascript', name: 'JavaScript', category: 'Programming' },
    { code: 'demo-sql', name: 'SQL', category: 'Databases' },
    { code: 'demo-testing', name: 'Automated Testing', category: 'Engineering' },
    // The codes the skill check catalog is keyed on; without them a passed check has no skill to attach to.
    { code: 'nodejs-backend', name: 'Node.js Backend', category: 'Programming' },
    { code: 'sql-data-modeling', name: 'SQL Data Modeling', category: 'Databases' },
    { code: 'cloud-fundamentals', name: 'Cloud Fundamentals', category: 'Infrastructure' },
  ]),
  educationUnits: Object.freeze([
    { code: 'DEMO-UNIT-CS', name: 'Demo School of Computing' },
  ]),
  programs: Object.freeze([
    { code: 'DEMO-PROG-SE', name: 'Demo Software Engineering Program', unitCode: 'DEMO-UNIT-CS' },
  ]),
  cohorts: Object.freeze([
    {
      code: 'DEMO-COHORT-VISIBLE-10',
      name: 'Demo Cohort Alpha (N=10 Visible)',
      termLabel: '2026-Q4',
      programCode: 'DEMO-PROG-SE',
      similarityPoolKey: 'demo-se-pool-a',
      expectedLearnerCount: 10,
      suppressionExpectation: 'visible',
    },
    {
      code: 'DEMO-COHORT-SUPPRESSED-9',
      name: 'Demo Cohort Beta (N=9 Suppressed)',
      termLabel: '2026-Q4',
      programCode: 'DEMO-PROG-SE',
      similarityPoolKey: 'demo-se-pool-b',
      expectedLearnerCount: 9,
      suppressionExpectation: 'primary_suppressed',
    },
    // Second class of pool A: an employer only reads a pool that holds at least two classes.
    {
      code: 'DEMO-COHORT-PARTNER-10',
      name: 'Demo Cohort Gamma (N=10 Visible)',
      termLabel: '2026-Q4',
      programCode: 'DEMO-PROG-SE',
      similarityPoolKey: 'demo-se-pool-a',
      expectedLearnerCount: 10,
      suppressionExpectation: 'visible',
    },
  ]),
  marketSource: Object.freeze({
    sourceKey: 'demo-synthetic-market',
    name: 'LearnLoop SYNTHETIC_DEMO Market Feed',
    sourceKind: 'synthetic',
    geographyDefault: 'vn_eligible_remote',
    tosLegalBasis: 'SYNTHETIC_DEMO: generated academic fixture only; no external scraped data.',
    status: 'verified_active',
  }),
});

/**
 * Deterministic list of synthetic users covering all 8 canonical roles:
 * Platform: platform_admin, platform_moderator, learner
 * Organization: org_admin, instructor, mentor, employer, learner
 * Community: group_moderator (plus group_owner & member)
 */
export function buildDemoUsersCatalog() {
  const users = [
    { publicId: demoUuid(1), email: `platform-admin@${DEMO_EMAIL_DOMAIN}`, displayName: 'Demo Platform Admin', platformRoles: ['platform_admin'], orgRoles: [], cohortCode: null, communityRole: null },
    { publicId: demoUuid(2), email: `platform-mod@${DEMO_EMAIL_DOMAIN}`, displayName: 'Demo Platform Moderator', platformRoles: ['platform_moderator'], orgRoles: [], cohortCode: null, communityRole: null },
    { publicId: demoUuid(3), email: `org-admin@${DEMO_EMAIL_DOMAIN}`, displayName: 'Demo Org Admin', platformRoles: [], orgRoles: ['org_admin'], cohortCode: null, communityRole: null },
    { publicId: demoUuid(4), email: `instructor@${DEMO_EMAIL_DOMAIN}`, displayName: 'Demo Instructor', platformRoles: [], orgRoles: ['instructor'], cohortCode: null, communityRole: 'group_owner' },
    { publicId: demoUuid(5), email: `mentor@${DEMO_EMAIL_DOMAIN}`, displayName: 'Demo Mentor', platformRoles: [], orgRoles: ['mentor'], cohortCode: null, communityRole: 'member' },
    { publicId: demoUuid(6), email: `employer@${DEMO_EMAIL_DOMAIN}`, displayName: 'Demo Employer Reviewer', platformRoles: [], orgRoles: ['employer'], cohortCode: null, communityRole: null },
    { publicId: demoUuid(7), email: `group-mod@${DEMO_EMAIL_DOMAIN}`, displayName: 'Demo Group Moderator', platformRoles: [], orgRoles: ['learner'], cohortCode: null, communityRole: 'group_moderator' },
  ];

  // 10 distinct learners in Cohort A (N=10 boundary: aggregate VISIBLE)
  for (let i = 1; i <= 10; i += 1) {
    users.push({
      publicId: demoUuid(10 + i),
      email: `learner-a${String(i).padStart(2, '0')}@${DEMO_EMAIL_DOMAIN}`,
      displayName: `Demo Learner A${String(i).padStart(2, '0')}`,
      platformRoles: [],
      orgRoles: ['learner'],
      cohortCode: 'DEMO-COHORT-VISIBLE-10',
      communityRole: 'member',
    });
  }

  // 9 distinct learners in Cohort B (N=9 boundary: aggregate PRIMARY_SUPPRESSED)
  for (let i = 1; i <= 9; i += 1) {
    users.push({
      publicId: demoUuid(20 + i),
      email: `learner-b${String(i).padStart(2, '0')}@${DEMO_EMAIL_DOMAIN}`,
      displayName: `Demo Learner B${String(i).padStart(2, '0')}`,
      platformRoles: [],
      orgRoles: ['learner'],
      cohortCode: 'DEMO-COHORT-SUPPRESSED-9',
      communityRole: i <= 3 ? 'member' : null,
    });
  }

  // 10 distinct learners in Cohort C, the second class of pool A
  for (let i = 1; i <= 10; i += 1) {
    users.push({
      publicId: demoUuid(30 + i),
      email: `learner-c${String(i).padStart(2, '0')}@${DEMO_EMAIL_DOMAIN}`,
      displayName: `Demo Learner C${String(i).padStart(2, '0')}`,
      platformRoles: [],
      orgRoles: ['learner'],
      cohortCode: 'DEMO-COHORT-PARTNER-10',
      communityRole: null,
    });
  }

  // Two more Platform Admins, so that requests needing two other admins can be shown in the demo.
  for (let i = 2; i <= 3; i += 1) {
    users.push({
      publicId: demoUuid(39 + i),
      email: `platform-admin-${i}@${DEMO_EMAIL_DOMAIN}`,
      displayName: `Demo Platform Admin ${i}`,
      platformRoles: ['platform_admin'],
      orgRoles: [],
      cohortCode: null,
      communityRole: null,
    });
  }

  return Object.freeze(users.map((u) => Object.freeze({
    ...u,
    platformRoles: Object.freeze([...u.platformRoles]),
    orgRoles: Object.freeze([...u.orgRoles]),
  })));
}

export const CANONICAL_DEMO_ROLES = Object.freeze([
  'platform_admin',
  'platform_moderator',
  'org_admin',
  'instructor',
  'mentor',
  'employer',
  'learner',
  'group_moderator',
]);

function makeCounter() {
  return { created: 0, updated: 0, unchanged: 0 };
}

function recordCount(summary, key, status) {
  if (!summary[key]) summary[key] = makeCounter();
  summary[key][status] += 1;
}

/**
 * Idempotent upsert-by-business-key helper that NEVER uses TRUNCATE/DROP
 * and NEVER deletes rows outside the deterministic demo namespace.
 */
async function ensureRow(tx, { selectSql, selectParams, insertSql, insertParams, table, summary }) {
  const [existing] = await tx.execute(selectSql, selectParams);
  if (existing && existing[0]) {
    recordCount(summary, table, 'unchanged');
    return existing[0].id;
  }
  const [res] = await tx.execute(insertSql, insertParams);
  recordCount(summary, table, 'created');
  return res.insertId;
}

/**
 * Execute the idempotent synthetic Academic/Demo seed strictly on `learnloop_dev`.
 * Accepts a `dbGateway` providing `withTransaction(fn)` and an injected `hashPassword(raw)` function
 * so unit tests can run in pure Node without database or native binary dependencies.
 */
export async function runDemoSeed({
  dbGateway,
  appEnv,
  nodeEnv,
  databaseName,
  hashPassword,
  demoPassword = process.env[DEFAULT_DEMO_PASSWORD_ENV],
  senderRefKey = process.env.SUPPORT_SENDER_REF_KEY,
} = {}) {
  // 1. Fail-closed environment & schema guard BEFORE any DB access.
  assertSafeDbTarget({ appEnv, nodeEnv, databaseName, operation: 'demo_seed' });

  if (!dbGateway || typeof dbGateway.withTransaction !== 'function') {
    throw new Error('runDemoSeed requires dbGateway.withTransaction');
  }
  if (typeof hashPassword !== 'function') {
    throw new Error('runDemoSeed requires hashPassword function (Argon2id in runtime)');
  }
  if (typeof demoPassword !== 'string' || demoPassword.length === 0) {
    const err = new Error(`Set ${DEFAULT_DEMO_PASSWORD_ENV} (synthetic academic password, >= 15 characters) before running demo seed`);
    err.code = 'DEMO_PASSWORD_REQUIRED';
    throw err;
  }
  if (demoPassword.length < 15) {
    throw new Error('Demo password must satisfy Password Policy V1 (>= 15 characters)');
  }

  const usersCatalog = buildDemoUsersCatalog();
  const summary = {};

  const senderRef = createSenderRefFactory(senderRefKey);
  // Refuse before writing anything when the key is missing.
  senderRef(0);

  // Compute the previous finalized UTC month dynamically so demo reports and aggregate snapshots
  // always satisfy finalized-period rules without drifting to stale hardcoded dates.
  const nowUtc = new Date();
  const prevMonthStartDate = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth() - 1, 1));
  const prevMonthEndDate = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), 0));
  const prevMonthBucket = `${prevMonthStartDate.getUTCFullYear()}-${String(prevMonthStartDate.getUTCMonth() + 1).padStart(2, '0')}`;
  const prevMonthStart = prevMonthStartDate.toISOString().slice(0, 10);
  const prevMonthEnd = prevMonthEndDate.toISOString().slice(0, 10);

  return dbGateway.withTransaction(async (tx) => {
    // 2. Live DB identity check inside the transaction.
    const [[dbRow]] = await tx.execute('SELECT DATABASE() AS db');
    const liveDb = String(dbRow?.db ?? '').trim().toLowerCase();
    const expectedDb = String(databaseName ?? '').trim().toLowerCase();
    if (!liveDb || liveDb !== expectedDb) {
      const err = new Error(`demo seed refused: live DATABASE() is "${liveDb || '<empty>'}", expected "${expectedDb}"`);
      err.code = 'DEV_SCHEMA_MISMATCH';
      throw err;
    }

    // Rows written by an older seed are brought to the current wording before they are looked up.
    await localizeDemoText(tx);

    // 3. Synthetic users + credentials + platform_role_grants
    const userIdsByEmail = new Map();
    for (const u of usersCatalog) {
      // A database seeded before the address change keeps its accounts; only their address moves.
      const formerEmail = u.email.replace(`@${DEMO_EMAIL_DOMAIN}`, `@${FORMER_DEMO_EMAIL_DOMAIN}`);
      await tx.execute(
        'UPDATE users SET email_normalized = ?, email_display = ?, updated_at = UTC_TIMESTAMP(3) WHERE public_id = ? AND email_normalized = ?',
        [u.email, u.email, u.publicId, formerEmail],
      );

      // A closed account loses its address, so the lookup below would try to insert the same public id again.
      const [closed] = await tx.execute("SELECT id FROM users WHERE public_id = ? AND status = 'closed' LIMIT 1", [u.publicId]);
      if (closed?.[0]) {
        const err = new Error(`demo seed stopped, nothing was written: the demo account ${u.email} has been closed. Reset the demo database, then run the seed again.`);
        err.code = 'DEMO_ACCOUNT_CLOSED';
        throw err;
      }
      const userId = await ensureRow(tx, {
        table: 'users',
        summary,
        selectSql: 'SELECT id FROM users WHERE email_normalized = ? LIMIT 1',
        selectParams: [u.email],
        insertSql: `INSERT INTO users (public_id, email_normalized, email_display, display_name, status, email_verified_at, created_at, updated_at)
                    VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        insertParams: [u.publicId, u.email, u.email, u.displayName],
      });
      userIdsByEmail.set(u.email, userId);

      const [existingCred] = await tx.execute('SELECT user_id AS id FROM credentials WHERE user_id = ? LIMIT 1', [userId]);
      if (existingCred && existingCred[0]) {
        recordCount(summary, 'credentials', 'unchanged');
      } else {
        const userPasswordHash = await hashPassword(demoPassword, { email: u.email, displayName: u.displayName });
        await tx.execute(
          `INSERT INTO credentials (user_id, password_hash, hash_algorithm, password_updated_at, created_at, updated_at)
           VALUES (?, ?, 'argon2id', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          [userId, userPasswordHash],
        );
        recordCount(summary, 'credentials', 'created');
      }

      for (const roleCode of u.platformRoles) {
        await ensureRow(tx, {
          table: 'platform_role_grants',
          summary,
          selectSql: "SELECT id FROM platform_role_grants WHERE user_id = ? AND role_code = ? AND status = 'active' LIMIT 1",
          selectParams: [userId, roleCode],
          insertSql: `INSERT INTO platform_role_grants (user_id, role_code, status, granted_at, created_at, updated_at)
                      VALUES (?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          insertParams: [userId, roleCode],
        });
      }
    }

    const platformAdminId = userIdsByEmail.get(`platform-admin@${DEMO_EMAIL_DOMAIN}`);
    const orgAdminId = userIdsByEmail.get(`org-admin@${DEMO_EMAIL_DOMAIN}`);
    const instructorId = userIdsByEmail.get(`instructor@${DEMO_EMAIL_DOMAIN}`);
    const mentorId = userIdsByEmail.get(`mentor@${DEMO_EMAIL_DOMAIN}`);
    const groupModId = userIdsByEmail.get(`group-mod@${DEMO_EMAIL_DOMAIN}`);

    // 4. Organizations
    const orgIdsBySlug = new Map();
    for (const org of DEMO_ENTITIES.organizations) {
      const orgId = await ensureRow(tx, {
        table: 'organizations',
        summary,
        selectSql: 'SELECT id FROM organizations WHERE slug = ? LIMIT 1',
        selectParams: [org.slug],
        insertSql: `INSERT INTO organizations (public_id, slug, name, description, status, created_by_user_id, verified_by_user_id, verified_at, suspended_at, suspend_reason, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), CASE WHEN ? = 'suspended' THEN UTC_TIMESTAMP(3) ELSE NULL END, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        insertParams: [
          org.publicId,
          org.slug,
          org.name,
          org.description,
          org.status,
          platformAdminId,
          platformAdminId,
          org.status,
          org.suspendReason,
        ],
      });
      orgIdsBySlug.set(org.slug, orgId);
    }
    const activeOrgId = orgIdsBySlug.get('demo-academy-active');
    const suspendedOrgId = orgIdsBySlug.get('demo-academy-suspended');

    // 5. Organization memberships + membership_roles (active org + suspended org sample)
    const membershipIdByEmail = new Map();
    for (const u of usersCatalog) {
      if (u.orgRoles.length === 0) continue;
      const userId = userIdsByEmail.get(u.email);
      const memId = await ensureRow(tx, {
        table: 'org_memberships',
        summary,
        selectSql: 'SELECT id FROM org_memberships WHERE user_id = ? AND organization_id = ? LIMIT 1',
        selectParams: [userId, activeOrgId],
        insertSql: `INSERT INTO org_memberships (user_id, organization_id, status, permission_version, assigned_by_user_id, created_at, updated_at)
                    VALUES (?, ?, 'active', 1, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        insertParams: [userId, activeOrgId, orgAdminId],
      });
      membershipIdByEmail.set(u.email, memId);
      for (const roleCode of u.orgRoles) {
        await ensureRow(tx, {
          table: 'membership_roles',
          summary,
          selectSql: 'SELECT id FROM membership_roles WHERE org_membership_id = ? AND role_code = ? LIMIT 1',
          selectParams: [memId, roleCode],
          insertSql: `INSERT INTO membership_roles (org_membership_id, role_code, status, assigned_by_user_id, created_at, updated_at)
                      VALUES (?, ?, 'active', ?, UTC_TIMESTAMP(3) - INTERVAL 60 DAY, UTC_TIMESTAMP(3) - INTERVAL 60 DAY)`,
          insertParams: [memId, roleCode, orgAdminId],
        });
      }
    }
    // Also attach org_admin & learner-a01 to the suspended org to demo.
    for (const email of [`org-admin@${DEMO_EMAIL_DOMAIN}`, `learner-a01@${DEMO_EMAIL_DOMAIN}`]) {
      const userId = userIdsByEmail.get(email);
      const roleCode = email.startsWith('org-admin') ? 'org_admin' : 'learner';
      const memId = await ensureRow(tx, {
        table: 'org_memberships',
        summary,
        selectSql: 'SELECT id FROM org_memberships WHERE user_id = ? AND organization_id = ? LIMIT 1',
        selectParams: [userId, suspendedOrgId],
        insertSql: `INSERT INTO org_memberships (user_id, organization_id, status, permission_version, assigned_by_user_id, created_at, updated_at)
                    VALUES (?, ?, 'active', 1, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        insertParams: [userId, suspendedOrgId, platformAdminId],
      });
      await ensureRow(tx, {
        table: 'membership_roles',
        summary,
        selectSql: 'SELECT id FROM membership_roles WHERE org_membership_id = ? AND role_code = ? LIMIT 1',
        selectParams: [memId, roleCode],
        insertSql: `INSERT INTO membership_roles (org_membership_id, role_code, status, assigned_by_user_id, created_at, updated_at)
                    VALUES (?, ?, 'active', ?, UTC_TIMESTAMP(3) - INTERVAL 60 DAY, UTC_TIMESTAMP(3) - INTERVAL 60 DAY)`,
        insertParams: [memId, roleCode, platformAdminId],
      });
    }

    // 6. Academic hierarchy (005 + 010)
    const unitIds = new Map();
    for (const unit of DEMO_ENTITIES.educationUnits) {
      const unitId = await ensureRow(tx, {
        table: 'education_units',
        summary,
        selectSql: 'SELECT id FROM education_units WHERE organization_id = ? AND code = ? LIMIT 1',
        selectParams: [activeOrgId, unit.code],
        insertSql: `INSERT INTO education_units (organization_id, code, name, status, created_at, updated_at)
                    VALUES (?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        insertParams: [activeOrgId, unit.code, unit.name],
      });
      unitIds.set(unit.code, unitId);
    }

    const programIds = new Map();
    for (const prog of DEMO_ENTITIES.programs) {
      const progId = await ensureRow(tx, {
        table: 'programs',
        summary,
        selectSql: 'SELECT id FROM programs WHERE organization_id = ? AND code = ? LIMIT 1',
        selectParams: [activeOrgId, prog.code],
        insertSql: `INSERT INTO programs (organization_id, education_unit_id, code, name, status, created_at, updated_at)
                    VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        insertParams: [activeOrgId, unitIds.get(prog.unitCode), prog.code, prog.name],
      });
      programIds.set(prog.code, progId);
    }

    const cohortIds = new Map();
    for (const c of DEMO_ENTITIES.cohorts) {
      const cohortId = await ensureRow(tx, {
        table: 'cohorts',
        summary,
        selectSql: 'SELECT id FROM cohorts WHERE organization_id = ? AND code = ? LIMIT 1',
        selectParams: [activeOrgId, c.code],
        insertSql: `INSERT INTO cohorts (organization_id, program_id, code, name, term_label, similarity_pool_key, status, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        insertParams: [activeOrgId, programIds.get(c.programCode), c.code, c.name, c.termLabel, c.similarityPoolKey],
      });
      cohortIds.set(c.code, cohortId);
    }

    // Cohort memberships (10 in Cohort A, 9 in Cohort B) & Instructor/Mentor assignments
    for (const u of usersCatalog) {
      if (!u.cohortCode) continue;
      const cohortId = cohortIds.get(u.cohortCode);
      const userId = userIdsByEmail.get(u.email);
      const memId = membershipIdByEmail.get(u.email);
      await ensureRow(tx, {
        table: 'cohort_memberships',
        summary,
        selectSql: 'SELECT id FROM cohort_memberships WHERE cohort_id = ? AND user_id = ? LIMIT 1',
        selectParams: [cohortId, userId],
        insertSql: `INSERT INTO cohort_memberships (cohort_id, org_membership_id, user_id, status, enrolled_at, created_at, updated_at)
                    VALUES (?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        insertParams: [cohortId, memId, userId],
      });
    }

    for (const c of DEMO_ENTITIES.cohorts) {
      const cohortId = cohortIds.get(c.code);
      for (const [email, scope] of [
        [`instructor@${DEMO_EMAIL_DOMAIN}`, 'instructor'],
        [`mentor@${DEMO_EMAIL_DOMAIN}`, 'mentor'],
      ]) {
        const userId = userIdsByEmail.get(email);
        const memId = membershipIdByEmail.get(email);
        await ensureRow(tx, {
          table: 'instructor_assignments',
          summary,
          selectSql: 'SELECT id FROM instructor_assignments WHERE cohort_id = ? AND user_id = ? AND role_scope = ? LIMIT 1',
          selectParams: [cohortId, userId, scope],
          insertSql: `INSERT INTO instructor_assignments (cohort_id, org_membership_id, user_id, organization_id, role_scope, status, assigned_at, created_at, updated_at)
                      VALUES (?, ?, ?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          insertParams: [cohortId, memId, userId, activeOrgId, scope],
        });
      }
    }

    // The organization shares two items with the demo employer; the role alone would show nothing.
    for (const shareCode of ['ORG_COMPARABLE_COHORT_PULSE', 'ORG_PUBLISHED_OUTCOMES']) {
      const membershipId = membershipIdByEmail.get(`employer@${DEMO_EMAIL_DOMAIN}`);
      await ensureRow(tx, {
        table: 'org_share_grants',
        summary,
        selectSql: 'SELECT id FROM org_share_grants WHERE org_membership_id = ? AND share_code = ? LIMIT 1',
        selectParams: [membershipId, shareCode],
        insertSql: `INSERT INTO org_share_grants (organization_id, org_membership_id, share_code, status, granted_by_user_id, granted_at)
                    VALUES (?, ?, ?, 'active', ?, UTC_TIMESTAMP(3))`,
        insertParams: [activeOrgId, membershipId, shareCode, userIdsByEmail.get(`org-admin@${DEMO_EMAIL_DOMAIN}`)],
      });
    }

    // 7. Market Intelligence SYNTHETIC_DEMO (002 + 012)
    const src = DEMO_ENTITIES.marketSource;
    const dataSourceId = await ensureRow(tx, {
      table: 'data_sources',
      summary,
      selectSql: 'SELECT id FROM data_sources WHERE source_key = ? LIMIT 1',
      selectParams: [src.sourceKey],
      insertSql: `INSERT INTO data_sources (source_key, name, source_kind, geography_default, tos_legal_basis, status, created_by_user_id, verified_by_user_id, verified_at, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [src.sourceKey, src.name, src.sourceKind, src.geographyDefault, src.tosLegalBasis, src.status, platformAdminId, platformAdminId],
    });

    const roleIds = new Map();
    for (const r of DEMO_ENTITIES.canonicalRoles) {
      const id = await ensureRow(tx, {
        table: 'canonical_roles',
        summary,
        selectSql: 'SELECT id FROM canonical_roles WHERE code = ? LIMIT 1',
        selectParams: [r.code],
        insertSql: `INSERT INTO canonical_roles (code, name, domain_track, status, created_at, updated_at)
                    VALUES (?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        insertParams: [r.code, r.name, r.domainTrack],
      });
      roleIds.set(r.code, id);
    }

    const skillIds = new Map();
    for (const s of DEMO_ENTITIES.canonicalSkills) {
      const id = await ensureRow(tx, {
        table: 'canonical_skills',
        summary,
        selectSql: 'SELECT id FROM canonical_skills WHERE code = ? LIMIT 1',
        selectParams: [s.code],
        insertSql: `INSERT INTO canonical_skills (code, name, category, status, created_at, updated_at)
                    VALUES (?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        insertParams: [s.code, s.name, s.category],
      });
      skillIds.set(s.code, id);
    }

    const seRoleId = roleIds.get('demo-software-engineer');
    for (const sCode of ['demo-javascript', 'demo-sql', 'demo-testing']) {
      await ensureRow(tx, {
        table: 'role_skill_requirements',
        summary,
        selectSql: 'SELECT id FROM role_skill_requirements WHERE canonical_role_id = ? AND canonical_skill_id = ? LIMIT 1',
        selectParams: [seRoleId, skillIds.get(sCode)],
        insertSql: `INSERT INTO role_skill_requirements (canonical_role_id, canonical_skill_id, importance_tier, weight_pct, created_at, updated_at)
                    VALUES (?, ?, 'core_required', 33.33, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        insertParams: [seRoleId, skillIds.get(sCode)],
      });
    }

    const postingId = await ensureRow(tx, {
      table: 'job_postings',
      summary,
      selectSql: 'SELECT id FROM job_postings WHERE data_source_id = ? AND external_record_id = ? LIMIT 1',
      selectParams: [dataSourceId, 'DEMO-POSTING-001'],
      insertSql: `INSERT INTO job_postings (data_source_id, external_record_id, title, company_name, canonical_role_id, career_level, geography_scope, location_label, description_summary, freshness_status, is_active, collected_at, created_at, updated_at)
                  VALUES (?, 'DEMO-POSTING-001', 'Junior Software Engineer (SYNTHETIC_DEMO)', 'Demo Employer Co.', ?, 'junior', 'vn_eligible_remote', 'Remote (Vietnam)', 'Tin tuyển dụng minh họa, chỉ dùng cho mục đích học tập.', 'unknown', 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [dataSourceId, seRoleId],
    });
    await ensureRow(tx, {
      table: 'job_posting_skills',
      summary,
      selectSql: 'SELECT id FROM job_posting_skills WHERE job_posting_id = ? AND canonical_skill_id = ? LIMIT 1',
      selectParams: [postingId, skillIds.get('demo-javascript')],
      insertSql: `INSERT INTO job_posting_skills (job_posting_id, canonical_skill_id, extraction_source, created_at, updated_at)
                  VALUES (?, ?, 'manual', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [postingId, skillIds.get('demo-javascript')],
    });

    const reportId = await ensureRow(tx, {
      table: 'market_reports',
      summary,
      selectSql: 'SELECT id FROM market_reports WHERE public_id = ? LIMIT 1',
      selectParams: [demoUuid(301)],
      insertSql: `INSERT INTO market_reports (public_id, canonical_role_id, geography_scope, period_start_date, period_end_date, sample_size, freshness_unknown_count, provenance_summary, metrics_snapshot_json, generated_by_user_id, generated_at, created_at, updated_at)
                  VALUES (?, ?, 'vn_eligible_remote', ?, ?, 1, 1, 'SYNTHETIC_DEMO dữ liệu minh họa cho học tập; không phản ánh tuyển dụng thực tế.', ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [demoUuid(301), seRoleId, prevMonthStart, prevMonthEnd, JSON.stringify({ badge: DEMO_SYNTHETIC_BADGE, topSkill: 'JavaScript', count: 1 }), platformAdminId],
    });
    await ensureRow(tx, {
      table: 'market_report_sources',
      summary,
      selectSql: 'SELECT id FROM market_report_sources WHERE market_report_id = ? AND data_source_id = ? LIMIT 1',
      selectParams: [reportId, dataSourceId],
      insertSql: `INSERT INTO market_report_sources (market_report_id, data_source_id, record_count_contributed, created_at, updated_at)
                  VALUES (?, ?, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [reportId, dataSourceId],
    });

    // 8. Personal Growth sample (004 + 010)
    const sampleLearnerEmail = `learner-a01@${DEMO_EMAIL_DOMAIN}`;
    const sampleLearnerId = userIdsByEmail.get(sampleLearnerEmail);
    await ensureRow(tx, {
      table: 'learner_profiles',
      summary,
      selectSql: 'SELECT id FROM learner_profiles WHERE user_id = ? LIMIT 1',
      selectParams: [sampleLearnerId],
      insertSql: `INSERT INTO learner_profiles (user_id, headline, bio, headline_visibility, bio_visibility, created_at, updated_at)
                  VALUES (?, 'Demo Software Engineering Learner', 'SYNTHETIC_DEMO learner profile.', 'org_reviewers', 'private', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [sampleLearnerId],
    });
    const goalId = await ensureRow(tx, {
      table: 'career_goals',
      summary,
      selectSql: 'SELECT id FROM career_goals WHERE owner_user_id = ? AND title = ? LIMIT 1',
      selectParams: [sampleLearnerId, 'DEMO: Sẵn sàng cho vị trí Backend Junior'],
      insertSql: `INSERT INTO career_goals (owner_user_id, canonical_role_id, title, current_level, is_primary, status, created_at, updated_at)
                  VALUES (?, ?, 'DEMO: Sẵn sàng cho vị trí Backend Junior', 'beginner', 1, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [sampleLearnerId, seRoleId],
    });
    const userSkillId = await ensureRow(tx, {
      table: 'user_skills',
      summary,
      selectSql: 'SELECT id FROM user_skills WHERE owner_user_id = ? AND canonical_skill_id = ? LIMIT 1',
      selectParams: [sampleLearnerId, skillIds.get('demo-javascript')],
      insertSql: `INSERT INTO user_skills (owner_user_id, canonical_skill_id, proficiency_level, verification_status, created_at, updated_at)
                  VALUES (?, ?, 'intermediate', 'self_reported', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [sampleLearnerId, skillIds.get('demo-javascript')],
    });
    const evidenceId = await ensureRow(tx, {
      table: 'skill_evidence',
      summary,
      selectSql: 'SELECT id FROM skill_evidence WHERE owner_user_id = ? AND title = ? LIMIT 1',
      selectParams: [sampleLearnerId, 'DEMO: Bài tập API JavaScript'],
      insertSql: `INSERT INTO skill_evidence (owner_user_id, user_skill_id, title, evidence_type, description, evidence_url, visibility, review_status, status, redaction_state, created_at, updated_at)
                  VALUES (?, ?, 'DEMO: Bài tập API JavaScript', 'github', 'Minh chứng minh họa, chỉ gồm một liên kết.', 'https://example.invalid/demo-js-exercise', 'shared_scoped', 'pending_review', 'active', 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [sampleLearnerId, userSkillId],
    });
    await ensureRow(tx, {
      table: 'membership_scoped_shares',
      summary,
      selectSql: 'SELECT id FROM membership_scoped_shares WHERE skill_evidence_id = ? AND org_membership_id = ? LIMIT 1',
      selectParams: [evidenceId, membershipIdByEmail.get(sampleLearnerEmail)],
      insertSql: `INSERT INTO membership_scoped_shares (skill_evidence_id, owner_user_id, org_membership_id, organization_id, share_status, shared_at, created_at, updated_at)
                  VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [evidenceId, sampleLearnerId, membershipIdByEmail.get(sampleLearnerEmail), activeOrgId],
    });
    // The attempt belongs to a skill that has a check in the catalog, so its history can be explained.
    const checkedSkillId = await ensureRow(tx, {
      table: 'user_skills',
      summary,
      selectSql: 'SELECT id FROM user_skills WHERE owner_user_id = ? AND canonical_skill_id = ? LIMIT 1',
      selectParams: [sampleLearnerId, skillIds.get('nodejs-backend')],
      insertSql: `INSERT INTO user_skills (owner_user_id, canonical_skill_id, proficiency_level, verification_status, created_at, updated_at)
                  VALUES (?, ?, 'beginner', 'self_reported', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [sampleLearnerId, skillIds.get('nodejs-backend')],
    });
    await ensureRow(tx, {
      table: 'skill_check_attempts',
      summary,
      selectSql: 'SELECT id FROM skill_check_attempts WHERE owner_user_id = ? AND idempotency_key = ? LIMIT 1',
      selectParams: [sampleLearnerId, 'demo-seed-attempt-001'],
      insertSql: `INSERT INTO skill_check_attempts (owner_user_id, user_skill_id, skill_check_code, skill_check_version, idempotency_key, score_pct, passed, submitted_at, created_at, updated_at)
                  VALUES (?, ?, 'check-nodejs-backend', '1.0', 'demo-seed-attempt-001', 80, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [sampleLearnerId, checkedSkillId],
    });
    const roadmapId = await ensureRow(tx, {
      table: 'roadmaps',
      summary,
      selectSql: 'SELECT id FROM roadmaps WHERE owner_user_id = ? AND title = ? LIMIT 1',
      selectParams: [sampleLearnerId, 'DEMO: Lộ trình Full Stack 8 tuần'],
      insertSql: `INSERT INTO roadmaps (owner_user_id, career_goal_id, title, created_at, updated_at)
                  VALUES (?, ?, 'DEMO: Lộ trình Full Stack 8 tuần', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [sampleLearnerId, goalId],
    });
    await ensureRow(tx, {
      table: 'roadmap_items',
      summary,
      selectSql: 'SELECT id FROM roadmap_items WHERE roadmap_id = ? AND item_order = 1 LIMIT 1',
      selectParams: [roadmapId],
      insertSql: `INSERT INTO roadmap_items (roadmap_id, canonical_skill_id, title, item_order, priority, status, created_at, updated_at)
                  VALUES (?, ?, 'DEMO: Ôn phép JOIN và chỉ mục SQL', 1, 'high', 'in_progress', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [roadmapId, skillIds.get('demo-sql')],
    });

    // 9. Learning Pulses (N=10 boundary: Cohort A = 10 distinct users, Cohort B = 9 distinct users)
    for (const u of usersCatalog) {
      if (!u.cohortCode) continue;
      const cohortId = cohortIds.get(u.cohortCode);
      const userId = userIdsByEmail.get(u.email);
      await ensureRow(tx, {
        table: 'learning_pulses',
        summary,
        selectSql: 'SELECT id FROM learning_pulses WHERE user_id = ? AND cohort_id = ? LIMIT 1',
        selectParams: [userId, cohortId],
        insertSql: `INSERT INTO learning_pulses (user_id, organization_id, cohort_id, confidence_score, difficulty_level, notes, progress_note, difficult_topic, needs_help, submitted_at, created_at, updated_at)
                    VALUES (?, ?, ?, 4, 2, 'DEMO: Check-in minh họa', 'Đã làm các bài lab chính', 'Xử lý bất đồng bộ', 0, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        insertParams: [userId, activeOrgId, cohortId],
      });
    }

    // 10. Learning Support safe feedback + case (0 raw approvalRef tokens!)
    const feedbackPublicId = demoUuid(401);
    const feedbackId = await ensureRow(tx, {
      table: 'feedback_submissions',
      summary,
      selectSql: 'SELECT id FROM feedback_submissions WHERE public_id = ? LIMIT 1',
      selectParams: [feedbackPublicId],
      insertSql: `INSERT INTO feedback_submissions (public_id, organization_id, cohort_id, target_recipient_user_id, audience_scope, topic, body, display_period_bucket, created_at, updated_at)
                  VALUES (?, ?, ?, ?, 'anonymous_mode', 'DEMO: Nhịp độ buổi lab', 'DEMO: Góp ý ẩn danh, mong buổi lab đi chậm hơn một chút.', ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [feedbackPublicId, activeOrgId, cohortIds.get('DEMO-COHORT-VISIBLE-10'), instructorId, prevMonthBucket],
    });
    // The linkage is write-only for the runtime account, so presence is read from the pseudonym row.
    const [existingRef] = await tx.execute('SELECT id FROM feedback_sender_refs WHERE feedback_id = ? LIMIT 1', [feedbackId]);
    await ensureRow(tx, {
      table: 'feedback_restricted_linkages',
      summary,
      selectSql: existingRef[0] ? 'SELECT id FROM feedback_sender_refs WHERE feedback_id = ? LIMIT 1' : 'SELECT id FROM feedback_sender_refs WHERE feedback_id = ? AND 1 = 0',
      selectParams: [feedbackId],
      insertSql: `INSERT INTO feedback_restricted_linkages (feedback_id, sender_user_id, linkage_status, created_at, updated_at)
                  VALUES (?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [feedbackId, sampleLearnerId],
    });
    await ensureRow(tx, {
      table: 'feedback_sender_refs',
      summary,
      selectSql: 'SELECT id FROM feedback_sender_refs WHERE feedback_id = ? LIMIT 1',
      selectParams: [feedbackId],
      insertSql: 'INSERT INTO feedback_sender_refs (feedback_id, sender_ref) VALUES (?, ?)',
      insertParams: [feedbackId, senderRef(sampleLearnerId)],
    });
    const caseRef = demoUuid(402);
    const supportCaseId = await ensureRow(tx, {
      table: 'support_cases',
      summary,
      selectSql: 'SELECT id FROM support_cases WHERE case_ref = ? LIMIT 1',
      selectParams: [caseRef],
      insertSql: `INSERT INTO support_cases (case_ref, feedback_id, organization_id, assigned_handler_user_id, status, created_at, updated_at)
                  VALUES (?, ?, ?, ?, 'assigned', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [caseRef, feedbackId, activeOrgId, mentorId],
    });
    await ensureRow(tx, {
      table: 'case_status_history',
      summary,
      selectSql: "SELECT id FROM case_status_history WHERE support_case_id = ? AND to_status = 'assigned' LIMIT 1",
      selectParams: [supportCaseId],
      insertSql: `INSERT INTO case_status_history (support_case_id, from_status, to_status, changed_by_user_id, actor_role_label, reason_text, created_at, updated_at)
                  VALUES (?, 'received', 'assigned', ?, 'org_admin', 'DEMO: Phân công ban đầu', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [supportCaseId, orgAdminId],
    });

    // 11. Education Intelligence (010): snapshot N=10 visible + snapshot N=9 primary_suppressed + proposal + YSWD
    const visibleCohortId = cohortIds.get('DEMO-COHORT-VISIBLE-10');
    const suppressedCohortId = cohortIds.get('DEMO-COHORT-SUPPRESSED-9');
    const snapshotId = await ensureRow(tx, {
      table: 'aggregate_snapshots',
      summary,
      selectSql: "SELECT id FROM aggregate_snapshots WHERE organization_id = ? AND cohort_id = ? AND report_catalogue_code = 'COHORT_PULSE_CONFIDENCE' AND period_bucket_key = ? LIMIT 1",
      selectParams: [activeOrgId, visibleCohortId, prevMonthBucket],
      insertSql: `INSERT INTO aggregate_snapshots (organization_id, program_id, cohort_id, report_catalogue_code, period_bucket_key, distinct_contributors_count, suppression_state, metrics_payload_json, computed_at, created_at, updated_at)
                  VALUES (?, ?, ?, 'COHORT_PULSE_CONFIDENCE', ?, 10, 'visible', ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [activeOrgId, programIds.get('DEMO-PROG-SE'), visibleCohortId, prevMonthBucket, JSON.stringify({ meanConfidence: 4.0, responseCount: 10, calcMethod: 'per_person' })],
    });
    await ensureRow(tx, {
      table: 'aggregate_snapshots',
      summary,
      selectSql: "SELECT id FROM aggregate_snapshots WHERE organization_id = ? AND cohort_id = ? AND report_catalogue_code = 'COHORT_PULSE_CONFIDENCE' AND period_bucket_key = ? LIMIT 1",
      selectParams: [activeOrgId, suppressedCohortId, prevMonthBucket],
      insertSql: `INSERT INTO aggregate_snapshots (organization_id, program_id, cohort_id, report_catalogue_code, period_bucket_key, distinct_contributors_count, suppression_state, metrics_payload_json, computed_at, created_at, updated_at)
                  VALUES (?, ?, ?, 'COHORT_PULSE_CONFIDENCE', ?, 9, 'primary_suppressed', NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [activeOrgId, programIds.get('DEMO-PROG-SE'), suppressedCohortId, prevMonthBucket],
    });
    const proposalId = await ensureRow(tx, {
      table: 'improvement_proposals',
      summary,
      selectSql: 'SELECT id FROM improvement_proposals WHERE organization_id = ? AND title = ? LIMIT 1',
      selectParams: [activeOrgId, 'DEMO: Thêm buổi lab gỡ lỗi bất đồng bộ có hướng dẫn'],
      insertSql: `INSERT INTO improvement_proposals (organization_id, cohort_id, aggregate_snapshot_id, owner_user_id, created_by_user_id, title, problem_summary, evidence_summary, status, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, 'DEMO: Thêm buổi lab gỡ lỗi bất đồng bộ có hướng dẫn', 'Số liệu check-in cho thấy người học gặp khó với xử lý bất đồng bộ.', 'Dựa trên bản tổng hợp đủ ngưỡng 10 người.', 'under_review', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [activeOrgId, visibleCohortId, snapshotId, instructorId, instructorId],
    });
    await ensureRow(tx, {
      table: 'proposal_updates',
      summary,
      selectSql: "SELECT id FROM proposal_updates WHERE improvement_proposal_id = ? AND new_status = 'under_review' LIMIT 1",
      selectParams: [proposalId],
      insertSql: `INSERT INTO proposal_updates (improvement_proposal_id, author_user_id, previous_status, new_status, note_text, created_at, updated_at)
                  VALUES (?, ?, 'draft', 'under_review', 'DEMO: Đã gửi duyệt.', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [proposalId, instructorId],
    });
    await ensureRow(tx, {
      table: 'you_said_we_did_items',
      summary,
      selectSql: 'SELECT id FROM you_said_we_did_items WHERE organization_id = ? AND summary_headline = ? LIMIT 1',
      selectParams: [activeOrgId, 'DEMO: Thêm giờ hỏi đáp ngoài buổi học'],
      insertSql: `INSERT INTO you_said_we_did_items (organization_id, cohort_id, improvement_proposal_id, summary_headline, status, action_or_reason, published_by_user_id, published_at, created_at, updated_at)
                  VALUES (?, ?, ?, 'DEMO: Thêm giờ hỏi đáp ngoài buổi học', 'under_review', 'Đang chờ duyệt đề xuất buổi lab có hướng dẫn (dữ liệu minh họa).', ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [activeOrgId, visibleCohortId, proposalId, orgAdminId],
    });

    // 12. Community (005 + 008 + 014) with valid owner, group_moderator & nested comments
    const groupId = await ensureRow(tx, {
      table: 'study_groups',
      summary,
      selectSql: 'SELECT id FROM study_groups WHERE public_id = ? LIMIT 1',
      selectParams: [demoUuid(501)],
      insertSql: `INSERT INTO study_groups (public_id, visibility, organization_id, name, topic, description, created_by_user_id, status, created_at, updated_at)
                  VALUES (?, 'public', NULL, 'DEMO JavaScript Study Group', 'JavaScript & Testing', 'Nhóm học công khai minh họa.', ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [demoUuid(501), instructorId],
    });
    for (const u of usersCatalog) {
      if (!u.communityRole) continue;
      await ensureRow(tx, {
        table: 'group_memberships',
        summary,
        selectSql: 'SELECT id FROM group_memberships WHERE study_group_id = ? AND user_id = ? LIMIT 1',
        selectParams: [groupId, userIdsByEmail.get(u.email)],
        insertSql: `INSERT INTO group_memberships (study_group_id, user_id, role_code, status, joined_at, created_at, updated_at)
                    VALUES (?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        insertParams: [groupId, userIdsByEmail.get(u.email), u.communityRole],
      });
    }
    const postId = await ensureRow(tx, {
      table: 'community_posts',
      summary,
      selectSql: 'SELECT id FROM community_posts WHERE study_group_id = ? AND title = ? LIMIT 1',
      selectParams: [groupId, 'DEMO: Viết unit test bất đồng bộ sao cho rõ ràng?'],
      insertSql: `INSERT INTO community_posts (study_group_id, author_user_id, post_type, title, body, visibility_status, created_at, updated_at)
                  VALUES (?, ?, 'q_and_a', 'DEMO: Viết unit test bất đồng bộ sao cho rõ ràng?', 'Mọi người thường tổ chức test cho hàm bất đồng bộ như thế nào?', 'visible', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [groupId, sampleLearnerId],
    });
    const comment1Id = await ensureRow(tx, {
      table: 'post_comments',
      summary,
      selectSql: 'SELECT id FROM post_comments WHERE community_post_id = ? AND parent_comment_id IS NULL AND author_user_id = ? LIMIT 1',
      selectParams: [postId, groupModId],
      insertSql: `INSERT INTO post_comments (community_post_id, parent_comment_id, depth, author_user_id, body, visibility_status, created_at, updated_at)
                  VALUES (?, NULL, 1, ?, 'DEMO: Giữ cho test ổn định và độc lập với nhau.', 'visible', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [postId, groupModId],
    });
    await ensureRow(tx, {
      table: 'post_comments',
      summary,
      selectSql: 'SELECT id FROM post_comments WHERE community_post_id = ? AND parent_comment_id = ? LIMIT 1',
      selectParams: [postId, comment1Id],
      insertSql: `INSERT INTO post_comments (community_post_id, parent_comment_id, depth, author_user_id, body, visibility_status, created_at, updated_at)
                  VALUES (?, ?, 2, ?, 'DEMO: Cảm ơn bạn, mình làm được rồi!', 'visible', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      insertParams: [postId, comment1Id, sampleLearnerId],
    });

    // 13. Onboarding progress baseline (010) — context-scoped PENDING markers so every demo account is greeted once
    for (const u of usersCatalog) {
      const userId = userIdsByEmail.get(u.email);
      const programKeys = [];
      if (u.platformRoles.length === 0) programKeys.push('learnloop-core');
      if (u.platformRoles.includes('platform_admin')) programKeys.push('learnloop-core:platform:platform_admin');
      if (u.platformRoles.includes('platform_moderator')) programKeys.push('learnloop-core:platform:platform_moderator');
      for (const role of u.orgRoles) {
        programKeys.push(`learnloop-core:org:${activeOrgId}:${role}`);
      }
      if (u.communityRole === 'group_moderator' || u.communityRole === 'group_owner') {
        programKeys.push(`learnloop-core:group:${groupId}:group_moderator`);
      }
      for (const programKey of new Set(programKeys)) {
        await ensureRow(tx, {
          table: 'user_onboarding_progress',
          summary,
          selectSql: 'SELECT id FROM user_onboarding_progress WHERE user_id = ? AND program_key = ? LIMIT 1',
          selectParams: [userId, programKey],
          insertSql: `INSERT INTO user_onboarding_progress (user_id, program_key, latest_completed_version, dismissed_major_version, created_at, updated_at)
                      VALUES (?, ?, NULL, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          insertParams: [userId, programKey],
        });
      }
    }

    return Object.freeze({
      namespace: DEMO_SEED_NAMESPACE,
      databaseName: liveDb,
      roleCoverage: CANONICAL_DEMO_ROLES,
      cohortPrivacyFixture: Object.freeze({
        visibleCohortCode: 'DEMO-COHORT-VISIBLE-10',
        visibleDistinctContributors: 10,
        suppressedCohortCode: 'DEMO-COHORT-SUPPRESSED-9',
        suppressedDistinctContributors: 9,
      }),
      summary,
    });
  });
}

export function parseDemoSeedArgs(argv = []) {
  if (argv.length === 0) return { confirmedDatabase: null };
  if (argv.length === 2 && argv[0] === '--confirm-database' && typeof argv[1] === 'string' && argv[1].length > 0) {
    return { confirmedDatabase: argv[1] };
  }
  const err = new Error('Usage: node db/seeds/demo/seed-demo.js --confirm-database learnloop_dev');
  err.code = 'SEED_ARGS_INVALID';
  throw err;
}

export function buildDemoCliConnectionOptions(env, createTlsOptions) {
  const appEnv = env?.APP_ENV;
  const nodeEnv = env?.NODE_ENV;
  const databaseName = env?.MYSQL_DATABASE;
  assertSafeDbTarget({ appEnv, nodeEnv, databaseName, operation: 'demo_seed' });
  const tlsOptions = createTlsOptions({
    networkHost: env.MYSQL_HOST,
    port: Number(env.MYSQL_PORT),
    tlsServerName: env.MYSQL_TLS_SERVER_NAME,
    caPath: env.MYSQL_SSL_CA,
  });
  return {
    ...tlsOptions,
    user: env.MYSQL_USER,
    password: env.MYSQL_PASSWORD,
    database: databaseName,
    timezone: 'Z',
    dateStrings: ['DATE'],
    multipleStatements: false,
  };
}

async function runCli(argv = process.argv.slice(2)) {
  const { confirmedDatabase } = parseDemoSeedArgs(argv);
  const appEnv = process.env.APP_ENV;
  const nodeEnv = process.env.NODE_ENV;
  const databaseName = process.env.MYSQL_DATABASE;
  const normalizedTarget = typeof databaseName === 'string' ? databaseName.trim().toLowerCase() : '';
  const normalizedConfirm = typeof confirmedDatabase === 'string' ? confirmedDatabase.trim().toLowerCase() : '';
  if (!normalizedConfirm || normalizedConfirm !== normalizedTarget) {
    const err = new Error(`demo seed requires explicit --confirm-database ${normalizedTarget || '<learnloop_dev|learnloop_demo*>'}`);
    err.code = 'DEV_CONFIRMATION_REQUIRED';
    throw err;
  }
  assertSafeDbTarget({ appEnv, nodeEnv, databaseName, operation: 'demo_seed' });

  const demoPassword = process.env[DEFAULT_DEMO_PASSWORD_ENV];
  if (typeof demoPassword !== 'string' || demoPassword.length < 15) {
    const err = new Error(`Set ${DEFAULT_DEMO_PASSWORD_ENV} (synthetic academic password, >= 15 characters) before running demo seed`);
    err.code = 'DEMO_PASSWORD_REQUIRED';
    throw err;
  }

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const { createMysqlTlsConnectionOptions } = await import(
    pathToFileURL(path.join(rootDir, 'backend/src/db/mysql-tls.js')).href
  );
  const { hashNewPassword } = await import(
    pathToFileURL(path.join(rootDir, 'backend/src/modules/identity/password.service.js')).href
  );
  const { createRequire } = await import('node:module');
  const req = createRequire(path.join(rootDir, 'backend/package.json'));
  const mysql = await import(pathToFileURL(req.resolve('mysql2/promise')).href);

  const connOptions = buildDemoCliConnectionOptions(process.env, createMysqlTlsConnectionOptions);
  const conn = await mysql.default.createConnection(connOptions);
  let connectionTainted = false;

  try {
    await conn.execute("SET time_zone = '+00:00'");
    const dbGateway = {
      async withTransaction(fn) {
        await conn.beginTransaction();
        try {
          const result = await fn(conn);
          await conn.commit();
          return result;
        } catch (err) {
          try {
            await conn.rollback();
          } catch {
            connectionTainted = true;
          }
          throw err;
        }
      },
    };
    const result = await runDemoSeed({
      dbGateway,
      appEnv,
      nodeEnv,
      databaseName,
      demoPassword,
      hashPassword: (raw, ctx) => hashNewPassword(raw, ctx),
    });
    // Content for every screen, in its own transaction so the core fixtures stay as tested.
    const { runShowcaseSeed } = await import('./seed-showcase.js');
    const showcase = await runShowcaseSeed({ dbGateway, appEnv, nodeEnv, databaseName });
    console.log(JSON.stringify({ ...result, showcase: showcase.created }, null, 2));
  } finally {
    if (connectionTainted) conn.destroy();
    else await conn.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch((err) => {
    console.error(`[DEMO SEED ERROR] ${err.code || 'SEED_FAILED'}: ${err.message}`);
    process.exit(1);
  });
}
