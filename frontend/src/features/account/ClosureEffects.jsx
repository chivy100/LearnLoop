import { Link } from 'react-router-dom';
import StatusNotice from '../../components/ui/status-notice.jsx';
import { formatWorkspaceName } from '../../components/ui/display-hygiene.js';
import { t } from '../../i18n/locale.js';
import { closureBlockers } from './closure-model.js';

const BLOCKED = Object.freeze({
  own: {
    platform_admin: () => t('Bạn đang giữ quyền Quản trị viên nền tảng. Hãy xin từ nhiệm quyền này trước.'),
    only_org_admin: (names) => t('Bạn là Quản trị tổ chức duy nhất của: {names}. Hãy nhờ Quản trị viên nền tảng phân công thêm một người trước khi đóng tài khoản.', { names }),
    group_owner: () => t('Bạn là chủ duy nhất của các nhóm dưới đây. Hãy mở từng nhóm và chuyển quyền chủ nhóm cho thành viên khác trước.'),
  },
  other: {
    platform_admin: () => t('Tài khoản này đang giữ quyền Quản trị viên nền tảng. Hãy đề nghị thu hồi quyền ở mục "Quyền nền tảng" trước.'),
    only_org_admin: (names) => t('Đây là Quản trị tổ chức duy nhất của: {names}. Hãy phân công thêm một người ở trang Tổ chức trước.', { names }),
  },
});

const groupNames = (groups) => groups.map((group) => group.name).join(', ');

/** What closing an account changes, and what has to be settled first. `self` is the owner looking at their own account. */
export default function ClosureEffects({ preview, self = false }) {
  const blockers = closureBlockers(preview, { self });
  const texts = self ? BLOCKED.own : BLOCKED.other;
  const transfer = preview.groups.filter((group) => group.outcome === 'transfer');
  const archive = preview.groups.filter((group) => group.outcome === 'archive');
  const keep = preview.groups.filter((group) => group.outcome === 'keep');
  const { posts, comments } = preview.contentKept;

  return (
    <div className="grid gap-3 text-sm">
      {blockers.map((blocker) => (
        <StatusNotice key={blocker.code} variant="warning" title={t('Chưa đóng được')}>
          {texts[blocker.code](blocker.names.map(formatWorkspaceName).join(', '))}
          {blocker.code === 'group_owner' && (
            <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {transfer.map((group) => <Link key={group.groupId} className="underline" to={`/community/groups/${encodeURIComponent(group.groupId)}`}>{t('Mở nhóm {name}', { name: group.name })}</Link>)}
            </span>
          )}
        </StatusNotice>
      ))}
      <div>
        <p className="font-semibold">{t('Khi đóng tài khoản:')}</p>
        <ul className="mt-1 grid list-disc gap-1 pl-5 [overflow-wrap:anywhere]">
          <li>{t('Tên, email và dữ liệu cá nhân bị xóa hoặc thay bằng dòng "Tài khoản đã đóng". Không khôi phục được.')}</li>
          <li>{t('Mọi thiết bị bị đăng xuất và không đăng nhập lại được.')}</li>
          <li>
            {preview.organizations.length > 0
              ? t('Rời các tổ chức: {names}.', { names: preview.organizations.map((item) => formatWorkspaceName(item.name)).join(', ') })
              : t('Không có tổ chức nào phải rời.')}
          </li>
          {!self && transfer.length > 0 && <li>{t('Nhóm chuyển cho chủ mới: {names}.', { names: groupNames(transfer) })}</li>}
          {archive.length > 0 && <li>{t('Nhóm không còn ai tiếp quản nên sẽ được lưu trữ: {names}.', { names: groupNames(archive) })}</li>}
          {keep.length > 0 && <li>{t('Nhóm vẫn hoạt động vì còn chủ khác: {names}.', { names: groupNames(keep) })}</li>}
          <li>
            {posts + comments > 0
              ? t('Vẫn còn trong các nhóm, không kèm tên: {posts} bài viết và {comments} bình luận.', { posts, comments })
              : t('Không có bài viết hay bình luận nào còn lại trong các nhóm.')}
          </li>
        </ul>
      </div>
    </div>
  );
}
