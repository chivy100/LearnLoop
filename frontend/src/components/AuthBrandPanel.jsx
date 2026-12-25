import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import BrandLogo from './BrandLogo.jsx';
import Dialog from './ui/dialog.jsx';
import Button from './ui/button.jsx';
import DisplayPrefs from './ui/display-prefs.jsx';
import { t } from '../i18n/locale.js';

const PRIVACY_PILLARS = Object.freeze([
  {
    title: t('Tách bạch quyền riêng tư'),
    desc: t('Nhật ký học tập và mục tiêu cá nhân luôn thuộc quyền kiểm soát của bạn.'),
  },
  {
    title: t('Minh bạch nguồn dữ liệu'),
    desc: t('Nguồn tin, dữ liệu minh họa và phân tích tự động đều được gắn nhãn rõ ràng.'),
  },
  {
    title: t('Đa không gian làm việc'),
    desc: t('Chuyển đổi linh hoạt giữa không gian cá nhân và tổ chức học tập.'),
  },
]);

const LOOP_STEPS = Object.freeze([
  { num: '01', title: t('Thị trường'), desc: t('Vai trò & kỹ năng chuẩn'), tone: 'teal' },
  { num: '02', title: t('Minh chứng'), desc: t('Dự án & năng lực xác thực'), tone: 'amber' },
  { num: '03', title: t('Lộ trình'), desc: t('Tiến bộ & phản hồi an toàn'), tone: 'teal' },
]);

function allowsInteractiveTilt() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return (
    window.matchMedia('(hover: hover) and (pointer: fine)').matches
    && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Brand-first panel for authentication screens.
 * Uses the approved two-line slogan, responsive short-viewport privacy disclosure,
 * crisp HTML Learning Loop step cards (immune to SVG <g> compositor bugs),
 * and subtle desktop-only 3D perspective depth.
 */
export default function AuthBrandPanel() {
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });

  function handlePointerMove(event) {
    if (!allowsInteractiveTilt()) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = (event.clientX - rect.left) / rect.width - 0.5;
    const py = (event.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      rx: Number((-py * 5).toFixed(2)),
      ry: Number((px * 6).toFixed(2)),
    });
  }

  function handlePointerLeave() {
    if (tilt.rx !== 0 || tilt.ry !== 0) setTilt({ rx: 0, ry: 0 });
  }

  return (
    <aside className="auth-brand-panel" aria-label={t('Giới thiệu LearnLoop')}>
      <div className="auth-brand-topbar">
        <Link className="auth-brand-mark" to="/market/jobs" aria-label={t('Khám phá LearnLoop')}>
          <BrandLogo variant="inverse" />
        </Link>
        <div className="auth-brand-actions">
          <Link className="auth-brand-explore" to="/market/jobs" aria-label={t('Khám phá Thị trường IT')}>
            <span className="auth-explore-long">{t('Khám phá Thị trường IT')}</span>
            <span className="auth-explore-short">{t('Thị trường IT')}</span>
          </Link>
          <DisplayPrefs />
        </div>
      </div>

      <div className="auth-brand-body">
        <p className="auth-brand-eyebrow">{t('Không gian học tập nghề nghiệp IT')}</p>
        <h2 className="auth-brand-title font-editorial">
          {t('HỌC TẬP THÔNG MINH')}
          <br />
          {t('VỮNG BƯỚC HÀNH TRÌNH')}
        </h2>
        <p className="auth-brand-subtitle">
          {t('Theo dõi thị trường việc làm IT, hồ sơ kỹ năng có minh chứng, lộ trình học tập và cộng đồng trao đổi trong một không gian tinh gọn.')}
        </p>

        <figure
          className="auth-motif"
          aria-hidden="true"
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
        >
          <div
            className="auth-motif-plane"
            style={
              tilt.rx !== 0 || tilt.ry !== 0
                ? { transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)` }
                : undefined
            }
          >
            <div className="auth-loop-track" aria-hidden="true" />
            <div className="auth-loop-steps">
              {LOOP_STEPS.map((step, idx) => (
                <div key={step.num} className="auth-loop-step-wrap">
                  <div className={`auth-loop-card is-step-${idx + 1}`}>
                    <div className="auth-loop-card-head">
                      <span className={`auth-loop-dot ${step.tone === 'amber' ? 'is-amber' : ''}`} />
                      <span className="auth-loop-label">{step.num} · {step.title}</span>
                    </div>
                    <p className="auth-loop-caption">{step.desc}</p>
                  </div>
                  {idx < LOOP_STEPS.length - 1 && (
                    <ArrowRight size={14} className="auth-loop-arrow" aria-hidden="true" />
                  )}
                </div>
              ))}
            </div>
          </div>
        </figure>

        <ul className="auth-pillars">
          {PRIVACY_PILLARS.map((item) => (
            <li key={item.title}>
              <strong>{item.title}</strong>
              <span>{item.desc}</span>
            </li>
          ))}
        </ul>

        <div className="auth-privacy-compact">
          <button
            type="button"
            className="auth-privacy-trigger"
            onClick={() => setPrivacyOpen(true)}
          >
            <ShieldCheck size={15} aria-hidden="true" />
            <span>{t('Cam kết quyền riêng tư & nguồn dữ liệu')}</span>
          </button>
        </div>
      </div>

      <Dialog
        open={privacyOpen}
        title={t('Cam kết quyền riêng tư & nguồn dữ liệu')}
        description={t('LearnLoop tách bạch dữ liệu cá nhân, không gian tổ chức và gắn nhãn nguồn dữ liệu rõ ràng.')}
        onClose={() => setPrivacyOpen(false)}
        footer={
          <Button type="button" variant="primary" onClick={() => setPrivacyOpen(false)}>
            {t('Đã hiểu')}
          </Button>
        }
      >
        <ul className="grid gap-3 list-none p-0 m-0">
          {PRIVACY_PILLARS.map((item) => (
            <li key={item.title} className="rounded-xl border border-hairline bg-subtle p-3.5">
              <strong className="block text-sm font-semibold text-teal-900">{item.title}</strong>
              <span className="block text-sm text-text-secondary mt-1 leading-relaxed">{item.desc}</span>
            </li>
          ))}
        </ul>
      </Dialog>
    </aside>
  );
}
