import Tabs from '../../components/ui/tabs.jsx';
import { t } from '../../i18n/locale.js';
import { Plus, Search, Sparkles, UsersRound } from 'lucide-react';
import Input from '../../components/ui/input.jsx';
import EmptyState from '../../components/ui/empty-state.jsx';
import Button from '../../components/ui/button.jsx';
import { cleanSyntheticTitle, getInitials } from '../../components/ui/display-hygiene.js';
import { Link } from 'react-router-dom';
import { communityApi } from '../../api/community.js';
import { VISIBILITY_META } from './community-shared.js';

export default function GroupDiscovery({
  activeTopic,
  busy,
  filteredGroups,
  groups,
  searchQuery,
  setActiveTopic,
  setCreateGroupOpen,
  setNotice,
  setSearchQuery,
  status,
  submit,
  topics,
}) {
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          label={t('Lọc theo chủ đề')}
          value={activeTopic}
          onChange={setActiveTopic}
          items={[['all', t('Tất cả chủ đề ({length})', { length: groups.length })], ...topics.map((topic) => [topic, topic])]}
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
          title={groups.length === 0 ? t('Chưa có nhóm học tập công khai') : t('Không tìm thấy nhóm phù hợp')}
          description={groups.length === 0 ? t('Hãy tạo nhóm đầu tiên để bắt đầu trao đổi cùng cộng đồng IT.') : t('Thử thay đổi từ khóa hoặc chọn lại chủ đề khác.')}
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
            const joined = Boolean(item.viewerRoleCode || (item.membershipStatus === 'active' && item.roleCode));
            const pending = item.membershipStatus === 'pending';
            const canOpen = item.visibility === 'public' || joined;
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
                  <span className="status-pill shrink-0 inline-flex items-center gap-1">
                    <VisIcon size={11} aria-hidden="true" />
                    <span>{vis.label}</span>
                  </span>
                </div>

                {cleanDesc && <p className="text-sm text-text-secondary leading-relaxed line-clamp-2">{cleanDesc}</p>}

                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
                  {canOpen ? (
                    <Link className="text-sm font-semibold text-teal-700" to={`/community/groups/${encodeURIComponent(item.publicId)}`}>
                      {t('Mở thảo luận nhóm →')}
                    </Link>
                  ) : (
                    <span className="text-sm text-muted">{t('Chỉ thành viên xem được thảo luận')}</span>
                  )}
                  {status === 'authenticated' && (
                    joined ? (
                      <span className="status-pill status-verified_active">{t('Đã tham gia')}</span>
                    ) : pending ? (
                      <span className="status-pill">{t('Đang chờ duyệt')}</span>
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
