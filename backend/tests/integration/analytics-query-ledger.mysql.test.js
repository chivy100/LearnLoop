/** against a real, disposable MySQL schema: the ledger is shared, persistent and checked under a lock. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { parseEnv } from '../../src/config/env.js';
import { createDbGateway } from '../../src/db/gateway.js';
import { parsePeriodBucket } from '../../src/modules/education/report-catalogue.js';
import { MAX_ENTRIES_PER_ACTOR, MAX_ENTRIES_PER_SCOPE, createQueryLedger } from '../../src/modules/education/query-ledger.js';

const optedIn = process.env.LEARNLOOP_MYSQL_INTEGRATION === '1';
const secret = 'test-only-ledger-secret-0123456789-abcdef';

test('[GATED MYSQL INTEGRATION] aggregate report ledger', {
  skip: optedIn ? false : 'Requires explicit LEARNLOOP_MYSQL_INTEGRATION=1; default suite never connects to MySQL',
}, async (t) => {
  assert.equal(process.env.LEARNLOOP_MYSQL_INTEGRATION_CONFIRM, 'learnloop_test');
  const config = parseEnv(process.env);
  assert.equal(config.MYSQL_DATABASE, 'learnloop_test');
  assert.ok(![3307, 3308].includes(config.MYSQL_PORT));

  const open = () => createDbGateway({ config });
  let db = open();
  t.after(() => db.close());
  const q = async (sql, params = []) => (await db.withConnection((c) => c.execute(sql, params)))[0];
  const actor = async () => {
    const publicId = randomUUID();
    const email = `g05-${publicId}@example.invalid`;
    return (await q("INSERT INTO users (public_id, email_normalized, email_display, display_name, status, email_verified_at) VALUES (?, ?, ?, 'g05', 'active', UTC_TIMESTAMP(3))", [publicId, email, email])).insertId;
  };
  const organization = async () => {
    const publicId = randomUUID();
    return (await q("INSERT INTO organizations (public_id, name, slug, status, created_by_user_id) VALUES (?, 'G05', ?, 'approved', ?)", [publicId, `g05-${publicId}`, alice])).insertId;
  };
  const people = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `person-${from + i}`);
  const period = (bucket) => parsePeriodBucket(bucket, { now: new Date('2027-06-01') });
  const [alice, bob] = [await actor(), await actor()];

  // Each call is its own transaction with its own ledger object, as a separate application instance would be.
  const admit = (org, who, groups, { bucket = '2026-11', reportCode = 'COHORT_PULSE_CONFIDENCE', gateway = db, ledger = createQueryLedger({ secret }) } = {}) => gateway.withTransaction(
    (tx) => ledger.admit({ tx, organizationId: org, actorUserId: who, reportCode, period: period(bucket), groups }),
  );
  const blocked = (promise, code = 'PRIVACY_DIFFERENCING_BLOCKED') => assert.rejects(promise, (error) => { assert.equal(error.code, code, error.message); return true; });
  const entries = async (org) => Number((await q('SELECT COUNT(*) AS n FROM analytics_query_releases WHERE organization_id = ?', [org]))[0].n);

  await (async () => {
    await t.test('repeats are allowed and stored once; differences of 1 to 9 are refused', async () => {
      const org = await organization();
      assert.equal((await admit(org, alice, [people(1, 20)])).recorded, 1);
      assert.equal((await admit(org, alice, [people(1, 20)])).recorded, 0);
      await blocked(admit(org, alice, [people(1, 21)]));
      await blocked(admit(org, alice, [people(1, 29)]));
      await blocked(admit(org, alice, [people(1, 11)]));
      assert.equal(await entries(org), 1, 'a refused report leaves nothing behind');
      assert.equal((await admit(org, alice, [people(1, 30)])).recorded, 1, 'ten more people is allowed');
      assert.equal((await admit(org, alice, [people(100, 112)])).recorded, 1, 'a disjoint group is allowed');
    });

    await t.test('within-response overlapping cells differing by 1 to 9 are refused atomically', async () => {
      const org = await organization();
      await blocked(admit(org, alice, [people(1, 20), people(1, 21)]));
      await blocked(admit(org, alice, [people(1, 20), people(1, 29)]));
      assert.equal(await entries(org), 0, 'rejected multi-cell response must not write anything');
      assert.equal((await admit(org, alice, [people(1, 20), people(1, 30)])).recorded, 2);
      assert.equal((await admit(org, alice, [people(200, 212), people(300, 312)])).recorded, 2);
    });

    await t.test('another account, another report of the dataset and an overlapping period are correlated', async () => {
      const org = await organization();
      await admit(org, alice, [people(1, 20)]);
      await blocked(admit(org, bob, [people(1, 25)]));
      await blocked(admit(org, bob, [people(1, 25)], { reportCode: 'ORG_COMPARABLE_COHORT_PULSE' }));
      await blocked(admit(org, bob, [people(1, 25)], { bucket: '2026-Q4' }));
      assert.equal((await admit(org, bob, [people(1, 25)], { bucket: '2026-09' })).recorded, 1, 'periods that do not overlap');
      assert.equal((await admit(org, bob, [people(1, 25)], { reportCode: 'COHORT_FEEDBACK_TOPICS' })).recorded, 1, 'the other dataset');
      assert.equal((await admit(await organization(), bob, [people(1, 25)])).recorded, 1, 'another organization');
    });

    await t.test('two concurrent reports that would isolate one person: only one is shown', async () => {
      for (let round = 0; round < 5; round += 1) {
        const org = await organization();
        const results = await Promise.allSettled([admit(org, alice, [people(1, 20)]), admit(org, bob, [people(1, 21)])]);
        assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
        assert.equal(await entries(org), 1);
      }
    });

    await t.test('a restart forgets nothing and contributors are not stored', async () => {
      const org = await organization();
      await admit(org, alice, [people(1, 20)]);
      await db.close();
      db = open();
      await blocked(admit(org, bob, [people(1, 21)]));
      const [row] = await q('SELECT member_tokens, TIMESTAMPDIFF(HOUR, created_at, expires_at) AS hours FROM analytics_query_releases WHERE organization_id = ?', [org]);
      assert.ok(!JSON.stringify(row.member_tokens).includes('person-'));
      assert.equal(Number(row.hours), 24);
    });

    await t.test('another server secret produces other tokens', async () => {
      const [one, two] = [await organization(), await organization()];
      await admit(one, alice, [people(1, 12)]);
      await admit(two, alice, [people(1, 12)], { ledger: createQueryLedger({ secret: `${secret}-other` }) });
      const [a, b] = await q('SELECT member_tokens FROM analytics_query_releases WHERE organization_id IN (?, ?) ORDER BY organization_id', [one, two]);
      assert.notDeepEqual(a.member_tokens, b.member_tokens);
      assert.throws(() => createQueryLedger({ secret: 'short' }));
    });

    await t.test('expired entries no longer count and are removed', async () => {
      const org = await organization();
      await admit(org, alice, [people(1, 20)]);
      // The application account cannot change entries, so put the same entry back with a past expiry.
      const [row] = await q('SELECT dataset, fingerprint, actor_user_id, period_start, period_end, member_tokens FROM analytics_query_releases WHERE organization_id = ?', [org]);
      await q('DELETE FROM analytics_query_releases WHERE organization_id = ?', [org]);
      await q('INSERT INTO analytics_query_releases (organization_id, dataset, fingerprint, actor_user_id, period_start, period_end, member_tokens, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 SECOND))', [org, row.dataset, row.fingerprint, row.actor_user_id, row.period_start, row.period_end, JSON.stringify(row.member_tokens)]);
      assert.equal((await admit(org, alice, [people(1, 21)])).recorded, 1);
      assert.equal(await entries(org), 1);
    });

    await t.test('the limit refuses instead of forgetting', async () => {
      const org = await organization();
      for (let i = 0; i < MAX_ENTRIES_PER_ACTOR; i += 1) await admit(org, alice, [people(i * 100 + 1, i * 100 + 12)]);
      await blocked(admit(org, alice, [people(90001, 90012)]), 'QUERY_BUDGET_EXCEEDED');
      assert.equal((await admit(org, alice, [people(1, 12)])).recorded, 0, 'an already shown report still opens');
      assert.equal((await admit(org, bob, [people(90001, 90012)])).recorded, 1);
    });

    await t.test('the organization limit holds across accounts', async () => {
      const org = await organization();
      const actors = [alice, bob];
      while (actors.length * MAX_ENTRIES_PER_ACTOR < MAX_ENTRIES_PER_SCOPE + MAX_ENTRIES_PER_ACTOR) actors.push(await actor());
      for (let i = 0; i < MAX_ENTRIES_PER_SCOPE; i += 1) await admit(org, actors[Math.floor(i / MAX_ENTRIES_PER_ACTOR)], [people(i * 100 + 1, i * 100 + 12)]);
      assert.equal(await entries(org), MAX_ENTRIES_PER_SCOPE);
      await blocked(admit(org, actors.at(-1), [people(900001, 900012)]), 'QUERY_BUDGET_EXCEEDED');
      assert.equal((await admit(org, actors.at(-1), [people(1, 12)])).recorded, 0);
    });

    await t.test('two application instances with their own pools share one ledger', async () => {
      const other = open();
      try {
        for (let round = 0; round < 10; round += 1) {
          const org = await organization();
          const results = await Promise.allSettled([admit(org, alice, [people(1, 20)]), admit(org, bob, [people(1, 21)], { gateway: other })]);
          assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
          assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'PRIVACY_DIFFERENCING_BLOCKED');
          await blocked(admit(org, alice, [people(1, 22)], { gateway: other }));
        }
      } finally {
        await other.close();
      }
    });

    await t.test('if the ledger cannot be written the report fails', async () => {
      await assert.rejects(admit(999999999, alice, [people(1, 20)]));
      const broken = { withTransaction: async () => { throw new Error('database unavailable'); } };
      await assert.rejects(admit(1, alice, [people(1, 20)], { gateway: broken }), /database unavailable/);
    });
  })();
});
