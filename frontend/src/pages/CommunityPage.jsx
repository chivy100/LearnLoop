import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { MessageSquarePlus, Plus, ShieldCheck } from 'lucide-react';
import { communityApi } from '../api/community.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button from '../components/ui/button.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import { cleanSyntheticTitle } from '../components/ui/display-hygiene.js';
import { t } from '../i18n/locale.js';
import GroupThread from '../features/community/GroupThread.jsx';
import GroupDiscovery from '../features/community/GroupDiscovery.jsx';
import GuestGroupGate from '../features/community/GuestGroupGate.jsx';
import CommunityDialogs from '../features/community/CommunityDialogs.jsx';
import { VISIBILITY_META } from '../features/community/community-shared.js';
import Toast from '../components/ui/toast.jsx';

export default function CommunityPage() {
  const { groupId } = useParams();
  const location = useLocation();
  const { status } = useAuth();
  const [groups, setGroups] = useState([]);
  const [group, setGroup] = useState(null);
  const [members, setMembers] = useState([]);
  const [joinRequests, setJoinRequests] = useState({ items: [], hasMore: false });
  const [thread, setThread] = useState({ posts: [], comments: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reactingPostKeys, setReactingPostKeys] = useState(() => new Set());
  const reactionInFlightRef = useRef(new Set());
  const [error, setError] = useState(null);
  // A refused action is not a failed load: it is shown in the open dialog, or on the page without a reload button.
  const [actionError, setActionError] = useState(null);
  const [notice, setNotice] = useState('');

  // Discovery filters (Community Home)
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTopic, setActiveTopic] = useState('all');
  // all: everything that can be found; mine: groups joined; managed: groups run as owner or moderator.
  const [scope, setScope] = useState('all');
  const groupList = useListQuery('createdAt', 'desc');
  const postList = useListQuery('createdAt', 'desc');
  // A notice can lead to one post: /community/groups/<id>?post=<post id>.
  const onlyPostId = /^[1-9]\d*$/.exec(new URLSearchParams(location.search).get('post') ?? '')?.[0] ?? null;
  const postParams = useMemo(() => (onlyPostId ? { postId: onlyPostId, limit: 1 } : postList.params), [onlyPostId, postList.params]);
  const memberList = useListQuery('name');
  const changeGroupList = groupList.change;
  useEffect(() => {
    const timer = setTimeout(() => changeGroupList({ q: searchQuery.trim().slice(0, 100) }), 300);
    return () => clearTimeout(timer);
  }, [searchQuery, changeGroupList]);
  const filterGroups = groupList.filter;
  useEffect(() => { filterGroups('topic', activeTopic === 'all' ? '' : activeTopic); }, [activeTopic, filterGroups]);
  // Topic chips stay available while one topic is selected and the Backend returns only that one.
  const [knownTopics, setKnownTopics] = useState([]);
  const [groupsPagination, setGroupsPagination] = useState(null);

  // Progressive disclosure dialogs (never form-first!)
  const [charterOpen, setCharterOpen] = useState(() => location.pathname === '/community/charter');
  useEffect(() => {
    if (location.pathname === '/community/charter') setCharterOpen(true);
  }, [location.pathname]);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [showModerators, setShowModerators] = useState(false);
  const [expandedCommentsPostId, setExpandedCommentsPostId] = useState(null);
  const [reportTarget, setReportTarget] = useState(null);
  const [reportReason, setReportReason] = useState('');
  const [reportDetails, setReportDetails] = useState('');
  const [roleDialog, setRoleDialog] = useState(null);
  useEffect(() => { setActionError(null); }, [createGroupOpen, composerOpen, reportTarget, groupId]);

  const [form, setForm] = useState({
    name: '',
    topic: '',
    description: '',
    visibility: 'public',
    organizationId: '',
    postType: 'discussion',
    title: '',
    body: '',
    comment: '',
    commentParentId: null,
    charterAcknowledged: false,
  });

  const set = (key) => (event) => setForm((value) => ({
    ...value,
    [key]: event.target.type === 'checkbox' ? event.target.checked : event.target.value,
  }));

  const shownGroupRef = useRef(null);
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    // Another group's details must not stay on screen when this one cannot be opened.
    if (shownGroupRef.current !== groupId) {
      shownGroupRef.current = groupId;
      setGroup(null);
      setThread({ posts: [], comments: [] });
      setMembers([]);
      setJoinRequests({ items: [], hasMore: false });
    }
    try {
      if (groupId) {
        const groupResult = await communityApi.getGroup(groupId);
        setGroup(groupResult);
        // What people wrote is for signed-in readers; a guest gets the group's description only.
        if (status === 'authenticated') setThread(await communityApi.listGroupPosts(groupId, { params: postParams }));
        const runsGroup = groupResult?.status !== 'archived' && ['group_owner', 'group_moderator'].includes(groupResult?.viewerRoleCode);
        if (runsGroup) {
          setMembers(await communityApi.listGroupMembers(groupId, { params: memberList.params }));
        } else {
          setMembers([]);
        }
        setJoinRequests(runsGroup && groupResult.viewerRoleCode === 'group_owner' && groupResult?.visibility === 'restricted'
          ? await communityApi.listJoinRequests(groupId)
          : { items: [], hasMore: false });
      } else {
        const shown = scope === 'all' || status !== 'authenticated'
          ? await communityApi.listPublicGroups({ params: groupList.params })
          : await communityApi.listMyGroups({ params: { ...groupList.params, ...(scope === 'managed' ? { managed: '1' } : {}) } });
        setGroupsPagination(shown.pagination ?? null);
        setGroups([...shown]);
      }
    } catch (requestError) {
      setError(requestError);
    } finally {
      setLoading(false);
    }
  }, [groupId, status, scope, groupList.params, postParams, memberList.params]);

  useEffect(() => { void load(); }, [load]);

  const reloadThread = useCallback(async () => {
    if (!groupId) return;
    setThread(await communityApi.listGroupPosts(groupId, { params: postParams }));
  }, [groupId, postParams]);

  useEffect(() => {
    setKnownTopics((current) => Array.from(new Set([...current, ...groups.map((item) => item.topic).filter(Boolean)])));
  }, [groups]);
  // Read in the same pass as the groups, so the chips do not arrive a frame later and push the list down.
  const topics = Array.from(new Set([...knownTopics, ...groups.map((item) => item.topic).filter(Boolean)]));

  // The Backend filters by topic and search, so the last answer stays on screen until the next one arrives.
  const filteredGroups = groups;

  async function submit(event, action) {
    event?.preventDefault?.();
    if (busy) return;
    setBusy(true);
    setActionError(null);
    setNotice('');
    try {
      // An action that leaves this group returns false: reloading it would only report it as gone.
      if (await action() !== false) await load();
    } catch (requestError) {
      setActionError(requestError);
    } finally {
      setBusy(false);
    }
  }

  async function handleReactionToggle(post, reactionType, reactionKey) {
    if (busy || status !== 'authenticated') return;
    setNotice('');
    await communityApi.togglePostReaction({
      groupId,
      post,
      reactionType,
      reactionKey,
      authenticated: status === 'authenticated',
      inFlightKeys: reactionInFlightRef.current,
      reloadThread,
      setError: setActionError,
      onStart: () => setReactingPostKeys(new Set(reactionInFlightRef.current)),
      onFinish: () => setReactingPostKeys(new Set(reactionInFlightRef.current)),
    });
  }

  async function confirmModeratorChange() {
    if (!roleDialog || busy) return;
    const { member, nextRole } = roleDialog;
    setRoleDialog(null);
    await submit(null, async () => {
      await communityApi.updateGroupMemberRole(groupId, member.publicId, { roleCode: nextRole, charterAcknowledged: true });
      setNotice(nextRole === 'group_moderator' ? t('Đã chỉ định Điều phối viên nhóm.') : t('Đã thu hồi quyền Điều phối viên nhóm.'));
    });
  }

  async function decideJoinRequest(request, decision) {
    if (busy) return;
    await submit(null, async () => {
      await communityApi.decideJoinRequest(groupId, request.publicId, { decision, charterAcknowledged: true });
      setNotice(decision === 'approve' ? t('Đã duyệt yêu cầu tham gia.') : t('Đã từ chối yêu cầu tham gia.'));
    });
  }

  const groupTitle = groupId ? (cleanSyntheticTitle(group?.name) || t('Thảo luận nhóm học tập')) : t('Cộng đồng học tập');
  const groupVis = VISIBILITY_META[group?.visibility] || VISIBILITY_META.public;
  const GroupVisIcon = groupVis.icon;
  const archived = group?.status === 'archived';

  return (
    <div className="community-page grid gap-5 ll-enter">
      <PageHeader
        eyebrow={t('Cộng đồng học tập')}
        title={groupTitle}
        description={
          groupId
            ? (cleanSyntheticTitle(group?.description) || t('Không gian trao đổi chuyên môn, hỏi đáp và đồng hành cùng người học IT.'))
            : status === 'authenticated'
              ? t('Khám phá nhóm học tập theo chủ đề, đọc thảo luận từ cộng đồng và chia sẻ kinh nghiệm của bạn.')
              : t('Xem các nhóm học tập theo chủ đề. Đăng nhập để đọc thảo luận và tham gia.')
        }
        breadcrumbs={groupId ? [{ label: t('Cộng đồng'), to: '/community' }, { label: groupTitle }] : []}
        actions={
          <>
            <Button type="button" variant="secondary" onClick={() => setCharterOpen(true)}>
              <ShieldCheck size={15} aria-hidden="true" />
              <span>{t('Quy ước')}</span>
            </Button>
            {groupId && group && status === 'authenticated' && !archived && Boolean(group.viewerRoleCode) && (
              <Button
                type="button"
                variant="primary"
                onClick={() => {
                  setForm((v) => ({ ...v, postType: 'discussion', title: '', body: '', charterAcknowledged: false }));
                  setComposerOpen(true);
                }}
              >
                <MessageSquarePlus size={15} aria-hidden="true" />
                <span>{t('Chia sẻ kiến thức')}</span>
              </Button>
            )}
            {!groupId && status === 'authenticated' && (
              <Button
                type="button"
                variant="primary"
                onClick={() => {
                  setForm((v) => ({ ...v, name: '', topic: '', description: '', organizationId: '', charterAcknowledged: false }));
                  setCreateGroupOpen(true);
                }}
              >
                <Plus size={15} aria-hidden="true" />
                <span>{t('Tạo nhóm học tập')}</span>
              </Button>
            )}
          </>
        }
      />

      <CanonicalErrorAlert error={error} onRetry={load} busy={loading} />
      {!createGroupOpen && !composerOpen && !reportTarget && <CanonicalErrorAlert error={actionError} />}
      {notice && <Toast onDismiss={() => setNotice('')}>{notice}</Toast>}

      {loading && (groupId ? !group : groupsPagination === null && groups.length === 0) ? (
        <SkeletonCardList count={3} />
      ) : groupId && status !== 'authenticated' ? group && (
        <GuestGroupGate groupId={groupId} />
      ) : groupId ? group && (
        /* ---------- GROUP DETAIL & DISCUSSION FEED ---------- */
        <GroupThread
          memberList={memberList}
          postList={postList}
          onlyPostId={onlyPostId}
          GroupVisIcon={GroupVisIcon}
          busy={busy}
          decideJoinRequest={decideJoinRequest}
          joinRequests={joinRequests}
          expandedCommentsPostId={expandedCommentsPostId}
          form={form}
          group={group}
          groupId={groupId}
          handleReactionToggle={handleReactionToggle}
          members={members}
          onActionDone={(text) => { setNotice(text); void load(); }}
          reactingPostKeys={reactingPostKeys}
          set={set}
          setComposerOpen={setComposerOpen}
          setExpandedCommentsPostId={setExpandedCommentsPostId}
          setForm={setForm}
          setNotice={setNotice}
          setReportDetails={setReportDetails}
          setReportReason={setReportReason}
          setReportTarget={setReportTarget}
          setRoleDialog={setRoleDialog}
          setShowModerators={setShowModerators}
          showModerators={showModerators}
          status={status}
          submit={submit}
          thread={thread}
        />
      ) : (
        /* ---------- COMMUNITY HOME & DISCOVERY HUB ---------- */
        <>
          <GroupDiscovery
            activeTopic={activeTopic}
            busy={busy}
            filteredGroups={filteredGroups}
            groups={groups}
            scope={scope}
            setScope={(next) => { setScope(next); changeGroupList({ offset: 0 }); }}
            searchQuery={searchQuery}
            setActiveTopic={setActiveTopic}
            setCreateGroupOpen={setCreateGroupOpen}
            setNotice={setNotice}
            setSearchQuery={setSearchQuery}
            status={status}
            submit={submit}
            toolbar={<ListControls list={groupList} hideSearch label={t('Sắp xếp nhóm')} sorts={[['createdAt', t('Thời điểm tạo')], ['name', t('Tên')], ['members', t('Số thành viên')]]} pagination={groupsPagination} />}
            topics={topics}
          />
        </>
      )}

      <CommunityDialogs
        busy={busy}
        charterOpen={charterOpen}
        composerOpen={composerOpen}
        confirmModeratorChange={confirmModeratorChange}
        createGroupOpen={createGroupOpen}
        error={actionError}
        group={group}
        form={form}
        groupId={groupId}
        reportDetails={reportDetails}
        reportReason={reportReason}
        reportTarget={reportTarget}
        roleDialog={roleDialog}
        set={set}
        setCharterOpen={setCharterOpen}
        setComposerOpen={setComposerOpen}
        setCreateGroupOpen={setCreateGroupOpen}
        setForm={setForm}
        setNotice={setNotice}
        setReportDetails={setReportDetails}
        setReportReason={setReportReason}
        setReportTarget={setReportTarget}
        setRoleDialog={setRoleDialog}
        submit={submit}
      />
    </div>
  );
}
