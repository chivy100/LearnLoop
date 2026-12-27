import { useState } from 'react';
import { communityApi } from '../../api/community.js';
import Input from '../../components/ui/input.jsx';
import { cleanSyntheticTitle } from '../../components/ui/display-hygiene.js';
import { t } from '../../i18n/locale.js';
import ActionDialog from './ActionDialog.jsx';
import { isSameNameRefusal } from './community-shared.js';

/**
 * The confirmations of a study group page. `request.kind` says which one: leave, offer, archive, restore,
 * remove or block a member, edit or delete one's own content. `onDone(notice, { left })` runs after it worked.
 */
export default function GroupActionDialog({ request, groupId, onClose, onDone }) {
  const { kind, member, content } = request;
  const name = member ? cleanSyntheticTitle(member.displayName) : '';
  const isPost = content?.type === 'post';
  const [reason, setReason] = useState('');
  const [title, setTitle] = useState(content?.title ?? '');
  const [body, setBody] = useState(content?.body ?? '');
  const [agreed, setAgreed] = useState(false);
  const [sameName, setSameName] = useState(false);
  const dialog = { onClose };

  if (kind === 'leave') {
    return <ActionDialog {...dialog} danger title={t('Rời nhóm')} confirmLabel={t('Xác nhận rời nhóm')} description={t('Rời nhóm này? Bài viết đã đăng vẫn được giữ lại.')} onConfirm={async () => { await communityApi.leaveGroup(groupId); onDone(null, { left: true }); }} />;
  }
  if (kind === 'offer') {
    return (
      <ActionDialog
        {...dialog}
        title={t('Mời làm chủ nhóm')}
        confirmLabel={t('Gửi lời mời')}
        description={t('{name} cần bấm đồng ý thì mới thành chủ nhóm. Khi đó bạn trở thành Điều phối viên. Trong lúc chờ, bạn vẫn là chủ nhóm và hủy lời mời được.', { name })}
        onConfirm={async () => { await communityApi.transferOwnership(groupId, member.publicId); onDone(t('Đã gửi lời mời làm chủ nhóm.')); }}
      />
    );
  }
  if (kind === 'archive') {
    return (
      <ActionDialog
        {...dialog}
        danger
        title={t('Lưu trữ nhóm')}
        confirmLabel={t('Lưu trữ')}
        description={t('Sau khi lưu trữ:')}
        onConfirm={async () => {
          try {
            await communityApi.archiveGroup(groupId);
          } catch (error) {
            if (error?.response?.status !== 409) throw error;
            throw t('Nhóm còn báo cáo chờ xử lý. Hãy xử lý hết trong Kiểm duyệt nhóm rồi lưu trữ.');
          }
          onDone(t('Đã lưu trữ nhóm.'));
        }}
      >
        <ul className="list-disc space-y-1 pl-5 text-sm text-text-secondary">
          <li>{t('Nhóm không còn trong danh sách tìm kiếm và không ai xin tham gia được.')}</li>
          <li>{t('Thành viên vẫn đọc được bài cũ, thấy nhóm ở mục "Nhóm của tôi", nhưng không đăng, bình luận hay sửa được.')}</li>
          <li>{t('Dữ liệu được giữ nguyên và chủ nhóm khôi phục lại được bất cứ lúc nào.')}</li>
        </ul>
      </ActionDialog>
    );
  }
  if (kind === 'restore') {
    return (
      <ActionDialog
        {...dialog}
        title={t('Khôi phục nhóm')}
        confirmLabel={sameName ? t('Vẫn khôi phục') : t('Khôi phục')}
        description={t('Nhóm hoạt động lại như trước, với đúng các thành viên và bài viết hiện có.')}
        onConfirm={async () => {
          try {
            await communityApi.restoreGroup(groupId, sameName ? { allowDuplicateName: true } : {});
          } catch (error) {
            if (!isSameNameRefusal(error)) throw error;
            setSameName(true);
            throw error;
          }
          onDone(t('Đã khôi phục nhóm.'));
        }}
      />
    );
  }
  if (kind === 'remove' || kind === 'block') {
    const block = kind === 'block';
    return (
      <ActionDialog
        {...dialog}
        danger
        ready={Boolean(reason.trim())}
        title={block ? t('Chặn khỏi nhóm') : t('Đưa ra khỏi nhóm')}
        confirmLabel={block ? t('Chặn') : t('Đưa ra khỏi nhóm')}
        description={block
          ? t('{name} rời nhóm ngay và không vào lại được cho đến khi chủ nhóm bỏ chặn. Bài đã đăng vẫn được giữ.', { name })
          : t('{name} rời nhóm ngay nhưng vẫn có thể tham gia lại. Bài đã đăng vẫn được giữ.', { name })}
        onConfirm={async () => {
          await communityApi.endMembership(groupId, member.publicId, kind, reason.trim());
          onDone(block ? t('Đã chặn {name}.', { name }) : t('Đã đưa {name} ra khỏi nhóm.', { name }));
        }}
      >
        <label className="field">
          <span>{t('Lý do')}</span>
          <Input required name="group_member_reason" maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
          <small className="text-muted">{t('Người này nhận thông báo nhưng không thấy lý do. Lý do được lưu lại cho chủ nhóm, điều phối viên và nhật ký kiểm toán.')}</small>
        </label>
      </ActionDialog>
    );
  }
  if (kind === 'delete') {
    return (
      <ActionDialog
        {...dialog}
        danger
        title={isPost ? t('Xóa bài viết') : t('Xóa bình luận')}
        confirmLabel={t('Xóa')}
        description={isPost
          ? t('Bài viết và các bình luận trong đó sẽ không còn hiển thị với mọi người. Bạn không tự khôi phục được. Người điều phối nhóm vẫn xem lại được bài này.')
          : t('Bình luận sẽ không còn hiển thị với mọi người. Bạn không tự khôi phục được. Người điều phối nhóm vẫn xem lại được bình luận này.')}
        onConfirm={async () => { await communityApi.deleteContent(groupId, content.type, content.id); onDone(isPost ? t('Đã xóa bài viết.') : t('Đã xóa bình luận.')); }}
      />
    );
  }
  return (
    <ActionDialog
      {...dialog}
      ready={agreed && Boolean(body.trim()) && (!isPost || Boolean(title.trim()))}
      title={isPost ? t('Sửa bài viết') : t('Sửa bình luận')}
      confirmLabel={t('Lưu thay đổi')}
      description={t('Nội dung đã sửa sẽ có dòng "đã sửa" để mọi người biết.')}
      onConfirm={async () => {
        await communityApi.editContent(groupId, content.type, content.id, { ...(isPost ? { title } : {}), body, charterAcknowledged: agreed });
        onDone(isPost ? t('Đã cập nhật bài viết.') : t('Đã cập nhật bình luận.'));
      }}
    >
      {isPost && <label className="field"><span>{t('Tiêu đề')}</span><Input required name="content_edit_title" maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} /></label>}
      <label className="field"><span>{t('Nội dung')}</span><textarea required name="content_edit_body" rows="5" maxLength={isPost ? 5000 : 1500} value={body} onChange={(event) => setBody(event.target.value)} /></label>
      <label className="community-check">
        <input type="checkbox" required name="content_edit_charter" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
        <span>{t('Tôi đã đọc và đồng ý tuân thủ Quy ước cộng đồng.')}</span>
      </label>
    </ActionDialog>
  );
}
