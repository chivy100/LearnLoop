/** Study groups against a real, disposable MySQL schema: exactly one owner, offers, blocking, own content, archive. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { parseEnv } from '../../src/config/env.js';
import { createDbGateway } from '../../src/db/gateway.js';
import { createCommunityService } from '../../src/modules/community/community.service.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { createOrgAssignmentService } from '../../src/modules/trust-governance/org-assignment.service.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { createPlatformAdminReadService } from '../../src/modules/trust-governance/platform-admin-read.service.js';
import { createPlatformOrganizationService } from '../../src/modules/trust-governance/platform-organization.service.js';

const optedIn = process.env.LEARNLOOP_MYSQL_INTEGRATION === '1';

test('[GATED MYSQL INTEGRATION] a study group keeps one owner, and members keep control of their content', {
  timeout: 60_000,
  skip: optedIn ? false : 'Requires explicit LEARNLOOP_MYSQL_INTEGRATION=1; default suite never connects to MySQL',
}, async (t) => {
  assert.equal(process.env.LEARNLOOP_MYSQL_INTEGRATION_CONFIRM, 'learnloop_test');
  const config = parseEnv(process.env);
  assert.equal(config.MYSQL_DATABASE, 'learnloop_test');
  assert.ok(![3307, 3308].includes(config.MYSQL_PORT));
  const db = createDbGateway({ config });
  t.after(() => db.close());
  const auditWriter = createAuditWriter();
  const coordinator = createAuthzTransactionCoordinator({ dbGateway: db, auditWriter, policyEvaluator: evaluateAuthorization });
  const service = createCommunityService({ dbGateway: db, coordinator, auditWriter });
  const orgs = createOrgAssignmentService({ dbGateway: db, coordinator, auditWriter });
  const q = async (sql, params = []) => (await db.withConnection((c) => c.execute(sql, params)))[0];
  const refuses = (promise, code) => assert.rejects(promise, (error) => { assert.equal(error.code, code, `${error.code}: ${error.message}`); return true; });

  const person = async (label) => {
    const publicId = randomUUID();
    const email = `d4-${label}-${publicId}@example.invalid`;
    const id = (await q("INSERT INTO users (public_id, email_normalized, email_display, display_name, status, email_verified_at) VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3))", [publicId, email, email, label])).insertId;
    return { id, publicId, auth: { userId: id, tokenVersion: '1' } };
  };
  const org = async () => {
    const publicId = randomUUID();
    const name = `Org ${publicId.slice(0, 8)}`;
    const id = (await q("INSERT INTO organizations (public_id, name, slug, status, created_by_user_id) VALUES (?, ?, ?, 'approved', ?)", [publicId, name, `d4-${publicId}`, (await person('founder')).id])).insertId;
    return { id, publicId, name };
  };
  const join = async (place, who, ...roles) => {
    const id = (await q("INSERT INTO org_memberships (organization_id, user_id, status, assigned_by_user_id) VALUES (?, ?, 'active', ?)", [place.id, who.id, who.id])).insertId;
    for (const role of roles) await q("INSERT INTO membership_roles (org_membership_id, role_code, status, assigned_by_user_id) VALUES (?, ?, 'active', ?)", [id, role, who.id]);
    return String(id);
  };
  const call = (who, publicId, extra = {}) => ({ authContext: who.auth, groupPublicId: publicId, requestId: randomUUID(), ...extra });
  const group = async (owner, place = null, members = []) => {
    const created = await service.createGroup({
      authContext: owner.auth, requestId: randomUUID(),
      payload: { name: `Group ${randomUUID().slice(0, 8)}`, topic: 'SQL', visibility: place ? 'org_restricted' : 'public', charterAcknowledged: true, ...(place ? { organizationId: place.publicId } : {}) },
    });
    const publicId = created.data.publicId;
    const [{ id }] = await q('SELECT id FROM study_groups WHERE public_id = ?', [publicId]);
    for (const member of members) await q("INSERT INTO group_memberships (study_group_id, user_id, role_code, status) VALUES (?, ?, 'member', 'active')", [id, member.id]);
    return { id, publicId };
  };
  const owners = async (id) => (await q("SELECT user_id FROM group_memberships WHERE study_group_id = ? AND status = 'active' AND role_code = 'group_owner'", [id])).map((row) => String(row.user_id));
  const audited = async (code, ref) => Number((await q('SELECT COUNT(*) AS n FROM audit_logs WHERE action_code = ? AND target_ref = ?', [code, ref]))[0].n);
  const noticed = async (who, event) => Number((await q('SELECT COUNT(*) AS n FROM user_notifications WHERE user_id = ? AND event_code = ?', [who.id, event]))[0].n);

  await t.test('removal, leaving and becoming an employer each need a new owner first, and nothing changes without one', async () => {
    const place = await org();
    const [admin, owner, next, stranger] = [await person('admin'), await person('owner'), await person('next'), await person('stranger')];
    await join(place, admin, 'org_admin');
    const ownerMembership = await join(place, owner, 'learner');
    await join(place, next, 'mentor');
    const one = await group(owner, place, [next]);
    const base = { organizationPublicId: place.publicId, requestId: randomUUID() };
    const successors = (who) => [{ groupPublicId: one.publicId, successorUserPublicId: who.publicId }];
    const paths = [
      (communityOwnerSuccessors) => orgs.revokeMember({ ...base, authContext: admin.auth, membershipId: ownerMembership, payload: { reason: 'Course ended', communityOwnerSuccessors } }),
      (communityOwnerSuccessors) => orgs.leaveOrganization({ ...base, authContext: owner.auth, payload: { reason: 'Course ended', communityOwnerSuccessors } }),
      (communityOwnerSuccessors) => orgs.updateMemberRoles({ ...base, authContext: admin.auth, membershipId: ownerMembership, payload: { roles: ['employer'], reason: 'Works at a partner', communityOwnerSuccessors } }),
    ];
    for (const path of paths) {
      await refuses(path(undefined), 'GROUP_OWNER_SUCCESSOR_REQUIRED');
      await refuses(path(successors(stranger)), 'INVALID_GROUP_OWNER_SUCCESSOR');
      assert.deepEqual(await owners(one.id), [String(owner.id)]);
    }
    assert.equal((await q('SELECT status FROM org_memberships WHERE id = ?', [ownerMembership]))[0].status, 'active');

    const choices = await orgs.listGroupSuccessors({ authContext: admin.auth, organizationPublicId: place.publicId, membershipId: ownerMembership });
    assert.deepEqual(choices.items.map((item) => [item.groupPublicId, item.willArchive, item.candidates.map((c) => c.userPublicId)]), [[one.publicId, false, [next.publicId]]]);
    assert.equal((await orgs.listGroupSuccessors({ authContext: owner.auth, organizationPublicId: place.publicId })).items.length, 1);
    await refuses(orgs.listGroupSuccessors({ authContext: next.auth, organizationPublicId: place.publicId, membershipId: ownerMembership }), 'FORBIDDEN');

    await paths[2](successors(next));
    assert.deepEqual(await owners(one.id), [String(next.id)]);
    assert.equal(await noticed(next, 'GROUP_OWNER_RECEIVED'), 1);
    assert.equal(await audited('COMMUNITY_GROUP_OWNERSHIP_TRANSFERRED', one.publicId), 1);

    // Alone in the group: leaving the organization archives it instead of leaving it without an owner.
    const alone = await person('alone');
    const aloneMembership = await join(place, alone, 'learner');
    const two = await group(alone, place);
    const personal = await group(alone);
    assert.equal((await orgs.listGroupSuccessors({ authContext: admin.auth, organizationPublicId: place.publicId, membershipId: aloneMembership })).items[0].willArchive, true);
    await orgs.revokeMember({ ...base, authContext: admin.auth, membershipId: aloneMembership, payload: { reason: 'Course ended' } });
    assert.equal((await q('SELECT status FROM study_groups WHERE id = ?', [two.id]))[0].status, 'archived');
    assert.deepEqual(await owners(personal.id), [String(alone.id)]);
  });

  await t.test('a Platform Admin who removes an Organization Admin also settles the groups that person owns', async () => {
    const place = await org();
    const [platform, first, second, member] = [await person('platform'), await person('first'), await person('second'), await person('member')];
    await q("INSERT INTO platform_role_grants (user_id, role_code, status) VALUES (?, 'platform_admin', 'active')", [platform.id]);
    await join(place, first, 'org_admin');
    await join(place, second, 'org_admin');
    await join(place, member, 'learner');
    const one = await group(first, place, [member]);
    const reads = createPlatformAdminReadService({ coordinator });
    const choices = await reads.listClosureSuccessors({ authContext: platform.auth, userPublicId: first.publicId, organizationPublicId: place.publicId });
    assert.deepEqual(choices.items.map((item) => item.candidates.map((c) => c.userPublicId)), [[member.publicId]]);
    const platformOrgs = createPlatformOrganizationService({ coordinator, auditWriter, verifyStepUp: async () => true });
    const revoke = (communityOwnerSuccessors) => platformOrgs.revokeOrgAdmin({ authContext: platform.auth, organizationPublicId: place.publicId, targetUserPublicId: first.publicId, reason: 'Left the school', stepUpPassword: 'checked elsewhere', requestId: randomUUID(), communityOwnerSuccessors });
    await refuses(revoke(), 'GROUP_OWNER_SUCCESSOR_REQUIRED');
    await revoke([{ groupPublicId: one.publicId, successorUserPublicId: member.publicId }]);
    assert.deepEqual(await owners(one.id), [String(member.id)]);
  });

  await t.test('an Organization Admin gives an ownerless group one owner; nobody else may, and a group with an owner is left alone', async () => {
    const place = await org();
    const [admin, gone, member, outsider] = [await person('admin'), await person('gone'), await person('member'), await person('outsider')];
    await join(place, admin, 'org_admin');
    const goneMembership = await join(place, gone, 'learner');
    await join(place, member, 'learner');
    const lost = await group(gone, place, [member, outsider]);
    // What the old code left behind: the organization role ended while the owner mark stayed.
    await q("UPDATE org_memberships SET status = 'revoked' WHERE id = ?", [goneMembership]);
    const list = await orgs.listOwnerlessGroups({ authContext: admin.auth, organizationPublicId: place.publicId });
    assert.deepEqual(list.items.map((item) => [item.groupPublicId, item.hasCandidates, item.candidates.map((c) => c.userPublicId)]), [[lost.publicId, true, [member.publicId]]]);
    const assign = (who, target) => orgs.assignGroupOwner({ authContext: who.auth, organizationPublicId: place.publicId, groupPublicId: lost.publicId, payload: { userPublicId: target.publicId, reason: 'The owner left' }, requestId: randomUUID() });
    await refuses(assign(member, member), 'FORBIDDEN');
    await refuses(assign(admin, outsider), 'INVALID_GROUP_OWNER_SUCCESSOR');
    await assign(admin, member);
    assert.deepEqual(await owners(lost.id), [String(member.id)]);
    assert.equal(await audited('COMMUNITY_GROUP_OWNER_ASSIGNED', lost.publicId), 1);
    await refuses(assign(admin, member), 'STATE_CONFLICT');
    assert.deepEqual((await orgs.listOwnerlessGroups({ authContext: admin.auth, organizationPublicId: place.publicId })).items, []);
    // A suspended account is not a lost owner.
    await q("UPDATE users SET status = 'suspended' WHERE id = ?", [member.id]);
    assert.deepEqual((await orgs.listOwnerlessGroups({ authContext: admin.auth, organizationPublicId: place.publicId })).items, []);
  });

  await t.test('the new owner has to accept; until then the old one stays', async () => {
    const [owner, next, other] = [await person('owner'), await person('next'), await person('other')];
    const one = await group(owner, null, [next, other]);
    const offer = (to) => service.transferOwnership(call(owner, one.publicId, { userPublicId: to.publicId, payload: { charterAcknowledged: true } }));
    const decide = (who, decision) => service.decideOwnerOffer(call(who, one.publicId, { payload: { decision } }));
    assert.equal((await offer(next)).data.status, 'pending');
    assert.deepEqual(await owners(one.id), [String(owner.id)]);
    assert.equal(await noticed(next, 'GROUP_OWNER_OFFERED'), 1);
    await refuses(offer(other), 'GROUP_OWNER_OFFER_PENDING');
    await assert.rejects(decide(other, 'accept'));
    assert.equal((await service.getGroup(call(next, one.publicId))).ownerOffer.toMe, true);
    assert.equal((await service.getGroup(call(owner, one.publicId))).ownerOffer.to.publicId, next.publicId);
    assert.equal((await service.getGroup(call(other, one.publicId))).ownerOffer, undefined);
    await decide(next, 'decline');
    assert.deepEqual(await owners(one.id), [String(owner.id)]);
    await offer(other);
    await decide(owner, 'cancel');
    await assert.rejects(decide(other, 'accept'));
    await offer(next);
    const twice = await Promise.allSettled([decide(next, 'accept'), decide(next, 'accept')]);
    assert.equal(twice.filter((item) => item.status === 'fulfilled').length, 1);
    assert.deepEqual(await owners(one.id), [String(next.id)]);
    assert.ok(await noticed(owner, 'GROUP_OWNER_OFFER_DECIDED') >= 2);
  });

  await t.test('owner and moderators remove or block members with a reason; a blocked person cannot come back until the owner allows it', async () => {
    const [owner, moderator, second, member] = [await person('owner'), await person('moderator'), await person('second'), await person('member')];
    const one = await group(owner, null, [moderator, second, member]);
    await q("UPDATE group_memberships SET role_code = 'group_moderator' WHERE study_group_id = ? AND user_id IN (?, ?)", [one.id, moderator.id, second.id]);
    const end = (who, target, action, reason = 'Spam in every thread') => service.endGroupMembership(call(who, one.publicId, { userPublicId: target.publicId, block: action === 'block', payload: { reason } }));
    await refuses(end(member, second, 'remove'), 'FORBIDDEN');
    await refuses(end(moderator, second, 'remove'), 'FORBIDDEN');
    await assert.rejects(end(moderator, owner, 'block'));
    await refuses(end(moderator, member, 'remove', ' '), 'CHARACTER_LIMIT_EXCEEDED');
    await end(moderator, member, 'remove');
    assert.equal(await noticed(member, 'GROUP_MEMBER_REMOVED'), 1);
    await service.joinGroup(call(member, one.publicId, { payload: { charterAcknowledged: true } }));
    await q("UPDATE group_memberships SET status = 'active' WHERE study_group_id = ? AND user_id = ?", [one.id, member.id]);
    await end(moderator, member, 'block');
    await refuses(service.joinGroup(call(member, one.publicId, { payload: { charterAcknowledged: true } })), 'GROUP_MEMBER_BLOCKED');
    const blocked = await service.listBlockedMembers(call(moderator, one.publicId));
    assert.deepEqual(blocked.items.map((item) => [item.publicId, item.reason]), [[member.publicId, 'Spam in every thread']]);
    const notices = await q('SELECT params_json FROM user_notifications WHERE user_id = ?', [member.id]);
    assert.doesNotMatch(JSON.stringify(notices), /Spam in every thread/u);
    await refuses(service.unblockGroupMember(call(moderator, one.publicId, { userPublicId: member.publicId })), 'FORBIDDEN');
    await service.unblockGroupMember(call(owner, one.publicId, { userPublicId: member.publicId }));
    await service.joinGroup(call(member, one.publicId, { payload: { charterAcknowledged: true } }));
    assert.equal(await audited('COMMUNITY_GROUP_MEMBER_BLOCKED', `${one.publicId}:${member.publicId}`), 1);
  });

  await t.test('authors edit and delete their own content, not while a report is open; moderators still see what was deleted', async () => {
    const [owner, author, reporter] = [await person('owner'), await person('author'), await person('reporter')];
    const one = await group(owner, null, [author, reporter]);
    const post = async (body) => String((await q("INSERT INTO community_posts (study_group_id, author_user_id, title, body) VALUES (?, ?, 'Title', ?)", [one.id, author.id, body])).insertId);
    const id = await post('First');
    const edit = (who, contentId, body) => service.editContent(call(who, one.publicId, { targetType: 'post', targetId: contentId, payload: { title: 'Title', body, charterAcknowledged: true } }));
    const remove = (who, contentId) => service.deleteContent(call(who, one.publicId, { targetType: 'post', targetId: contentId }));
    await assert.rejects(edit(owner, id, 'Hijacked'));
    await edit(author, id, 'Second');
    const shown = (await service.listThreads(call(reporter, one.publicId))).posts.find((item) => String(item.id) === id);
    assert.deepEqual([shown.body, Boolean(shown.editedAt), Boolean(shown.isMine)], ['Second', true, false]);
    const report = (who) => service.reportContent({ authContext: who.auth, payload: { groupId: one.publicId, postId: id, reasonCategory: 'spam' }, requestId: randomUUID() });
    await assert.rejects(report(author));
    const { data } = await report(reporter);
    await refuses(edit(author, id, 'Third'), 'CONTENT_UNDER_REVIEW');
    await refuses(remove(author, id), 'CONTENT_UNDER_REVIEW');
    await service.moderateReport(call(owner, one.publicId, { reportId: data.reportId, payload: { action: 'warn', moderatorReason: 'Please stay on topic' } }));
    assert.equal(await noticed(author, 'CONTENT_MODERATED'), 1);
    assert.equal(await noticed(reporter, 'REPORT_HANDLED'), 1);
    const history = await service.groupModerationQueue(call(owner, one.publicId, { query: { view: 'history' } }));
    assert.deepEqual([history.items[0].decision, history.items[0].decisionReason, history.items[0].decidedByName], ['warn_author', 'Please stay on topic', 'owner']);
    await remove(author, id);
    assert.deepEqual((await service.listThreads(call(reporter, one.publicId))).posts, []);
    const deleted = await service.groupModerationQueue(call(owner, one.publicId, { query: { view: 'deleted' } }));
    assert.equal(deleted.items.length, 1);
    await refuses(service.groupModerationQueue(call(author, one.publicId, { query: { view: 'deleted' } })), 'FORBIDDEN');
  });

  await t.test('an archived group can be read by its members and restored by its owner; a repeated name asks first', async () => {
    const place = await org();
    const [owner, member, outside] = [await person('owner'), await person('member'), await person('outside')];
    for (const who of [owner, member, outside]) await join(place, who, 'learner');
    const one = await group(owner, place, [member]);
    await service.archiveGroup(call(owner, one.publicId, { payload: { charterAcknowledged: true } }));
    assert.equal((await service.getGroup(call(member, one.publicId))).status, 'archived');
    assert.equal((await service.getGroup(call(member, one.publicId))).organizationName, place.name);
    await assert.rejects(service.getGroup(call(outside, one.publicId)));
    await assert.rejects(service.createPost(call(member, one.publicId, { payload: { title: 'T', body: 'B', charterAcknowledged: true } })));
    assert.equal((await service.myGroups({ authContext: member.auth })).find((item) => item.publicId === one.publicId).status, 'archived');
    await refuses(service.restoreGroup(call(member, one.publicId, { payload: { charterAcknowledged: true } })), 'FORBIDDEN');
    const [{ name }] = await q('SELECT name FROM study_groups WHERE id = ?', [one.id]);
    const again = (allowDuplicateName) => service.createGroup({ authContext: member.auth, requestId: randomUUID(), payload: { name: name.toUpperCase(), topic: 'SQL', visibility: 'org_restricted', organizationId: place.publicId, charterAcknowledged: true, ...(allowDuplicateName ? { allowDuplicateName } : {}) } });
    await again(false);
    await refuses(again(false), 'GROUP_NAME_IN_USE');
    await refuses(service.restoreGroup(call(owner, one.publicId, { payload: { charterAcknowledged: true } })), 'GROUP_NAME_IN_USE');
    await service.restoreGroup(call(owner, one.publicId, { payload: { allowDuplicateName: true, charterAcknowledged: true } }));
    assert.equal((await service.getGroup(call(member, one.publicId))).status, 'active');
    assert.equal((await again(true)).statusCode, 201);
  });
});
