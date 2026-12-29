import Tabs from '../../components/ui/tabs.jsx';
import { t } from '../../i18n/locale.js';
import { Plus, Search, Sparkles, UsersRound } from 'lucide-react';
import Input from '../../components/ui/input.jsx';
import EmptyState from '../../components/ui/empty-state.jsx';
import Button from '../../components/ui/button.jsx';
import { cleanSyntheticTitle, getInitials } from '../../components/ui/display-hygiene.js';
import { Link } from 'react-router-dom';
import { communityApi } from '../../api/community.js';
import { GROUP_ROLE_LABELS, VISIBILITY_META, visibilityLabel, mayOpenGroup } from './community-shared.js';

export default function GroupDiscovery({
  activeTopic,
  busy,
  filteredGroups,
  groups,
  scope,
  searchQuery,
  setActiveTopic,
  setCreateGroupOpen,
  setNotice,
  setScope,
  setSearchQuery,
  status,
  submit,
  toolbar,
  topics,
}) {
  const own = scope !== 'all';
  const emptyTitle = groups.length > 0 || searchQuery.trim() || activeTopic !== 'all'
    ? t('Không tìm thấy nhóm phù hợp')
    : { all: t('Chưa có nhóm học tập công khai'), mine: t('Bạn chưa tham gia nhóm nào'), managed: t('Bạn chưa quản lý nhóm nào') }[scope];
  return (
    <div className="grid gap-5" data-list-root>
      {/* One row for whose groups and in what order, so the sort picker never pushes the list down. */}
      <div className="flex flex-wrap items-center gap-3 empty:hidden [&>.ll-list-bar]:my-0 [&>.ll-list-bar]:ml-auto">
        {status === 'authenticated' && (
          <Tabs label={t('Chọn danh sách nhóm')} value={scope} onChange={setScope} items={[['all', t('Tất cả')], ['mine', t('Nhóm của tôi')], ['managed', t('Tôi quản lý')]]} />
        )}
        {toolbar}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          label={t('Lọc theo chủ đề')}
          value={activeTopic}
          onChange={setActiveTopic}
          items={[['all', t('Tất cả chủ đề')], ...topics.map((topic) => [topic, topic])]}
        />
        <div className="relative min-w-[15rem] flex-1 max-w-xs">
          <Search size={15} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
          <Input
            id="community-search"
            name="communitySearch"
            type="search"
            className="pl-9"
            placeholder={t('Tìm nhóm học tập…')}
            aria-label={t('Tìm nhóm học tập')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {filteredGroups.length === 0 ? (
        <EmptyState
          icon={UsersRound}
          title={emptyTitle}
          description={own ? t('Mở mục "Tất cả" để tìm nhóm, hoặc tạo nhóm của riêng bạn.') : groups.length === 0 ? t('Hãy tạo nhóm đầu tiên để bắt đầu trao đổi cùng cộng đồng IT.') : t('Thử thay đổi từ khóa hoặc chọn lại chủ đề khác.')}
          action={
            status === 'authenticated' && (
              <Button type="button" variant="primary" onClick={() => setCreateGroupOpen(true)}>
                <Plus size={15} aria-hidden="true" />
                {t('Tạo nhóm học tập')}
              </Button>
            )
          }
        />
      ) : (
        <div className="ll-group-grid">
          {filteredGroups.map((item) => {
            const vis = VISIBILITY_META[item.visibility] || VISIBILITY_META.public;
            const VisIcon = vis.icon;
            const cleanName = cleanSyntheticTitle(item.name);
            const cleanDesc = cleanSyntheticTitle(item.description);
            const role = item.viewerRoleCode || (item.membershipStatus === 'active' ? item.roleCode : null);
            const joined = Boolean(role);
            const waiting = [
              item.waitingJoinCount > 0 && t('{total} yêu cầu tham gia chờ duyệt', { total: item.waitingJoinCount }),
              item.waitingReportCount > 0 && t('{total} báo cáo chờ xử lý', { total: item.waitingReportCount }),
            ].filter(Boolean);
            const pending = item.membershipStatus === 'pending';
            const canOpen = mayOpenGroup(item);
            return (
              <article className="ll-group-card" key={item.publicId}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="ll-avatar" aria-hidden="true">{getInitials(cleanName)}</span>
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold text-teal-900 leading-snug">{cleanName}</h2>
                      <p className="text-xs font-medium text-teal-700 mt-0.5">{item.topic}</p>
                    </div>
                  </div>
                  <span className="status-pill gap-1">
                    <VisIcon size={11} className="shrink-0" aria-hidden="true" />
                    <span>{visibilityLabel(item)}</span>
                  </span>
                </div>

                {cleanDesc && <p className="text-sm text-text-secondary leading-relaxed line-clamp-2">{cleanDesc}</p>}
                {item.status === 'archived' && <p className="text-sm text-muted">{t('Đã lưu trữ, chỉ đọc')}</p>}
                {waiting.length > 0 && <p className="text-sm font-semibold text-ink">{waiting.join(', ')}</p>}

                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
                  {status !== 'authenticated' ? (
                    <Link className="text-sm font-semibold text-teal-700" to="/login" state={{ from: item.visibility === 'public' ? `/community/groups/${encodeURIComponent(item.publicId)}` : '/community/groups' }}>
                      {item.visibility === 'public' ? t('Đăng nhập để xem thảo luận →') : t('Đăng nhập để xin tham gia →')}
                    </Link>
                  ) : canOpen ? (
                    <Link className="text-sm font-semibold text-teal-700" to={`/community/groups/${encodeURIComponent(item.publicId)}`}>
                      {t('Mở thảo luận nhóm →')}
                    </Link>
                  ) : (
                    <span className="text-sm text-muted">{t('Chỉ thành viên xem được thảo luận')}</span>
                  )}
                  {status === 'authenticated' && (
                    joined ? (
                      <span className="status-pill status-verified_active">{GROUP_ROLE_LABELS[role]}</span>
                    ) : pending ? (
                      <span className="status-pill">{t('Đang chờ duyệt')}</span>
                    ) : item.membershipStatus === 'blocked' ? (
                      <span className="text-sm text-muted">{t('Bạn không tham gia được nhóm này')}</span>
                    ) : (
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() => submit(null, async () => {
                          await communityApi.joinGroup(item.publicId, { charterAcknowledged: true });
                          setNotice(t('Đã ghi nhận yêu cầu tham gia nhóm.'));
                        })}
                      >
                        {item.visibility === 'restricted' ? t('Xin tham gia') : t('Tham gia')}
                      </Button>
                    )
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {status !== 'authenticated' && (
        <div className="ll-dash-panel flex flex-wrap items-center justify-between gap-3 bg-info-soft/50">
          <div className="flex items-center gap-3">
            <Sparkles size={18} aria-hidden="true" className="text-teal-700 shrink-0" />
            <p className="text-sm text-ink">{t('Đăng nhập để tạo nhóm học tập, tham gia thảo luận và bày tỏ cảm nhận về bài viết.')}</p>
          </div>
          <Link className="button button-primary" to="/login">{t('Đăng nhập')}</Link>
        </div>
      )}
    </div>
  );
}
