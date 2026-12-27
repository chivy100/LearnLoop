import { useEffect, useId, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Building2, Check, ChevronDown, UserRound } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider.jsx';
import { formatWorkspaceName } from './ui/display-hygiene.js';
import { t } from '../i18n/locale.js';
import { mustLeavePage } from '../features/workspace-path.js';

function getStatusMeta(rawStatus) {
  const status = String(rawStatus || '').toLowerCase();
  if (status === 'approved') return { label: t('Đang hoạt động'), cls: 'status-verified_active', dot: '' };
  if (status === 'suspended') return { label: t('Đang tạm khóa'), cls: 'status-rejected', dot: 'is-suspended' };
  if (status === 'draft') return { label: t('Nháp'), cls: 'status-cancelled', dot: 'is-draft' };
  return { label: t('Không rõ'), cls: '', dot: 'is-draft' };
}

/**
 * Accessible workspace/organization context switcher popover.
 * Shows full untruncated organization names and separate status badges.
 */
export default function ContextSwitcher() {
  const {
    orgContexts = [],
    activeOrganizationPublicId,
    setActiveOrganizationPublicId,
  } = useAuth();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const wrapRef = useRef(null);
  const listboxId = useId();

  const activeOrg = orgContexts.find((ctx) => ctx.organizationPublicId === activeOrganizationPublicId) || null;
  const activeLabel = activeOrg ? formatWorkspaceName(activeOrg.name) : t('Không gian cá nhân');
  const activeStatus = activeOrg ? getStatusMeta(activeOrg.organizationStatus) : null;

  useEffect(() => {
    if (!open) return undefined;
    function onDocClick(event) {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false);
    }
    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function selectContext(orgPublicId) {
    setActiveOrganizationPublicId(orgPublicId || null);
    if (mustLeavePage(location.pathname, orgPublicId || null)) navigate('/app');
    setOpen(false);
  }

  return (
    <div ref={wrapRef} className="ll-ctx-wrap">
      <button
        id="workspace-context-select"
        type="button"
        className="ll-ctx-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={t('Không gian làm việc: {activeLabel}', { activeLabel })}
        title={activeLabel}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="ll-ctx-trigger-icon" aria-hidden="true">
          {activeOrg ? <Building2 size={14} /> : <UserRound size={14} />}
        </span>
        <span className="ll-ctx-trigger-text">{activeLabel}</span>
        {activeStatus && (
          <span
            className={`ll-ctx-status-dot ${activeStatus.dot}`}
            aria-label={activeStatus.label}
            title={activeStatus.label}
          />
        )}
        <ChevronDown size={14} aria-hidden="true" className={`opacity-65 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div id={listboxId} role="listbox" aria-label={t('Chọn không gian làm việc')} className="ll-ctx-menu">
          <button
            type="button"
            role="option"
            aria-selected={!activeOrganizationPublicId}
            className={`ll-ctx-option ${!activeOrganizationPublicId ? 'is-selected' : ''}`}
            onClick={() => selectContext(null)}
          >
            <span className="min-w-0">
              <span className="ll-ctx-option-name flex items-center gap-1.5">
                <UserRound size={14} aria-hidden="true" className="text-teal-700 shrink-0" />
                {t('Không gian cá nhân')}
              </span>
              <span className="ll-ctx-option-sub block">{t('Hồ sơ, kỹ năng, lộ trình và nhật ký riêng tư')}</span>
            </span>
            {!activeOrganizationPublicId && <Check size={15} aria-hidden="true" className="text-teal-700 shrink-0 mt-0.5" />}
          </button>

          {orgContexts.length > 0 && (
            <div className="my-1.5 border-t border-hairline pt-1.5">
              <p className="px-2.5 pb-1 text-[0.68rem] font-semibold uppercase tracking-wider text-muted">
                {t('Tổ chức học tập')}
              </p>
              {orgContexts.map((context) => {
                const statusMeta = getStatusMeta(context.organizationStatus);
                const isSelected = activeOrganizationPublicId === context.organizationPublicId;
                const approved = String(context.organizationStatus || '').toLowerCase() === 'approved';
                const displayName = formatWorkspaceName(context.name);
                return (
                  <button
                    key={context.organizationPublicId}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={!approved}
                    className={`ll-ctx-option ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => selectContext(context.organizationPublicId)}
                  >
                    <span className="min-w-0">
                      <span className="ll-ctx-option-name flex items-center gap-1.5">
                        <Building2 size={14} aria-hidden="true" className="text-teal-700 shrink-0" />
                        <span>{displayName}</span>
                      </span>
                      <span className={`status-pill mt-1.5 ${statusMeta.cls}`}>{statusMeta.label}</span>
                      {!approved && <span className="mt-1 block text-xs text-muted">{t('Chưa vào được cho đến khi Quản trị viên nền tảng mở lại.')}</span>}
                    </span>
                    {isSelected && <Check size={15} aria-hidden="true" className="text-teal-700 shrink-0 mt-0.5" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
