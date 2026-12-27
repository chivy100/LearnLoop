/** Older proposals against a real, disposable MySQL schema: no self-approval, two reviews when the author is unknown. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { parseEnv } from '../../src/config/env.js';
import { createDbGateway } from '../../src/db/gateway.js';
import { createImprovementProposalsService } from '../../src/modules/education/proposals.service.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';

const optedIn = process.env.LEARNLOOP_MYSQL_INTEGRATION === '1';

test('[GATED MYSQL INTEGRATION] proposal approval separates author, beneficiary and reviewers', {
  timeout: 60_000,
  skip: optedIn ? false : 'Requires explicit LEARNLOOP_MYSQL_INTEGRATION=1; default suite never connects to MySQL',
}, async (t) => {
  assert.equal(process.env.LEARNLOOP_MYSQL_INTEGRATION_CONFIRM, 'learnloop_test');
  const config = parseEnv(process.env);
  assert.equal(config.MYSQL_DATABASE, 'learnloop_test');
  assert.ok(![3307, 3308].includes(config.MYSQL_PORT));
  const db = createDbGateway({ config });
  t.after(() => db.close());
  const service = createImprovementProposalsService({ dbGateway: db, auditWriter: createAuditWriter() });
  const q = async (sql, params = []) => (await db.withConnection((c) => c.execute(sql, params)))[0];

  const orgPublicId = randomUUID();
  const founder = (await q("INSERT INTO users (public_id, email_normalized, email_display, display_name, status) VALUES (?, ?, ?, 'founder', 'active')", [randomUUID(), `d6-${orgPublicId}@example.invalid`, 'founder@example.invalid'])).insertId;
  const org = (await q("INSERT INTO organizations (public_id, name, slug, status, created_by_user_id) VALUES (?, 'Old proposal test', ?, 'approved', ?)", [orgPublicId, `d6-${orgPublicId}`, founder])).insertId;
  const staff = async (label, role = 'org_admin') => {
    const publicId = randomUUID();
    const email = `d6-${label}-${publicId}@example.invalid`;
    const id = (await q("INSERT INTO users (public_id, email_normalized, email_display, display_name, status, email_verified_at) VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3))", [publicId, email, email, label])).insertId;
    const membership = (await q("INSERT INTO org_memberships (organization_id, user_id, status, assigned_by_user_id) VALUES (?, ?, 'active', ?)", [org, id, founder])).insertId;
    await q("INSERT INTO membership_roles (org_membership_id, role_code, status, assigned_by_user_id) VALUES (?, ?, 'active', ?)", [membership, role, founder]);
    return { id, membership, auth: { userId: id, tokenVersion: '1' } };
  };
  const author = await staff('author');
  const owner = await staff('owner');
  const [r1, r2, r3] = [await staff('r1'), await staff('r2'), await staff('r3')];
  const outsider = await staff('outsider', 'instructor');
  const learner = await staff('learner', 'learner');

  const call = (name, who, extra) => service[name]({ authContext: who.auth, organizationId: orgPublicId, ...extra });
  const create = async (who) => (await call('create', who, { payload: { title: 'T', problemSummary: 'P', evidenceSummary: 'E', ownerUserId: String(owner.id) } })).id;
  const move = (who, proposalId, status) => call('transition', who, { proposalId, payload: { status } });
  const review = (who, proposalId, decision = 'approve') => call('review', who, { proposalId, payload: { decision, reason: 'checked' } });
  const legacy = async (status = 'under_review') => {
    const id = await create(author);
    await move(author, id, 'under_review');
    await q('UPDATE improvement_proposals SET created_by_user_id = NULL, status = ? WHERE id = ?', [status, id]);
    return id;
  };
  const refuses = (promise, code) => assert.rejects(promise, (error) => { assert.equal(error.code, code, `${error.code}: ${error.message}`); return true; });
  const row = async (id) => (await q('SELECT status, created_by_user_id FROM improvement_proposals WHERE id = ?', [id]))[0];

  await (async () => {
    await t.test('a new proposal: neither its author nor the person running it approves it', async () => {
      const id = await create(author);
      await move(author, id, 'under_review');
      await refuses(move(author, id, 'approved'), 'RECUSAL_REQUIRED');
      await refuses(move(owner, id, 'approved'), 'RECUSAL_REQUIRED');
      await refuses(call('transition', r1, { proposalId: id, payload: { status: 'approved', ownerUserId: String(r1.id) } }), 'RECUSAL_REQUIRED');
      await refuses(review(r1, id), 'STATE_CONFLICT');
      assert.equal((await move(r1, id, 'approved')).status, 'approved');
    });

    await t.test('unknown author: one review is not enough and one person cannot give two', async () => {
      const id = await legacy();
      await refuses(move(r1, id, 'approved'), 'TWO_REVIEWS_REQUIRED');
      assert.equal((await review(r1, id)).approvingReviews, 1);
      await refuses(review(r1, id), 'ALREADY_DECIDED');
      await refuses(move(r1, id, 'approved'), 'TWO_REVIEWS_REQUIRED');
    });

    await t.test('unknown author: participants, the beneficiary and non-staff do not review', async () => {
      const id = await legacy();
      await refuses(review(author, id), 'RECUSAL_REQUIRED');
      await refuses(review(owner, id), 'RECUSAL_REQUIRED');
      await refuses(review(learner, id), 'FORBIDDEN');
      // An instructor only decides about the cohorts they teach; this proposal is for the whole organization.
      await refuses(review(outsider, id), 'FORBIDDEN');
      assert.equal((await review(r3, id, 'recuse')).approvingReviews, 0);
      await refuses(review(r3, id), 'ALREADY_DECIDED');
    });

    await t.test('unknown author: two independent reviews, then one of them approves', async () => {
      const id = await legacy();
      await review(r1, id);
      await review(r2, id);
      await refuses(move(r3, id, 'approved'), 'RECUSAL_REQUIRED');
      assert.equal((await move(r2, id, 'approved')).status, 'approved');
      assert.equal((await row(id)).created_by_user_id, null, 'no author is made up');
      const saved = await q('SELECT reviewer_user_id, decision, reason, created_at FROM proposal_reviews WHERE improvement_proposal_id = ? ORDER BY id', [id]);
      assert.deepEqual(saved.map((item) => [String(item.reviewer_user_id), item.decision, item.reason]), [[String(r1.id), 'approve', 'checked'], [String(r2.id), 'approve', 'checked']]);
      assert.ok(saved.every((item) => item.created_at));
      const audits = await q("SELECT actor_user_id FROM audit_logs WHERE action_code = 'EDU_PROPOSAL_REVIEWED' AND target_ref = ?", [id]);
      assert.equal(audits.length, 2);
    });

    await t.test('unknown author: a rejection blocks, and a reviewer who lost the role stops counting', async () => {
      const rejected = await legacy();
      await review(r1, rejected);
      await review(r2, rejected);
      await review(r3, rejected, 'reject');
      await refuses(move(r1, rejected, 'approved'), 'STATE_CONFLICT');

      const stale = await legacy();
      await review(r1, stale);
      await review(r3, stale);
      await q("UPDATE membership_roles SET status = 'revoked' WHERE org_membership_id = ?", [r3.membership]);
      await refuses(move(r1, stale, 'approved'), 'TWO_REVIEWS_REQUIRED');
      await q("UPDATE membership_roles SET status = 'active' WHERE org_membership_id = ?", [r3.membership]);
    });

    await t.test('reviews given at the same moment both count', async () => {
      const id = await legacy();
      await Promise.all([review(r1, id), review(r2, id)]);
      assert.equal((await move(r1, id, 'approved')).status, 'approved');
    });

    await t.test('an older approved proposal keeps its history', async () => {
      const unknown = await legacy('approved');
      await refuses(move(r1, unknown, 'in_progress'), 'PROPOSAL_OWNER_ONLY');
      assert.equal((await move(owner, unknown, 'in_progress')).status, 'in_progress');
      assert.equal((await row(unknown)).created_by_user_id, null);
      const known = await create(author);
      await move(author, known, 'under_review');
      await move(r1, known, 'approved');
      await refuses(move(author, known, 'in_progress'), 'PROPOSAL_OWNER_ONLY');
      assert.equal((await move(owner, known, 'in_progress')).status, 'in_progress');
    });
  })();
});
