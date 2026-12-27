/**
 * Demo content for every screen, added after the core demo seed (seed-demo.js).
 * Everything is synthetic and marked "DEMO". Rows are found by a business key and only inserted when
 * missing, so running it again changes nothing and nothing outside the demo namespace is touched.
 */
import { readFile } from 'node:fs/promises';
import { assertSafeDbTarget } from '../env-guard.js';
import { createSenderRefFactory } from '../../../backend/src/modules/support/sender-ref.js';
import * as content from './showcase-content.js';

const uuid = (suffix) => `00000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`;
const DAY = 86_400_000;
const sqlTime = (date) => date.toISOString().slice(0, 23).replace('T', ' ');

export async function runShowcaseSeed({
  dbGateway, appEnv, nodeEnv, databaseName,
  senderRefKey = process.env.SUPPORT_SENDER_REF_KEY,
  now = new Date(),
} = {}) {
  assertSafeDbTarget({ appEnv, nodeEnv, databaseName, operation: 'demo_seed' });
  const senderRef = createSenderRefFactory(senderRefKey);
  const reference = JSON.parse(await readFile(new URL('../../reference/it-skills.json', import.meta.url), 'utf8'));
  const daysAgo = (days) => sqlTime(new Date(now.getTime() - days * DAY));
  // Education reports only open for finished periods, so their source data is dated in past months.
  const inPastMonth = (monthsBack, day) => sqlTime(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, day, 9)));

  return dbGateway.withTransaction(async (tx) => {
    const created = {};
    const find = async (table, where, column = 'id') => {
      const keys = Object.keys(where);
      const [rows] = await tx.execute(
        `SELECT ${column} AS found FROM ${table} WHERE ${keys.map((k) => (where[k] === null ? `${k} IS NULL` : `${k} = ?`)).join(' AND ')} LIMIT 1`,
        keys.map((k) => where[k]).filter((v) => v !== null),
      );
      return rows[0]?.found ?? null;
    };
    const insert = async (table, values) => {
      const keys = Object.keys(values);
      const [result] = await tx.execute(
        `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
        keys.map((k) => values[k]),
      );
      created[table] = (created[table] ?? 0) + 1;
      return result.insertId;
    };
    /** Returns the id of the row matching `where`, inserting `where` + `rest` when there is none. */
    const ensure = async (table, where, rest = {}) => (await find(table, where)) ?? insert(table, { ...where, ...rest });

    const userId = async (name) => find('users', { email_normalized: `${name}@example.test` });
    const users = {};
    for (const name of content.ACCOUNTS) users[name] = await userId(name);
    const missing = content.ACCOUNTS.filter((name) => !users[name]);
    if (missing.length) throw new Error(`Run the core demo seed first; missing demo accounts: ${missing.join(', ')}`);
    const admin = users['platform-admin'];
    const orgId = await find('organizations', { public_id: uuid(101) });
    const membership = async (name) => find('org_memberships', { organization_id: orgId, user_id: users[name] });
    const cohortId = async (code) => find('cohorts', { organization_id: orgId, code });
    const cohortA = await cohortId('DEMO-COHORT-VISIBLE-10');
    const cohortB = await cohortId('DEMO-COHORT-SUPPRESSED-9');
    const cohortC = await cohortId('DEMO-COHORT-PARTNER-10');

    // ---- Taxonomy: the reviewed reference skills, then demo requirements for every role.
    const skillId = async (name) => find('canonical_skills', { name });
    for (const skill of reference.skills) {
      const id = (await skillId(skill.name)) ?? (await find('canonical_skills', { code: skill.code }))
        ?? (await insert('canonical_skills', { code: skill.code, name: skill.name, category: skill.category }));
      for (const alias of skill.aliases) {
        const normalized = alias.toLocaleLowerCase('en-US');
        if (await find('canonical_skills', { name: alias })) continue;
        await ensure('skill_aliases', { alias_normalized: normalized }, { canonical_skill_id: id, alias_display: alias, created_by_user_id: admin });
      }
    }
    const skills = {};
    for (const skill of reference.skills) skills[skill.name] = (await skillId(skill.name)) ?? (await find('canonical_skills', { code: skill.code }));
    const roles = {};
    for (const role of content.ROLES) {
      roles[role.name] = (await find('canonical_roles', { name: role.name }))
        ?? (await insert('canonical_roles', { code: role.code, name: role.name, domain_track: role.track }));
      // A role an admin has already described is left as it is.
      if (await find('role_skill_requirements', { canonical_role_id: roles[role.name] })) continue;
      for (const [name, tier, weight] of role.requirements) {
        await insert('role_skill_requirements', { canonical_role_id: roles[role.name], canonical_skill_id: skills[name], importance_tier: tier, weight_pct: weight });
      }
    }

    // ---- Market: synthetic postings, one report per role plus an overview, watchlists, governance.
    const sourceId = await find('data_sources', { source_key: 'demo-synthetic-market' });
    const postingIds = [];
    for (const [index, posting] of content.POSTINGS.entries()) {
      const [role, title, company, level, geography, location, skillNames, salaryMin] = posting;
      const external = `DEMO-SHOWCASE-${String(index + 1).padStart(3, '0')}`;
      const id = await ensure('job_postings', { data_source_id: sourceId, external_record_id: external }, {
        title: `${title} (SYNTHETIC_DEMO)`, company_name: company, canonical_role_id: roles[role], career_level: level,
        geography_scope: geography, location_label: location, salary_min: salaryMin, salary_max: salaryMin ? salaryMin * 1.4 : null,
        currency_code: salaryMin ? 'VND' : null,
        description_summary: `Tin minh họa: ${title} tại ${company}. Kỹ năng được nhắc đến: ${skillNames.join(', ')}.`,
        collected_at: daysAgo(index % 20), source_published_at: daysAgo((index % 20) + 2), freshness_status: 'known',
      });
      postingIds.push(id);
      for (const name of skillNames) {
        await ensure('job_posting_skills', { job_posting_id: id, canonical_skill_id: skills[name] }, { extraction_source: 'manual' });
      }
    }
    const reportScopes = [null, ...content.ROLES.map((role) => role.name)];
    for (const [index, roleName] of reportScopes.entries()) {
      const rows = content.POSTINGS.filter((posting) => !roleName || posting[0] === roleName);
      const counts = new Map();
      for (const posting of rows) for (const name of posting[6]) counts.set(name, (counts.get(name) ?? 0) + 1);
      const topMetrics = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10)
        .map(([label, count]) => ({ label, count, ratioPct: ((count / rows.length) * 100).toFixed(1) }));
      const reportId = await ensure('market_reports', { public_id: uuid(310 + index) }, {
        canonical_role_id: roleName ? roles[roleName] : null, geography_scope: roleName ? 'vn_eligible_remote' : 'all_v1_separated',
        period_start_date: daysAgo(30).slice(0, 10), period_end_date: daysAgo(1).slice(0, 10), sample_size: rows.length,
        freshness_unknown_count: 0, provenance_summary: 'SYNTHETIC_DEMO Dữ liệu minh họa để trải nghiệm; không phản ánh thị trường thật.',
        metrics_snapshot_json: JSON.stringify({ badge: 'SYNTHETIC_DEMO', topMetrics }), generated_by_user_id: admin,
      });
      await ensure('market_report_sources', { market_report_id: reportId, data_source_id: sourceId }, { record_count_contributed: rows.length });
    }
    for (const source of content.GOVERNANCE_SOURCES) {
      await ensure('data_sources', { source_key: source.key }, {
        name: source.name, source_kind: 'synthetic', geography_default: 'vn_eligible_remote',
        tos_legal_basis: 'SYNTHETIC_DEMO governance example; no data is collected from it.', status: source.status, created_by_user_id: admin,
      });
    }
    for (const [kind, term, skillName] of [['new_skill', 'DEMO Observability', null], ['alias_to_skill', 'DEMO Postgres', 'SQL']]) {
      await ensure('taxonomy_proposals', { proposed_term: term }, {
        proposal_kind: kind, target_skill_id: skillName ? skills[skillName] : null, origin_type: 'manual', proposed_by_user_id: admin,
      });
    }

    // ---- Personal growth, watchlists and pulses for several learners.
    for (const learner of content.LEARNERS) {
      const owner = users[learner.account];
      if (learner.headline) {
        await ensure('learner_profiles', { user_id: owner }, { headline: learner.headline, bio: learner.bio, headline_visibility: 'org_reviewers', bio_visibility: 'private' });
      }
      // learner-a01 already has a primary goal from the core seed.
      const goalId = (await find('career_goals', { owner_user_id: owner, is_primary: 1 }))
        ?? (await insert('career_goals', { owner_user_id: owner, canonical_role_id: roles[learner.role], title: learner.goal, current_level: learner.level, is_primary: 1, status: 'active' }));
      const userSkills = {};
      for (const [name, proficiency, verification] of learner.skills) {
        userSkills[name] = await ensure('user_skills', { owner_user_id: owner, canonical_skill_id: skills[name] }, { proficiency_level: proficiency, verification_status: verification });
      }
      for (const [skillName, title, type, review] of learner.evidence) {
        const shared = review !== 'unreviewed';
        const evidenceId = await ensure('skill_evidence', { owner_user_id: owner, title }, {
          user_skill_id: userSkills[skillName], evidence_type: type, description: 'Minh chứng minh họa (DEMO).',
          evidence_url: 'https://example.invalid/demo-evidence', visibility: shared ? 'shared_scoped' : 'private', review_status: review,
        });
        if (!shared) continue;
        const membershipId = await membership(learner.account);
        await ensure('membership_scoped_shares', { skill_evidence_id: evidenceId, org_membership_id: membershipId }, { owner_user_id: owner, organization_id: orgId, share_status: 'active' });
        if (review === 'approved') {
          await ensure('skill_evidence_reviews', { skill_evidence_id: evidenceId, reviewer_user_id: users.instructor }, {
            user_skill_id: userSkills[skillName], owner_user_id: owner, organization_id: orgId,
            evidence_url_snapshot: 'https://example.invalid/demo-evidence', assessment_outcome: 'approved', reviewer_comment: 'DEMO: Minh chứng rõ ràng, đạt yêu cầu.',
          });
        }
      }
      const roadmapId = (await find('roadmaps', { owner_user_id: owner }))
        ?? (await insert('roadmaps', { owner_user_id: owner, career_goal_id: goalId, title: `DEMO: Lộ trình ${learner.role}` }));
      for (const [order, [skillName, title, status, priority]] of learner.roadmap.entries()) {
        await ensure('roadmap_items', { roadmap_id: roadmapId, item_order: order + 2 }, { canonical_skill_id: skills[skillName], title, status, priority });
      }
      let firstJournal = null;
      for (const [title, body] of learner.journals) {
        const id = await ensure('learning_journals', { owner_user_id: owner, title }, { body, is_private: 1 });
        firstJournal ??= id;
      }
      if (learner.shareJournalWith) {
        await ensure('consent_records', { owner_user_id: owner, grantee_user_id: users[learner.shareJournalWith], learning_journal_id: firstJournal }, {
          org_scope_id: orgId, purpose_code: 'mentoring', status: 'active',
        });
      }
      const watchlistId = await ensure('watchlists', { owner_user_id: owner, name: `DEMO: Theo dõi ${learner.role}` });
      await ensure('watchlist_items', { watchlist_id: watchlistId, canonical_role_id: roles[learner.role] });
      await ensure('watchlist_items', { watchlist_id: watchlistId, canonical_skill_id: skills[learner.skills[0][0]] });
      await ensure('watchlist_items', { watchlist_id: watchlistId, job_posting_id: postingIds[content.POSTINGS.findIndex((p) => p[0] === learner.role)] });
      for (const [index, [confidence, difficulty, note]] of content.PERSONAL_PULSES.entries()) {
        await ensure('learning_pulses', { user_id: owner, organization_id: null, notes: `DEMO: ${note}` }, {
          confidence_score: confidence, difficulty_level: difficulty, submitted_at: daysAgo((index + 1) * 7),
        });
      }
    }

    // ---- Cohort pulses in two finished months: 10 contributors in cohorts A and C (shown), 9 in B (hidden).
    const cohortMembers = [
      ...Array.from({ length: 10 }, (_, i) => [`learner-a${String(i + 1).padStart(2, '0')}`, cohortA]),
      ...Array.from({ length: 9 }, (_, i) => [`learner-b${String(i + 1).padStart(2, '0')}`, cohortB]),
      ...Array.from({ length: 10 }, (_, i) => [`learner-c${String(i + 1).padStart(2, '0')}`, cohortC]),
    ];
    for (const monthsBack of [1, 2]) {
      for (const [index, [name, cohort]] of cohortMembers.entries()) {
        await ensure('learning_pulses', { user_id: users[name], cohort_id: cohort, notes: `DEMO cohort pulse M-${monthsBack}` }, {
          organization_id: orgId, confidence_score: 2 + ((index + monthsBack) % 4), difficulty_level: 1 + ((index + monthsBack) % 4),
          needs_help: index % 5 === 0 ? 1 : 0, difficult_topic: content.TOPICS[index % content.TOPICS.length],
          submitted_at: inPastMonth(monthsBack, 3 + (index % 25)),
        });
      }
    }

    // ---- Feedback and support cases in every state.
    const HISTORY = ['received', 'assigned', 'in_progress', 'responded', 'closed'];
    const addFeedback = async ({ suffix, sender, topic, body, audience, status, handler, at, response }) => {
      let feedbackId = await find('feedback_submissions', { public_id: uuid(suffix) });
      if (feedbackId) return;
      feedbackId = await insert('feedback_submissions', {
        public_id: uuid(suffix), organization_id: orgId, cohort_id: cohortA, target_recipient_user_id: users.instructor,
        audience_scope: audience, topic, body, display_period_bucket: at.slice(0, 7), created_at: at,
      });
      // The linkage table is write-only for the runtime account, like in the real submission flow.
      await insert('feedback_restricted_linkages', { feedback_id: feedbackId, sender_user_id: users[sender], linkage_status: 'active' });
      await insert('feedback_sender_refs', { feedback_id: feedbackId, sender_ref: senderRef(users[sender]) });
      const caseId = await insert('support_cases', {
        case_ref: uuid(suffix + 100), feedback_id: feedbackId, organization_id: orgId,
        assigned_handler_user_id: handler ? users[handler] : null, status,
      });
      const path = status === 'rejected' ? ['received', 'rejected'] : HISTORY.slice(0, HISTORY.indexOf(status) + 1);
      for (const [step, to] of path.entries()) {
        await insert('case_status_history', {
          support_case_id: caseId, from_status: step ? path[step - 1] : null, to_status: to,
          changed_by_user_id: step ? users['org-admin'] : null, actor_role_label: step ? 'org_admin' : 'learner',
          reason_text: to === 'rejected' ? 'DEMO: Trùng với phản hồi đã xử lý.' : null,
        });
      }
      if (response) await insert('case_responses', { support_case_id: caseId, responder_type: 'handler', responder_user_id: users[handler], body: response });
    };
    for (const [index, item] of content.CASES.entries()) await addFeedback({ suffix: 410 + index, at: daysAgo(index + 1), ...item });
    // Topic report: at least ten different senders in the previous month.
    for (let i = 1; i <= 10; i += 1) {
      await addFeedback({
        suffix: 430 + i, sender: `learner-a${String(i).padStart(2, '0')}`, topic: content.TOPICS[0], audience: 'anonymous_mode', status: 'closed', handler: 'mentor',
        body: 'DEMO: Góp ý ẩn danh về nhịp độ học của lớp.', at: inPastMonth(1, 5 + i),
      });
    }

    // ---- Education: proposals and "you said, we did" in several states.
    for (const [title, status, problem] of content.PROPOSALS) {
      let proposalId = await find('improvement_proposals', { organization_id: orgId, title });
      if (proposalId) continue;
      proposalId = await insert('improvement_proposals', {
        organization_id: orgId, title, cohort_id: cohortA, owner_user_id: users.instructor, created_by_user_id: users.instructor, status, problem_summary: problem,
        evidence_summary: 'DEMO: Tổng hợp pulse của lớp Alpha (đủ ngưỡng ẩn danh).',
        decision_reason: ['approved', 'rejected', 'deferred', 'implemented'].includes(status) ? 'DEMO: Quyết định của ban đào tạo.' : null,
        implementation_note: status === 'implemented' ? 'DEMO: Đã quay lại và tải lên video mới.' : null,
      });
      if (status !== 'draft') {
        await insert('proposal_updates', { improvement_proposal_id: proposalId, author_user_id: users.instructor, previous_status: 'draft', new_status: status, note_text: 'DEMO: Cập nhật trạng thái đề xuất.' });
      }
    }
    for (const [headline, status, action] of content.YSWD) {
      await ensure('you_said_we_did_items', { organization_id: orgId, summary_headline: headline }, {
        cohort_id: cohortA, status, action_or_reason: action, published_by_user_id: users['org-admin'],
      });
    }

    /** The same notice the app writes for this event, so the demo opens with something to read. */
    const notify = (userIdOrName, event, subject, params, organizationId = null) => ensure(
      'user_notifications',
      { user_id: users[userIdOrName] ?? userIdOrName, event_code: event, subject_ref: subject },
      { organization_id: organizationId, params_json: JSON.stringify(params) },
    );
    for (const [name, role] of [['org-admin', 'org_admin'], ['instructor', 'instructor'], ['mentor', 'mentor'], ['employer', 'employer'], ['learner-a01', 'learner']]) {
      await notify(name, 'ORG_MEMBER_ADDED', null, { roles: [role] }, orgId);
    }

    // ---- Community: three kinds of group, posts, comments, reactions, a join request and reports.
    for (const group of content.GROUPS) {
      const groupId = await ensure('study_groups', { public_id: uuid(group.suffix) }, {
        visibility: group.visibility, organization_id: group.visibility === 'org_restricted' ? orgId : null, name: group.name,
        topic: group.topic, description: 'Nhóm học minh họa.', created_by_user_id: users[group.owner], status: 'active',
      });
      const join = (name, role, status) => ensure('group_memberships', { study_group_id: groupId, user_id: users[name] }, { role_code: role, status });
      await join(group.owner, 'group_owner', 'active');
      if (group.moderator) await join(group.moderator, 'group_moderator', 'active');
      for (const name of group.members) await join(name, 'member', 'active');
      for (const name of group.pending ?? []) await join(name, 'member', 'pending');
      const about = { groupId: uuid(group.suffix), groupName: group.name };
      if (group.blocked) {
        await ensure('group_memberships', { study_group_id: groupId, user_id: users[group.blocked[0]] }, {
          role_code: 'member', status: 'blocked', status_reason: group.blocked[1], status_changed_by_user_id: users[group.owner],
        });
      }
      if (group.offerTo) {
        await ensure('group_owner_offers', { study_group_id: groupId, offered_to_user_id: users[group.offerTo] }, { offered_by_user_id: users[group.owner], status: 'pending' });
        await notify(group.offerTo, 'GROUP_OWNER_OFFERED', uuid(group.suffix), about);
      }
      if (group.pending?.length) await notify(group.owner, 'GROUP_JOIN_REQUESTED', uuid(group.suffix), about);
      for (const post of group.posts) {
        const postId = await ensure('community_posts', { study_group_id: groupId, title: post.title }, {
          author_user_id: users[post.author], post_type: post.type, body: post.body, visibility_status: 'visible', edited_at: post.edited ? daysAgo(0) : null,
        });
        for (const [author, body] of post.comments) {
          await ensure('post_comments', { community_post_id: postId, author_user_id: users[author] }, { parent_comment_id: null, depth: 1, body, visibility_status: 'visible' });
        }
        if (post.comments.some(([author]) => author !== post.author)) {
          await notify(post.author, 'GROUP_COMMENT_RECEIVED', `post:${postId}`, { ...about, target: 'post', postId: String(postId) });
        }
        for (const [name, reaction] of post.reactions) await ensure('content_reactions', { user_id: users[name], post_id: postId }, { reaction_type: reaction });
        if (post.reportedBy) {
          await ensure('content_reports', { reporter_user_id: users[post.reportedBy], study_group_id: groupId, post_id: postId }, {
            reason_code: 'spam', reason_detail: 'DEMO: Bài có vẻ là quảng cáo.', status: post.escalated ? 'escalated' : 'open',
          });
          if (post.escalated) await notify('platform-mod', 'PLATFORM_REPORT_WAITING', null, {});
          else if (group.owner !== post.reportedBy) await notify(group.owner, 'GROUP_REPORT_WAITING', uuid(group.suffix), about);
        }
      }
    }

    // ---- An organization awaiting approval, and recent activity for the audit screens.
    await ensure('organizations', { public_id: uuid(103) }, {
      slug: 'demo-academy-pending', name: 'Demo Coding Bootcamp (Pending)', description: 'SYNTHETIC_DEMO organization awaiting platform review.',
      status: 'draft', created_by_user_id: admin,
    });
    for (const [index, [actor, scoped, action, targetType, ref]] of content.AUDIT.entries()) {
      await ensure('audit_logs', { request_id: uuid(900 + index) }, {
        actor_user_id: users[actor], organization_id: scoped ? orgId : null, action_code: action, target_type: targetType,
        target_ref: ref, outcome: 'success', reason_text: 'SYNTHETIC_DEMO activity', created_at: daysAgo(index),
      });
    }

    return Object.freeze({ created: Object.freeze(created) });
  });
}
