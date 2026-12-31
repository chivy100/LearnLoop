import { useState } from 'react';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import Dialog from '../../components/ui/dialog.jsx';
import { t } from '../../i18n/locale.js';
import Button from '../../components/ui/button.jsx';
import { communityApi } from '../../api/community.js';
import { useUnsavedWarning } from '../../components/use-unsaved-warning.js';
import Input from '../../components/ui/input.jsx';
import { useAuth } from '../../auth/AuthProvider.jsx';
import { cleanSyntheticTitle, formatWorkspaceName } from '../../components/ui/display-hygiene.js';
import { hasInternalOrgRole } from '../roles-policy.js';
import { CHARTER, REPORT_REASON_LABELS, isSameNameRefusal, visibilityLabel } from './community-shared.js';

export default function CommunityDialogs({
  busy,
  charterOpen,
  composerOpen,
  confirmModeratorChange,
  createGroupOpen,
  error,
  form,
  group,
  groupId,
  reportDetails,
  reportReason,
  reportTarget,
  roleDialog,
  set,
  setCharterOpen,
  setComposerOpen,
  setCreateGroupOpen,
  setForm,
  setNotice,
  setReportDetails,
  setReportReason,
  setReportTarget,
  setRoleDialog,
  submit,
}) {
  const { orgContexts = [], activeOrganizationPublicId } = useAuth();
  // An employer is an outside partner and cannot open an internal group, so that organization is not offered.
  const organizations = orgContexts.filter((context) => String(context.organizationStatus || '').toLowerCase() === 'approved' && hasInternalOrgRole(context.roles));
  const [sameName, setSameName] = useState(false);
  // The composer keeps its text while closed, so the warning stays until the post is sent.
  useUnsavedWarning(Boolean(form.body?.trim()));
  // The picked organization, else the current workspace, else the first one.
  const selectedOrganizationId = [form.organizationId, activeOrganizationPublicId, organizations[0]?.organizationPublicId]
    .find((id) => organizations.some((context) => context.organizationPublicId === id)) ?? '';

  return (
    <>
      {/* Dialog: Community Charter */}
      <Dialog
        open={charterOpen}
        title={t('Quy ước cộng đồng')}
        description={t('Những nguyên tắc giúp không gian học tập luôn tôn trọng, xây dựng và an toàn.')}
        onClose={() => setCharterOpen(false)}
        footer={<Button type="button" variant="primary" onClick={() => setCharterOpen(false)}>{t('Đã hiểu')}</Button>}
      >
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-text-secondary">
          {CHARTER.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </Dialog>

      {/* Dialog: Create Group */}
      <Dialog
        open={createGroupOpen}
        title={t('Tạo nhóm học tập mới')}
        description={t('Tạo một không gian chuyên môn để học viên cùng trao đổi và hỗ trợ lẫn nhau.')}
        onClose={() => setCreateGroupOpen(false)}
      >
        <form
          className="grid gap-4"
          onSubmit={(event) => submit(event, async () => {
            try {
              await communityApi.createGroup({
                name: form.name,
                topic: form.topic,
                description: form.description || null,
                visibility: form.visibility,
                ...(form.visibility === 'org_restricted' ? { organizationId: selectedOrganizationId } : {}),
                ...(sameName ? { allowDuplicateName: true } : {}),
                charterAcknowledged: form.charterAcknowledged,
              });
            } catch (createError) {
              setSameName(isSameNameRefusal(createError));
              throw createError;
            }
            setSameName(false);
            setCreateGroupOpen(false);
            setNotice(t('Đã tạo nhóm học tập mới.'));
            setForm((v) => ({ ...v, name: '', topic: '', description: '', organizationId: '', charterAcknowledged: false }));
          })}
        >
          <CanonicalErrorAlert error={error} />
          <label className="field" htmlFor="community-group-name">
            <span>{t('Tên nhóm')}</span>
            <Input id="community-group-name" name="groupName" required maxLength={160} value={form.name} onChange={(event) => { setSameName(false); set('name')(event); }} />
          </label>
          <label className="field" htmlFor="community-group-topic">
            <span>{t('Chủ đề')}</span>
            <Input id="community-group-topic" name="groupTopic" required maxLength={160} value={form.topic} onChange={set('topic')} />
          </label>
          <label className="field" htmlFor="community-group-description">
            <span>{t('Mô tả (tùy chọn)')}</span>
            <textarea id="community-group-description" name="groupDescription" maxLength={1000} value={form.description} onChange={set('description')} rows="3" />
          </label>
          <label className="field" htmlFor="community-group-visibility">
            <span>{t('Phạm vi hiển thị')}</span>
            <select id="community-group-visibility" name="groupVisibility" value={form.visibility} onChange={set('visibility')}>
              <option value="public">{t('Công khai')}</option>
              <option value="restricted">{t('Hạn chế (cần duyệt)')}</option>
              {organizations.length > 0 && <option value="org_restricted">{t('Giới hạn trong tổ chức')}</option>}
            </select>
          </label>
          {form.visibility === 'org_restricted' && (
            <label className="field" htmlFor="community-group-org-id">
              <span>{t('Chọn tổ chức')}</span>
              <select id="community-group-org-id" name="organizationId" required value={selectedOrganizationId} onChange={set('organizationId')}>
                {organizations.map((context) => (
                  <option key={context.organizationPublicId} value={context.organizationPublicId}>{formatWorkspaceName(context.name)}</option>
                ))}
              </select>
            </label>
          )}
          <label className="community-check" htmlFor="community-group-charter">
            <input id="community-group-charter" name="groupCharter" type="checkbox" checked={form.charterAcknowledged} onChange={set('charterAcknowledged')} required />
            <span>{t('Tôi đã đọc và đồng ý tuân thủ Quy ước cộng đồng.')}</span>
          </label>
          <div className="button-row justify-end">
            <Button type="button" variant="secondary" onClick={() => setCreateGroupOpen(false)}>{t('Hủy')}</Button>
            <Button type="submit" disabled={busy || !form.charterAcknowledged}>
              {busy ? t('Đang tạo…') : sameName ? t('Vẫn tạo nhóm trùng tên') : t('Tạo nhóm học tập')}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Dialog: Share Knowledge Composer */}
      <Dialog
        open={composerOpen}
        title={t('Chia sẻ kiến thức')}
        description={group ? t('Đăng trong nhóm {name} ({visibility}).', { name: cleanSyntheticTitle(group.name), visibility: visibilityLabel(group) }) : undefined}
        onClose={() => setComposerOpen(false)}
      >
        <form
          className="grid gap-4"
          onSubmit={(event) => submit(event, async () => {
            await communityApi.createPost(groupId, {
              postType: form.postType,
              title: form.title,
              body: form.body,
              charterAcknowledged: form.charterAcknowledged,
            });
            setComposerOpen(false);
            setForm((v) => ({ ...v, title: '', body: '', charterAcknowledged: false }));
            setNotice(t('Đã đăng bài thảo luận.'));
          })}
        >
          <CanonicalErrorAlert error={error} />
          <label className="field" htmlFor="community-post-type">
            <span>{t('Loại bài viết')}</span>
            <select id="community-post-type" name="postType" value={form.postType} onChange={set('postType')}>
              <option value="discussion">{t('Thảo luận')}</option>
              <option value="q_and_a">{t('Hỏi & đáp (Q&A)')}</option>
            </select>
          </label>
          <label className="field" htmlFor="community-post-title">
            <span>{t('Tiêu đề')}</span>
            <Input id="community-post-title" name="postTitle" required maxLength={200} value={form.title} onChange={set('title')} />
          </label>
          <label className="field" htmlFor="community-post-body">
            <span>{t('Nội dung')}</span>
            <textarea id="community-post-body" name="postBody" required maxLength={5000} value={form.body} onChange={set('body')} rows="5" />
          </label>
          <label className="community-check" htmlFor="community-post-charter">
            <input id="community-post-charter" name="postCharter" type="checkbox" checked={form.charterAcknowledged} onChange={set('charterAcknowledged')} required />
            <span>{t('Tôi đã đọc và đồng ý tuân thủ Quy ước cộng đồng.')}</span>
          </label>
          <div className="button-row justify-end">
            <Button type="button" variant="secondary" onClick={() => setComposerOpen(false)}>{t('Hủy')}</Button>
            <Button type="submit" disabled={busy || !form.charterAcknowledged}>
              {busy ? t('Đang đăng…') : t('Đăng bài')}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Dialog: Report post / comment */}
      <Dialog
        open={Boolean(reportTarget)}
        title={reportTarget?.type === 'comment' ? t('Báo cáo bình luận') : t('Báo cáo bài viết')}
        description={t('Báo cáo sẽ được gửi ẩn danh tới điều phối viên để xem xét.')}
        onClose={() => setReportTarget(null)}
      >
        <form
          className="grid gap-4"
          onSubmit={(event) => submit(event, async () => {
            if (reportTarget.type === 'comment') {
              await communityApi.submitReport({ groupId, commentId: reportTarget.id, reasonCategory: reportReason, details: reportDetails || null });
            } else {
              await communityApi.submitReport({ groupId, postId: reportTarget.id, reasonCategory: reportReason, details: reportDetails || null });
            }
            setReportTarget(null);
            setNotice(t('Đã gửi báo cáo để điều phối viên xem xét.'));
          })}
        >
          <CanonicalErrorAlert error={error} />
          <label className="field" htmlFor="community-report-reason">
            <span>{t('Nhóm lý do')}</span>
            <select id="community-report-reason" name="reportReason" required value={reportReason} onChange={(e) => setReportReason(e.target.value)}>
              <option value="">{t('Chọn lý do')}</option>
              {Object.entries(REPORT_REASON_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="field" htmlFor="community-report-details">
            <span>{t('Chi tiết bổ sung (tùy chọn)')}</span>
            <textarea id="community-report-details" name="reportDetails" maxLength={500} rows="3" value={reportDetails} onChange={(e) => setReportDetails(e.target.value)} />
          </label>
          <div className="button-row justify-end">
            <Button type="button" variant="secondary" onClick={() => setReportTarget(null)}>{t('Hủy')}</Button>
            <Button type="submit" variant="danger" disabled={busy}>{t('Gửi báo cáo')}</Button>
          </div>
        </form>
      </Dialog>

      {/* Dialog: Moderator change confirmation */}
      <Dialog
        open={Boolean(roleDialog)}
        title={roleDialog?.nextRole === 'group_moderator' ? t('Chỉ định điều phối viên') : t('Thu hồi quyền Điều phối viên nhóm')}
        description={roleDialog
          ? t('Xác nhận {value} quyền Điều phối viên nhóm đối với {value2}.', { value: roleDialog.nextRole === 'group_moderator' ? t('chỉ định') : t('thu hồi'), value2: cleanSyntheticTitle(roleDialog.member.displayName) })
          : ''}
        onClose={() => setRoleDialog(null)}
        footer={
          <div className="button-row">
            <Button type="button" variant="secondary" onClick={() => setRoleDialog(null)}>{t('Hủy')}</Button>
            <Button
              type="button"
              variant={roleDialog?.nextRole === 'group_moderator' ? 'primary' : 'danger'}
              disabled={busy}
              onClick={() => { void confirmModeratorChange(); }}
            >
              {roleDialog?.nextRole === 'group_moderator' ? t('Xác nhận chỉ định') : t('Xác nhận thu hồi')}
            </Button>
          </div>
        }
      >
        <p className="muted-copy text-sm">{t('Quyền Điều phối viên nhóm chỉ có hiệu lực trong phạm vi nhóm học tập này.')}</p>
      </Dialog>
    </>
  );
}
