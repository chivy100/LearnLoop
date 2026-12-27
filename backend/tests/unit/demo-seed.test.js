import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDemoCliConnectionOptions,
  buildDemoUsersCatalog,
  CANONICAL_DEMO_ROLES,
  DEMO_EMAIL_DOMAIN,
  DEMO_ENTITIES,
  DEMO_SYNTHETIC_BADGE,
  parseDemoSeedArgs,
  runDemoSeed,
} from '../../../db/seeds/demo/seed-demo.js';
import { createMysqlTlsConnectionOptions } from '../../../backend/src/db/mysql-tls.js';

const TEST_SYNTHETIC_PASSWORD = 'Test-Only-Synthetic-Passphrase-2026!';

function createStatefulMockDbGateway({ liveDb = 'learnloop_dev', failOnTable = null } = {}) {
  let state = { tables: new Map(), nextId: 1 };

  function tableOf(map, name) {
    if (!map.has(name)) map.set(name, []);
    return map.get(name);
  }

  function extractTable(sql, verb) {
    const m = new RegExp(`^${verb}\\s+(?:INTO\\s+|FROM\\s+)?([a-z_]+)`, 'i').exec(sql.trim());
    return m ? m[1] : 'unknown';
  }

  return {
    getCounts() {
      const out = {};
      for (const [k, v] of state.tables.entries()) out[k] = v.length;
      return out;
    },
    seedExternalRow(table, row) {
      tableOf(state.tables, table).push(row);
    },
    getExternalRows(table) {
      return [...tableOf(state.tables, table)];
    },
    async withTransaction(fn) {
      const working = {
        tables: new Map([...state.tables.entries()].map(([k, v]) => [k, structuredClone(v)])),
        nextId: state.nextId,
      };
      const tx = {
        async execute(sql, params = []) {
          const q = sql.replace(/\s+/g, ' ').trim();
          if (/\b(?:TRUNCATE|DROP)\b/i.test(q)) {
            throw new Error(`Forbidden DDL in seed: ${q}`);
          }
          if (q === 'SELECT DATABASE() AS db') {
            return [[{ db: liveDb }]];
          }
          // The fake never holds former addresses, so the address move matches nothing.
          if (q.startsWith('UPDATE users SET email_normalized')) return [{ affectedRows: 0 }];
          // Likewise no older English sentences, so the rewording matches nothing.
          if (/^UPDATE [a-z_]+ SET [a-z_]+ = \? WHERE [a-z_]+ = \?$/u.test(q)) return [{ affectedRows: 0 }];
          if (q.startsWith('SELECT ')) {
            const table = /FROM\s+([a-z_]+)/i.exec(q)?.[1];
            const rows = tableOf(working.tables, table);
            const match = rows.find((r) => JSON.stringify(r._key) === JSON.stringify(params));
            return [match ? [{ id: match.id }] : []];
          }
          if (q.startsWith('INSERT INTO ')) {
            const table = extractTable(q, 'INSERT');
            if (failOnTable && table === failOnTable) {
              throw new Error(`SIMULATED_SEED_FAILURE_${table}`);
            }
            const id = working.nextId++;
            // Key each inserted row by the exact WHERE columns used in the preceding SELECT of seed-demo.js
            const key = (() => {
              switch (table) {
                case 'users': return [params[1]];
                case 'credentials': return [params[0]];
                case 'platform_role_grants': return [params[0], params[1]];
                case 'organizations': return [params[1]];
                case 'org_memberships': return [params[0], params[1]];
                case 'membership_roles': return [params[0], params[1]];
                case 'education_units': return [params[0], params[1]];
                case 'programs': return [params[0], params[2]];
                case 'cohorts': return [params[0], params[2]];
                case 'cohort_memberships': return [params[0], params[2]];
                case 'instructor_assignments': return [params[0], params[2], params[4]];
                case 'data_sources': return [params[0]];
                case 'canonical_roles': return [params[0]];
                case 'canonical_skills': return [params[0]];
                case 'role_skill_requirements': return [params[0], params[1]];
                case 'job_postings': return [params[0], 'DEMO-POSTING-001'];
                case 'job_posting_skills': return [params[0], params[1]];
                case 'market_reports': return [params[0]];
                case 'market_report_sources': return [params[0], params[1]];
                case 'learner_profiles': return [params[0]];
                case 'career_goals': return [params[0], 'DEMO: Sẵn sàng cho vị trí Backend Junior'];
                case 'user_skills': return [params[0], params[1]];
                case 'skill_evidence': return [params[0], 'DEMO: Bài tập API JavaScript'];
                case 'membership_scoped_shares': return [params[0], params[2]];
                case 'org_share_grants': return [params[1], params[2]];
                case 'skill_check_attempts': return [params[0], 'demo-seed-attempt-001'];
                case 'roadmaps': return [params[0], 'DEMO: Lộ trình Full Stack 8 tuần'];
                case 'roadmap_items': return [params[0]];
                case 'learning_pulses': return [params[0], params[2]];
                case 'feedback_submissions': return [params[0]];
                case 'feedback_restricted_linkages': return [params[0]];
                case 'feedback_sender_refs': return [params[0]];
                case 'support_cases': return [params[0]];
                case 'case_status_history': return [params[0]];
                case 'aggregate_snapshots': return [params[0], params[2], params[3]];
                case 'improvement_proposals': return [params[0], 'DEMO: Thêm buổi lab gỡ lỗi bất đồng bộ có hướng dẫn'];
                case 'proposal_updates': return [params[0]];
                case 'you_said_we_did_items': return [params[0], 'DEMO: Thêm giờ hỏi đáp ngoài buổi học'];
                case 'study_groups': return [params[0]];
                case 'group_memberships': return [params[0], params[1]];
                case 'community_posts': return [params[0], 'DEMO: Viết unit test bất đồng bộ sao cho rõ ràng?'];
                case 'post_comments': return [params[0], params[1]];
                case 'user_onboarding_progress': return [params[0], params[1]];
                default: return params;
              }
            })();
            tableOf(working.tables, table).push({ id, _key: key, sql: q, params });
            return [{ insertId: id, affectedRows: 1 }];
          }
          throw new Error(`Unexpected SQL in seed mock: ${q}`);
        },
      };
      const result = await fn(tx);
      state = working;
      return result;
    },
  };
}

test('covers all 8 canonical roles with strictly synthetic identities (0 PII)', () => {
  const users = buildDemoUsersCatalog();
  const seenRoles = new Set();
  for (const u of users) {
    assert.ok(u.email.endsWith(`@${DEMO_EMAIL_DOMAIN}`), `non-synthetic email: ${u.email}`);
    u.platformRoles.forEach((r) => seenRoles.add(r));
    u.orgRoles.forEach((r) => seenRoles.add(r));
    if (u.communityRole) seenRoles.add(u.communityRole);
  }
  for (const role of CANONICAL_DEMO_ROLES) {
    assert.ok(seenRoles.has(role), `missing canonical role: ${role}`);
  }
  assert.equal(DEMO_ENTITIES.organizations.some((o) => o.status === 'approved'), true);
  assert.equal(DEMO_ENTITIES.organizations.some((o) => o.status === 'suspended'), true);
  assert.equal(DEMO_ENTITIES.marketSource.sourceKind, 'synthetic');
  assert.equal(DEMO_SYNTHETIC_BADGE, 'SYNTHETIC_DEMO');

  const cohortA = users.filter((u) => u.cohortCode === 'DEMO-COHORT-VISIBLE-10');
  const cohortB = users.filter((u) => u.cohortCode === 'DEMO-COHORT-SUPPRESSED-9');
  assert.equal(new Set(cohortA.map((u) => u.email)).size, 10);
  assert.equal(new Set(cohortB.map((u) => u.email)).size, 9);
  assert.equal(users.filter((u) => u.cohortCode === 'DEMO-COHORT-PARTNER-10').length, 10);
});

test('env-guard fails closed on learnloop_test, demo_express, staging, and production', async () => {
  for (const cfg of [
    { appEnv: 'test', nodeEnv: 'test', databaseName: 'learnloop_test' },
    { appEnv: 'development', nodeEnv: 'development', databaseName: 'demo_express' },
    { appEnv: 'production', nodeEnv: 'production', databaseName: 'learnloop_dev' },
    { appEnv: 'staging', nodeEnv: 'production', databaseName: 'learnloop_dev' },
  ]) {
    let touched = false;
    await assert.rejects(
      () => runDemoSeed({
        ...cfg,
        demoPassword: TEST_SYNTHETIC_PASSWORD,
    senderRefKey: 'k'.repeat(43),
        hashPassword: async () => 'mock-argon2id',
        dbGateway: { async withTransaction() { touched = true; } },
      }),
    );
    assert.equal(touched, false, `must not touch DB for ${JSON.stringify(cfg)}`);
  }

  // Missing password fails closed before DB access
  await assert.rejects(
    () => runDemoSeed({
      appEnv: 'development',
      nodeEnv: 'development',
      databaseName: 'learnloop_dev',
      demoPassword: '',
      hashPassword: async () => 'mock-argon2id',
      dbGateway: { async withTransaction() { throw new Error('must not touch DB'); } },
    }),
    (err) => err.code === 'DEMO_PASSWORD_REQUIRED',
  );

  // Missing APP_ENV/NODE_ENV and missing MYSQL_SSL_CA fail closed in CLI options builder
  assert.throws(() => buildDemoCliConnectionOptions({
    NODE_ENV: 'development',
    MYSQL_DATABASE: 'learnloop_dev',
    MYSQL_HOST: '127.0.0.1',
    MYSQL_PORT: '3307',
  }, createMysqlTlsConnectionOptions));
  assert.throws(() => buildDemoCliConnectionOptions({
    APP_ENV: 'development',
    NODE_ENV: 'development',
    MYSQL_DATABASE: 'learnloop_dev',
    MYSQL_HOST: '127.0.0.1',
    MYSQL_PORT: '3307',
    MYSQL_TLS_SERVER_NAME: 'ChivasV',
  }, createMysqlTlsConnectionOptions));
  assert.deepEqual(parseDemoSeedArgs(['--confirm-database', 'learnloop_dev']), { confirmedDatabase: 'learnloop_dev' });
  assert.deepEqual(parseDemoSeedArgs(['--confirm-database', 'learnloop_demo_fresh']), { confirmedDatabase: 'learnloop_demo_fresh' });
  assert.throws(() => parseDemoSeedArgs(['--bad-flag']), (err) => err.code === 'SEED_ARGS_INVALID');
});

test('allows explicitly confirmed learnloop_demo_* scratch schema while blocking learnloop_prod', async () => {
  const freshDb = createStatefulMockDbGateway({ liveDb: 'learnloop_demo_fresh' });
  const result = await runDemoSeed({
    dbGateway: freshDb,
    appEnv: 'development',
    nodeEnv: 'development',
    databaseName: 'learnloop_demo_fresh',
    demoPassword: TEST_SYNTHETIC_PASSWORD,
    senderRefKey: 'k'.repeat(43),
    hashPassword: async () => '$argon2id$mock-fresh',
  });
  assert.equal(result.databaseName, 'learnloop_demo_fresh');
  assert.equal(freshDb.getCounts().users, 38);

  await assert.rejects(
    () => runDemoSeed({
      dbGateway: createStatefulMockDbGateway({ liveDb: 'learnloop_prod' }),
      appEnv: 'development',
      nodeEnv: 'development',
      databaseName: 'learnloop_prod',
      demoPassword: TEST_SYNTHETIC_PASSWORD,
    senderRefKey: 'k'.repeat(43),
      hashPassword: async () => '$argon2id$mock-prod',
    }),
    (err) => err.code === 'DEV_SCHEMA_MISMATCH',
  );
});

test('live DATABASE guard aborts before any insert if connected schema != learnloop_dev', async () => {
  const dbGateway = createStatefulMockDbGateway({ liveDb: 'learnloop_test' });
  await assert.rejects(
    () => runDemoSeed({
      dbGateway,
      appEnv: 'development',
      nodeEnv: 'development',
      databaseName: 'learnloop_dev',
      demoPassword: TEST_SYNTHETIC_PASSWORD,
    senderRefKey: 'k'.repeat(43),
      hashPassword: async () => 'mock-argon2id',
    }),
    (err) => err.code === 'DEV_SCHEMA_MISMATCH',
  );
  assert.deepEqual(dbGateway.getCounts(), {});
});

test('runs idempotently across 2 runs with per-user hashes, 10/9 cohort pulses, external row preservation, and 0 raw approvalRef', async () => {
  const dbGateway = createStatefulMockDbGateway({ liveDb: 'learnloop_dev' });
  dbGateway.seedExternalRow('users', { id: 9999, _key: ['existing-operator@example.test'], params: [] });

  let hashCalls = 0;
  const hashFn = async () => `$argon2id$mock-salt-${++hashCalls}`;

  const run1 = await runDemoSeed({
    dbGateway,
    appEnv: 'development',
    nodeEnv: 'development',
    databaseName: 'learnloop_dev',
    demoPassword: TEST_SYNTHETIC_PASSWORD,
    senderRefKey: 'k'.repeat(43),
    hashPassword: hashFn,
  });
  const counts1 = dbGateway.getCounts();
  assert.equal(counts1.users, 39); // 1 external + 38 synthetic
  assert.equal(counts1.credentials, 38);
  assert.equal(hashCalls, 38); // unique salt/hash per user credential row
  assert.equal(counts1.learning_pulses, 29); // 10 + 10 visible, 9 suppressed
  assert.equal(counts1.aggregate_snapshots, 2); // visible N=10 + primary_suppressed N=9
  assert.equal(counts1.support_exceptional_approvals ?? 0, 0); // zero raw approvalRef tokens seeded
  assert.ok(run1.summary.users.created === 38);

  const cohorts = dbGateway.getExternalRows('cohorts');
  const cohortAId = cohorts.find((c) => c.params[2] === 'DEMO-COHORT-VISIBLE-10')?.id;
  const cohortBId = cohorts.find((c) => c.params[2] === 'DEMO-COHORT-SUPPRESSED-9')?.id;
  const pulses = dbGateway.getExternalRows('learning_pulses');
  assert.equal(pulses.filter((p) => p.params[2] === cohortAId).length, 10);
  assert.equal(pulses.filter((p) => p.params[2] === cohortBId).length, 9);

  const snapshots = dbGateway.getExternalRows('aggregate_snapshots');
  assert.equal(snapshots.some((s) => s.sql.includes("'visible'") && s.params[2] === cohortAId), true);
  assert.equal(snapshots.some((s) => s.sql.includes("'primary_suppressed'") && s.params[2] === cohortBId), true);

  const creds = dbGateway.getExternalRows('credentials');
  assert.equal(new Set(creds.map((c) => c.params[1])).size, 38);

  const run2 = await runDemoSeed({
    dbGateway,
    appEnv: 'development',
    nodeEnv: 'development',
    databaseName: 'learnloop_dev',
    demoPassword: TEST_SYNTHETIC_PASSWORD,
    senderRefKey: 'k'.repeat(43),
    hashPassword: hashFn,
  });
  assert.equal(hashCalls, 38); // unchanged credentials must not re-hash on run 2
  const counts2 = dbGateway.getCounts();
  assert.deepEqual(counts2, counts1);
  for (const [table, stats] of Object.entries(run2.summary)) {
    assert.equal(stats.created, 0, `run 2 must create 0 duplicate rows in ${table}`);
  }
  assert.equal(dbGateway.getExternalRows('users').some((r) => r.id === 9999), true);
});

test('rolls back entire transaction on mid-flight error', async () => {
  const dbGateway = createStatefulMockDbGateway({ liveDb: 'learnloop_dev', failOnTable: 'study_groups' });
  await assert.rejects(
    () => runDemoSeed({
      dbGateway,
      appEnv: 'development',
      nodeEnv: 'development',
      databaseName: 'learnloop_dev',
      demoPassword: TEST_SYNTHETIC_PASSWORD,
    senderRefKey: 'k'.repeat(43),
      hashPassword: async () => '$argon2id$mock-hash',
    }),
    /SIMULATED_SEED_FAILURE_study_groups/,
  );
  assert.deepEqual(dbGateway.getCounts(), {});
});

test('a closed demo account stops the seed with a clear message before anything is written', async () => {
  const gateway = createStatefulMockDbGateway();
  const [first] = buildDemoUsersCatalog();
  gateway.seedExternalRow('users', { id: 9999, public_id: first.publicId, status: 'closed' });
  await assert.rejects(
    runDemoSeed({
      dbGateway: { withTransaction: (fn) => gateway.withTransaction((tx) => fn({
        execute: async (sql, params) => (/status = 'closed'/u.test(sql) ? [[{ id: 9999 }]] : tx.execute(sql, params)),
      })) },
      hashPassword: async () => 'hash', demoPassword: TEST_SYNTHETIC_PASSWORD, senderRefKey: 'k'.repeat(43),
      appEnv: 'development', nodeEnv: 'development', databaseName: 'learnloop_dev',
    }),
    { code: 'DEMO_ACCOUNT_CLOSED' },
  );
  assert.deepEqual(gateway.getCounts(), { users: 1 });
});
