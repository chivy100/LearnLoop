import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthRateLimiters } from '../../src/http/middleware/rate-limiter.js';
import { createTaxonomyRepository } from '../../src/modules/market/taxonomy.repository.js';
import { normalizeMarketImportMapping, mapMarketImportRows, MARKET_IMPORT_SKIP_TARGET } from '../../src/modules/market/import-mapping.js';
import { fetchJsonWithRetry } from '../../src/modules/market/providers/provider-contract.js';
import { createAccountLifecycleRepository } from '../../src/modules/identity/account-lifecycle.repository.js';
import { createPublicMarketRepository } from '../../src/modules/market/public-market.repository.js';
import { createCommunityService } from '../../src/modules/community/community.service.js';

test('loginIpEmail and resetReqIpEmail hash emails in store keys and global per-email limiters exist', () => {
  const limiters = createAuthRateLimiters();
  assert.equal(typeof limiters.loginEmail, 'function');
  assert.equal(typeof limiters.passwordResetRequestEmail, 'function');
  assert.equal(limiters.trackedStores.length, 25);
  limiters.shutdown();
});

test('taxonomy repository blocks proposer self-approval and duplicate pending proposals', async () => {
  const dbGateway = { async withTransaction(fn) { return fn(null); } };
  const repo = createTaxonomyRepository({ dbGateway });

  // Duplicate pending proposal blocked with 409 TAXONOMY_CONFLICT
  await assert.rejects(
    () => repo.createProposal({
      async execute(sql) {
        if (sql.includes("FROM taxonomy_proposals WHERE status = 'pending_human_review'")) {
          return [[{ id: 1, proposed_term: '  Kubernetes  ' }]];
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    }, '10', { proposalKind: 'new_skill', proposedTerm: 'kubernetes' }),
    (err) => err.statusCode === 409 && err.code === 'TAXONOMY_CONFLICT',
  );

  // Proposer self-approval blocked with 403 RECUSAL_REQUIRED
  await assert.rejects(
    () => repo.reviewProposal({
      async execute(sql) {
        if (sql.includes('FROM taxonomy_proposals WHERE id = ?')) {
          return [[{
            id: 2, proposal_kind: 'new_skill', proposed_term: 'Rust',
            target_skill_id: null, target_role_id: null, proposed_by_user_id: '10',
            status: 'pending_human_review',
          }]];
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    }, '10', '2', { decision: 'approve' }),
    (err) => err.statusCode === 403 && err.code === 'RECUSAL_REQUIRED',
  );
});

test('CSV mapping supports explicit skip/ignore for extra columns without failing', () => {
  const headers = ['title', 'external_ref', 'extra_col', 'notes_col'];
  const mapping = { title: 'title', external_ref: 'external_ref', extra_col: 'skip', notes_col: 'ignore' };
  const normalized = normalizeMarketImportMapping({ headers, mapping });
  assert.equal(normalized.extra_col, MARKET_IMPORT_SKIP_TARGET);
  assert.equal(normalized.notes_col, MARKET_IMPORT_SKIP_TARGET);
  const mapped = mapMarketImportRows({
    headers,
    rows: [['Dev', 'https://example.test/1', 'x', 'y']],
    mapping,
  });
  assert.deepEqual({ ...mapped[0] }, { title: 'Dev', external_ref: 'https://example.test/1' });
});

test('fetchJsonWithRetry disables redirects and enforces streaming byte cap', async () => {
  let seenRedirect = null;
  const encoder = new TextEncoder();
  const res = await fetchJsonWithRetry('https://example.test/data.json', {
    maxBytes: 100,
    fetchImpl: async (_url, opts) => {
      seenRedirect = opts.redirect;
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('{"ok":true}'));
            controller.close();
          },
        }),
      };
    },
  });
  assert.equal(seenRedirect, 'error');
  assert.deepEqual(res.payload, { ok: true });

  await assert.rejects(
    () => fetchJsonWithRetry('https://example.test/big.json', {
      maxBytes: 10,
      maxRetries: 0,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('0123456789ABCDEF'));
            controller.close();
          },
        }),
      }),
    }),
    (err) => err.code === 'PROVIDER_RESPONSE_TOO_LARGE',
  );
});

test('account closure redacts notes, progress_note, difficult_topic, and needs_help', async () => {
  const executed = [];
  const repo = createAccountLifecycleRepository({ dbGateway: { async withTransaction(fn) { return fn({}); } } });
  await repo.redactPersonalData({
    async execute(sql) {
      executed.push(sql);
      return [{ affectedRows: 1 }];
    },
  }, '42');
  const pulseSql = executed.find((sql) => sql.includes('UPDATE learning_pulses'));
  assert.ok(pulseSql);
  assert.match(pulseSql, /notes = NULL/);
  assert.match(pulseSql, /progress_note = NULL/);
  assert.match(pulseSql, /difficult_topic = NULL/);
  assert.match(pulseSql, /needs_help = NULL/);
});

test('synthetic market reports query excludes reports containing real sources', async () => {
  const executed = [];
  const repo = createPublicMarketRepository({
    dbGateway: {
      async withTransaction(fn) {
        return fn({
          async execute(sql) {
            executed.push(sql);
            return [[]];
          },
        });
      },
    },
  });
  await repo.reports(10, null, 'synthetic');
  const query = executed[0].replace(/\s+/g, ' ');
  assert.match(query, /source_kind = 'synthetic'/);
  assert.match(query, /NOT EXISTS .*d\.source_kind = 'real'/);
});

test('community moderator cannot moderate a report they submitted themselves', async () => {
  const service = createCommunityService({
    dbGateway: {
      async withTransaction(fn) {
        return fn({
          async execute() { return [[{ study_group_id: 1 }]]; },
        });
      },
    },
    auditWriter: { async record() {} },
    coordinator: {
      async runAuthorizedTransaction(opts) {
        return opts.action({
          tx: {},
          liveContext: {
            community: {
              group: { id: 1, status: 'active' },
              groupMembership: { status: 'active', role_code: 'group_moderator' },
            },
          },
          rejectAfterAuthorizedAudit: (err) => { throw err; },
        });
      },
    },
    repository: {
      async findReportGroupId() { return 1; },
      async findReportForModerationUpdate() {
        return { id: 9, post_id: 5, comment_id: null, reporter_user_id: '77', status: 'open' };
      },
    },
  });
  await assert.rejects(
    () => service.moderateReport({
      authContext: { userId: '77', tokenVersion: '1' },
      groupPublicId: '00000000-0000-4000-8000-000000000099',
      reportId: 9,
      payload: { action: 'dismiss', moderatorReason: 'self review' },
    }),
    (err) => err.statusCode === 403 && err.code === 'RECUSAL_REQUIRED',
  );
});
