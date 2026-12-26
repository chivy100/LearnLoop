import { useState } from 'react';
import ListControls from '../../components/ui/list-controls.jsx';
import Dialog from '../../components/ui/dialog.jsx';
import EmptyState from '../../components/ui/empty-state.jsx';
import { Flag, MessageSquarePlus, MessageSquareText, ShieldCheck } from 'lucide-react';
import { t } from '../../i18n/locale.js';
import Button from '../../components/ui/button.jsx';
import { Link, useNavigate } from 'react-router-dom';
import { cleanSyntheticTitle, getInitials } from '../../components/ui/display-hygiene.js';
import { REACTION_OPTIONS, isReactionPressed } from '../../api/community-reaction.js';
import { communityApi } from '../../api/community.js';
import { REACTION_LABELS, formatTimestamp } from './community-shared.js';

export default function GroupThread({
  GroupVisIcon,
  busy,
  decideJoinRequest,
  expandedCommentsPostId,
  form,
  group,
  groupId,
  groupVis,
  handleReactionToggle,
  joinRequests,
  memberList,
  members,
  postList,
  reactingPostKeys,
  set,
  setComposerOpen,
  setExpandedCommentsPostId,
  setForm,
  setNotice,
  setReportDetails,
  setReportReason,
  setReportTarget,
  setRoleDialog,
  setShowModerators,
  showModerators,
  status,
  submit,
  thread,
}) {
  const navigate = useNavigate();
  const [confirmLeave, setConfirmLeave] = useState(false);
  // One owner-only decision waits for confirmation at a time: hand the group over, or archive it.
  const [ownerAction, setOwnerAction] = useState(null);
  async function confirmOwnerAction() {
    const chosen = ownerAction;
    setOwnerAction(null);
    await submit(null, async () => {
      if (chosen.member) {
        await communityApi.transferOwnership(groupId, chosen.member.publicId);
        setNotice(t('Đã chuyển quyền chủ nhóm.'));
      } else {
        try {
          await communityApi.archiveGroup(groupId);
        } catch (error) {
          if (error?.response?.status !== 409) throw error;
          throw t('Nhóm còn báo cáo chờ xử lý. Hãy xử lý hết trong Kiểm duyệt nhóm rồi lưu trữ.');
        }
        navigate('/community');
        return false;
      }
    });
  }
  // The profile page only answers to people who share a study group, so names link for signed-in readers.
  const nameLink = (publicId, name) => (status === 'authenticated' && publicId
    ? <Link className="text-inherit hover:underline" to={`/profiles/${publicId}`}>{name}</Link>
    : name);
  const [groupEdit, setGroupEdit] = useState(null);
  const canLeave = status === 'authenticated' && ['member', 'group_moderator'].includes(group?.viewerRoleCode);
  return (
    <div className="ll-dash-grid">
      <div className="grid gap-4 content-start">
        {canLeave && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {confirmLeave ? (
              <>
                <span className="text-sm text-muted">{t('Rời nhóm này? Bài viết đã đăng vẫn được giữ lại.')}</span>
                <Button type="button" variant="secondary" disabled={busy} onClick={() => setConfirmLeave(false)}>{t('Hủy')}</Button>
                <Button
                  type="button"
                  variant="primary"
                  disabled={busy}
                  onClick={() => submit(null, async () => {
                    await communityApi.leaveGroup(groupId);
                    navigate('/community');
                  })}
                >
                  {t('Xác nhận rời nhóm')}
                </Button>
              </>
            ) : (
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setConfirmLeave(true)}>{t('Rời nhóm')}</Button>
            )}
          </div>
        )}
        <ListControls list={postList} label={t('Tìm trong thảo luận')} filters={[['postType', t('Loại bài viết'), { discussion: t('Thảo luận'), q_and_a: t('Hỏi & đáp (Q&A)') }]]} sorts={[['createdAt', t('Thời điểm tạo')], ['title', t('Tiêu đề')]]} pagination={thread.pagination} />
        {thread.posts.length === 0 ? (
          <EmptyState
            icon={MessageSquareText}
            title={postList.q ? t('Không tìm thấy kết quả phù hợp') : t('Chưa có bài thảo luận nào')}
            description={postList.q ? t('Hãy thử từ khóa khác.') : t('Hãy mở đầu cuộc trao đổi bằng một câu hỏi chuyên môn hoặc kinh nghiệm thực tế.')}
            action={
              status === 'authenticated' ? (
                <Button type="button" variant="primary" onClick={() => setComposerOpen(true)}>
                  <MessageSquarePlus size={15} aria-hidden="true" />
                  {t('Chia sẻ kiến thức')}
                </Button>
              ) : (
                <Link className="button button-secondary" to="/login">{t('Đăng nhập để thảo luận')}</Link>
              )
            }
          />
        ) : (
          thread.posts.map((post) => {
            const postComments = thread.comments.filter((c) => String(c.postId) === String(post.id));
            const showCommentForm = expandedCommentsPostId === post.id;
            const authorName = cleanSyntheticTitle(post.authorDisplayName) || t('Thành viên');
            return (
              <article className="ll-post-card" key={post.id}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="ll-avatar" aria-hidden="true">{getInitials(authorName)}</span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink truncate">{nameLink(post.authorPublicId, authorName)}</p>
                      <p className="text-xs text-muted flex flex-wrap items-center gap-1.5">
                        <span>{post.postType === 'q_and_a' ? t('Hỏi & đáp') : t('Thảo luận')}</span>
                        {post.createdAt && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">{formatTimestamp(post.createdAt)}</span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                  <span className={`status-pill ${post.postType === 'q_and_a' ? 'status-validated' : ''}`}>
                    {post.postType === 'q_and_a' ? 'Q&A' : t('Thảo luận')}
                  </span>
                </div>

                <div>
                  <h2 className="text-lg font-semibold text-teal-900 leading-snug">{post.title}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-ink whitespace-pre-wrap">{post.body}</p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
                  <div className="reaction-list" aria-label={t('Phản hồi tích cực')}>
                    {REACTION_OPTIONS.map(([type, key]) => {
                      const pressed = isReactionPressed({ viewerReaction: post.viewerReaction, reactionKey: key, authenticated: status === 'authenticated' });
                      const isReacting = reactingPostKeys.has(`post:${post.id}`);
                      return (
                        <button
                          key={type}
                          type="button"
                          className="ll-reaction-btn"
                          aria-pressed={pressed ? 'true' : 'false'}
                          disabled={busy || isReacting || status !== 'authenticated'}
                          onClick={() => { void handleReactionToggle(post, type, key); }}
                        >
                          <span>{REACTION_LABELS[type] || type}</span>
                          <span className="tabular-nums font-semibold">{post.reactionCounts?.[key] ?? 0}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {status === 'authenticated' && (
                      <button
                        type="button"
                        className="ll-reaction-btn"
                        onClick={() => {
                          setForm((v) => ({ ...v, comment: '', commentParentId: null, charterAcknowledged: false }));
                          setExpandedCommentsPostId(showCommentForm ? null : post.id);
                        }}
                      >
                        <MessageSquareText size={14} aria-hidden="true" />
                        <span>{t('Bình luận ({length})', { length: postComments.length })}</span>
                      </button>
                    )}
                    {status === 'authenticated' && ['member', 'group_moderator', 'group_owner'].includes(group?.viewerRoleCode) && (
                      <button
                        type="button"
                        className="ll-reaction-btn"
                        aria-label={t('Báo cáo bài viết')}
                        title={t('Báo cáo bài viết')}
                        onClick={() => { setReportTarget({ type: 'post', id: post.id }); setReportReason(''); setReportDetails(''); }}
                      >
                        <Flag size={13} aria-hidden="true" />
                        <span className="sr-only sm:not-sr-only">{t('Báo cáo')}</span>
                      </button>
                    )}
                  </div>
                </div>

                {postComments.length > 0 && (
                  <div className="grid gap-2.5 pt-1">
                    {postComments.map((comment) => {
                      const cAuthor = cleanSyntheticTitle(comment.authorDisplayName) || t('Thành viên');
                      return (
                        <div className="community-comment grid gap-1" key={comment.id}>
                          <p className="text-sm text-ink leading-relaxed">{comment.body}</p>
                          <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                            <span className="font-medium text-text-secondary">{nameLink(comment.authorPublicId, cAuthor)}</span>
                            {status === 'authenticated' && Number(comment.depth) < 2 && (
                              <button
                                type="button"
                                className="text-button text-xs"
                                onClick={() => {
                                  setForm((v) => ({ ...v, comment: '', commentParentId: comment.id, charterAcknowledged: false }));
                                  setExpandedCommentsPostId(post.id);
                                }}
                              >
                                {t('Trả lời')}
                              </button>
                            )}
                            {status === 'authenticated' && ['member', 'group_moderator', 'group_owner'].includes(group?.viewerRoleCode) && (
                              <button
                                type="button"
                                className="text-button text-xs"
                                onClick={() => { setReportTarget({ type: 'comment', id: comment.id }); setReportReason(''); setReportDetails(''); }}
                              >
                                {t('Báo cáo')}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {status === 'authenticated' && showCommentForm && (
                  <form
                    className="community-comment-form"
                    onSubmit={(event) => submit(event, async () => {
                      await communityApi.createComment(groupId, post.id, {
                        body: form.comment,
                        parentCommentId: form.commentParentId,
                        charterAcknowledged: form.charterAcknowledged,
                      });
                      setForm((v) => ({ ...v, comment: '', commentParentId: null, charterAcknowledged: false }));
                      setExpandedCommentsPostId(null);
                      setNotice(t('Đã gửi bình luận.'));
                    })}
                  >
                    <label className="field" htmlFor={`comment-body-${post.id}`}>
                      <span>{form.commentParentId ? t('Trả lời bình luận') : t('Viết bình luận')}</span>
                      <textarea id={`comment-body-${post.id}`} name={`commentBody_${post.id}`} required maxLength={1500} rows="2" value={form.comment} onChange={set('comment')} />
                    </label>
                    <label className="community-check" htmlFor={`comment-charter-${post.id}`}>
                      <input id={`comment-charter-${post.id}`} name={`commentCharter_${post.id}`} type="checkbox" checked={form.charterAcknowledged} onChange={set('charterAcknowledged')} required />
                      <span>{t('Tôi đã đọc và tuân thủ Quy ước cộng đồng.')}</span>
                    </label>
                    <div className="button-row">
                      <Button type="submit" variant="primary" disabled={busy || !form.charterAcknowledged}>
                        {form.commentParentId ? t('Gửi trả lời') : t('Gửi bình luận')}
                      </Button>
                      <Button type="button" variant="quiet" onClick={() => setExpandedCommentsPostId(null)}>{t('Hủy')}</Button>
                    </div>
                  </form>
                )}
              </article>
            );
          })
        )}
      </div>

      <aside className="grid gap-4 content-start" aria-label={t('Thông tin nhóm học tập')}>
        <section className="ll-dash-panel grid gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-teal-700">
            <GroupVisIcon size={14} aria-hidden="true" />
            <span>{groupVis.label}</span>
          </div>
          {group?.topic && (
            <div>
              <p className="text-xs text-muted">{t('Chủ đề chính')}</p>
              <p className="text-sm font-semibold text-ink mt-0.5">{group.topic}</p>
            </div>
          )}
          <div>
            <p className="text-xs text-muted">{t('Số bài thảo luận hiện có')}</p>
            <p className="text-lg font-bold text-teal-900 tabular-nums mt-0.5">{thread.pagination?.total ?? thread.posts.length}</p>
          </div>
          {['group_owner', 'group_moderator'].includes(group?.viewerRoleCode) && (
            <Link className="button button-secondary w-full" to={`/community/groups/${encodeURIComponent(groupId)}/moderation`}>
              <ShieldCheck size={15} aria-hidden="true" />
              <span>{t('Kiểm duyệt nhóm')}</span>
            </Link>
          )}
          <Link to="/community" className="text-xs font-semibold text-center pt-1">{t('← Xem tất cả nhóm học tập')}</Link>
        </section>

        {group?.viewerRoleCode === 'group_owner' && group?.visibility === 'restricted' && (
          <section className="ll-dash-panel grid gap-3" aria-labelledby="group-requests-title">
            <h2 id="group-requests-title" className="ll-dash-panel-title">{t('Yêu cầu tham gia')}</h2>
            {joinRequests.items.length === 0 ? (
              <p className="text-xs text-muted">{t('Không có yêu cầu nào đang chờ.')}</p>
            ) : (
              <ul className="community-moderator-list">
                {joinRequests.items.map((request) => (
                  <li key={request.publicId}>
                    <strong className="text-xs text-ink">{cleanSyntheticTitle(request.displayName)}</strong>
                    <span className="flex gap-2">
                      <Button type="button" variant="primary" disabled={busy} aria-label={`${t('Duyệt')}: ${request.displayName}`} onClick={() => decideJoinRequest(request, 'approve')}>{t('Duyệt')}</Button>
                      <Button type="button" variant="secondary" disabled={busy} aria-label={`${t('Từ chối')}: ${request.displayName}`} onClick={() => decideJoinRequest(request, 'reject')}>{t('Từ chối')}</Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {joinRequests.hasMore && <p className="text-xs text-muted">{t('Còn yêu cầu khác, sẽ hiện sau khi bạn xử lý bớt.')}</p>}
          </section>
        )}

        {group?.viewerRoleCode === 'group_owner' && (
          <section className="ll-dash-panel grid gap-3" aria-labelledby="group-mod-title">
            <div className="flex items-center justify-between gap-2">
              <h2 id="group-mod-title" className="ll-dash-panel-title">{t('Điều phối viên')}</h2>
              <button type="button" className="text-button text-xs" onClick={() => setShowModerators((v) => !v)}>
                {showModerators ? t('Thu gọn') : t('Quản lý')}
              </button>
            </div>
            {showModerators && <ListControls list={memberList} label={t('Tìm thành viên')} filters={[['role', t('Vai trò'), { member: t('Thành viên'), group_moderator: t('Điều phối viên') }]]} sorts={[['name', t('Tên')], ['role', t('Vai trò')]]} pagination={members.pagination} />}
            {showModerators && (
              members.filter((m) => m.roleCode !== 'group_owner').length === 0 ? (
                <p className="text-xs text-muted">{t('Chưa có thành viên hoạt động khác trong nhóm.')}</p>
              ) : (
                <ul className="community-moderator-list">
                  {members.filter((m) => m.roleCode !== 'group_owner').map((member) => (
                    <li key={member.publicId}>
                      <span className="text-xs">
                        <strong className="block text-ink">{nameLink(member.publicId, cleanSyntheticTitle(member.displayName))}</strong>
                        <span className="text-muted">{member.roleCode === 'group_moderator' ? t('Điều phối viên') : t('Thành viên')}</span>
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => {
                          const nextRole = member.roleCode === 'group_moderator' ? 'member' : 'group_moderator';
                          setRoleDialog({ member, nextRole });
                        }}
                      >
                        {member.roleCode === 'group_moderator' ? t('Thu hồi') : t('Chỉ định')}
                      </Button>
                      <Button type="button" variant="secondary" disabled={busy} aria-label={`${t('Chuyển quyền chủ nhóm')}: ${member.displayName}`} onClick={() => setOwnerAction({ member })}>
                        {t('Chuyển quyền chủ nhóm')}
                      </Button>
                    </li>
                  ))}
                </ul>
              )
            )}
          </section>
        )}
        {group?.viewerRoleCode === 'group_owner' && (
          <section className="ll-dash-panel grid gap-2" aria-labelledby="group-info-title">
            <h2 id="group-info-title" className="ll-dash-panel-title">{t('Thông tin nhóm')}</h2>
            {groupEdit ? (
              <form
                className="grid gap-2"
                onSubmit={(event) => submit(event, async () => {
                  await communityApi.updateGroup(groupId, { ...groupEdit, charterAcknowledged: true });
                  setGroupEdit(null);
                  setNotice(t('Đã cập nhật thông tin nhóm.'));
                })}
              >
                <label className="field"><span>{t('Tên nhóm')}</span><input name="groupEditName" required maxLength={160} value={groupEdit.name} onChange={(e) => setGroupEdit({ ...groupEdit, name: e.target.value })} /></label>
                <label className="field"><span>{t('Chủ đề')}</span><input name="groupEditTopic" required maxLength={160} value={groupEdit.topic} onChange={(e) => setGroupEdit({ ...groupEdit, topic: e.target.value })} /></label>
                <label className="field"><span>{t('Mô tả')}</span><textarea name="groupEditDescription" maxLength={1000} value={groupEdit.description} onChange={(e) => setGroupEdit({ ...groupEdit, description: e.target.value })} /></label>
                <div className="button-row">
                  <Button type="button" variant="secondary" onClick={() => setGroupEdit(null)}>{t('Hủy')}</Button>
                  <Button type="submit" disabled={busy}>{t('Lưu thay đổi')}</Button>
                </div>
              </form>
            ) : (
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setGroupEdit({ name: group.name ?? '', topic: group.topic ?? '', description: group.description ?? '' })}>{t('Sửa thông tin nhóm')}</Button>
            )}
          </section>
        )}
        {group?.viewerRoleCode === 'group_owner' && (
          <section className="ll-dash-panel grid gap-2" aria-labelledby="group-archive-title">
            <h2 id="group-archive-title" className="ll-dash-panel-title">{t('Lưu trữ nhóm')}</h2>
            <p className="text-xs text-muted">{t('Nhóm biến mất khỏi danh sách và không ai đăng bài được nữa. Dữ liệu vẫn được giữ.')}</p>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setOwnerAction({})}>{t('Lưu trữ nhóm')}</Button>
          </section>
        )}
      </aside>
      <Dialog
        open={Boolean(ownerAction)}
        title={ownerAction?.member ? t('Chuyển quyền chủ nhóm') : t('Lưu trữ nhóm')}
        description={ownerAction?.member
          ? t('{name} sẽ là chủ nhóm, còn bạn trở thành Điều phối viên. Chỉ chủ nhóm mới chuyển lại được.', { name: cleanSyntheticTitle(ownerAction.member.displayName) })
          : t('Không thể mở lại nhóm từ giao diện sau khi lưu trữ.')}
        onClose={() => setOwnerAction(null)}
        footer={(
          <div className="button-row">
            <Button type="button" variant="secondary" onClick={() => setOwnerAction(null)}>{t('Hủy')}</Button>
            <Button type="button" variant="danger" disabled={busy} onClick={() => { void confirmOwnerAction(); }}>{t('Xác nhận')}</Button>
          </div>
        )}
      />
    </div>
  );
}
