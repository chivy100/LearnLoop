import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronRight, Database, Layers, Lock, ShieldCheck } from 'lucide-react';
import BrandLogo from './BrandLogo.jsx';
import DisplayPrefs from './ui/display-prefs.jsx';
import { t } from '../i18n/locale.js';

const PRIVACY_PILLARS = Object.freeze([
  {
    icon: Lock,
    title: t('Tách bạch quyền riêng tư'),
    desc: t('Nhật ký học tập và mục tiêu cá nhân luôn thuộc quyền kiểm soát của bạn.'),
  },
  {
    icon: Database,
    title: t('Minh bạch nguồn dữ liệu'),
    desc: t('Nguồn tin, dữ liệu minh họa và phân tích tự động đều được gắn nhãn rõ ràng.'),
  },
  {
    icon: Layers,
    title: t('Đa không gian làm việc'),
    desc: t('Chuyển đổi linh hoạt giữa không gian cá nhân và tổ chức học tập.'),
  },
]);

const LOOP_STEPS = Object.freeze([
  { name: t('Mục tiêu'), note: t('Chọn nghề bạn muốn theo đuổi.') },
  { name: t('Khoảng trống'), note: t('So kỹ năng đang có với yêu cầu của mục tiêu.') },
  { name: t('Lộ trình'), note: t('Chia phần còn thiếu thành từng mốc học.') },
  { name: t('Minh chứng'), note: t('Gắn sản phẩm thật vào kỹ năng.') },
  { name: t('Check-in'), note: t('Ghi lại tuần học để chỉnh bước tiếp theo.') },
]);

/** The first lap draws the circle; each step appears as the dot reaches it. */
const FIRST_LAP_MS = 3000;

/**
 * Brand-first panel for authentication screens.
 * The two-line slogan, the learning loop as a circle and the privacy commitments behind one button.
 */
export default function AuthBrandPanel() {
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [step, setStep] = useState(null);
  const privacyRef = useRef(null);
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);
  const leaveTimer = useRef(null);
  useEffect(() => () => clearTimeout(leaveTimer.current), []);
  const planeRef = useRef(null);
  /** A step lights the moment the dot slips under it. Measured, so it holds at every screen size. */
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    let frame = 0;
    const follow = () => {
      const dot = planeRef.current?.querySelector('.auth-ring-dot')?.getBoundingClientRect();
      if (dot?.width) {
        const x = dot.left + dot.width / 2;
        const y = dot.top + dot.height / 2;
        for (const node of planeRef.current.querySelectorAll('.auth-ring-node')) {
          const box = node.getBoundingClientRect();
          node.classList.toggle('is-lit', x >= box.left && x <= box.right && y >= box.top && y <= box.bottom);
        }
      }
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, []);

  /** Lets the wordmark catch the light before the page changes. A new-tab click is left alone. */
  function leaveWithShine(event) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    event.preventDefault();
    setLeaving(true);
    leaveTimer.current = setTimeout(() => navigate('/market/jobs'), 450);
  }

  /** The page moves down with the list while it unfolds, so nothing jumps afterwards. */
  useEffect(() => {
    if (!privacyOpen) return undefined;
    let frame = 0;
    const started = performance.now();
    const follow = (now) => {
      privacyRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      if (now - started < 850) frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [privacyOpen]);

  useEffect(() => {
    if (!privacyOpen) return undefined;
    const close = (event) => {
      if (event.type === 'keydown' ? event.key === 'Escape' : !privacyRef.current?.contains(event.target)) setPrivacyOpen(false);
    };
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', close);
    return () => { document.removeEventListener('keydown', close); document.removeEventListener('pointerdown', close); };
  }, [privacyOpen]);

  return (
    <aside className="auth-brand-panel" aria-label={t('Giới thiệu LearnLoop')}>
      <div className="auth-brand-topbar">
        <Link className={`auth-brand-mark${leaving ? ' is-leaving' : ''}`} to="/market/jobs" aria-label={t('Khám phá LearnLoop')} onClick={leaveWithShine}>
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
          <span className="auth-slogan-first">{t('HỌC TẬP THÔNG MINH')}</span>
          <span className="auth-slogan-second">{t('VỮNG BƯỚC HÀNH TRÌNH')}</span>
        </h2>

        <figure className="auth-motif" aria-label={t('Vòng học LearnLoop')}>
          <div className="auth-motif-plane" ref={planeRef}>
            <svg className="auth-ring" viewBox="0 0 100 100" aria-hidden="true">
              <circle className="auth-ring-track" cx="50" cy="50" r="40" />
              <circle className="auth-ring-draw" cx="50" cy="50" r="40" pathLength="100" />
            </svg>
            <div className="auth-ring-spin" aria-hidden="true"><span className="auth-ring-orbit"><i className="auth-ring-dot" /></span></div>
            <p className="auth-ring-note" role="status">{step === null ? '' : LOOP_STEPS[step].note}</p>
            {LOOP_STEPS.map((item, index) => (
              <button
                key={item.name}
                type="button"
                className={`auth-ring-node is-node-${index + 1}${step === index ? ' is-picked' : ''}`}
                style={{ animationDelay: `${(index * FIRST_LAP_MS) / LOOP_STEPS.length}ms` }}
                aria-pressed={step === index}
                onPointerEnter={() => setStep(index)}
                onPointerLeave={() => setStep(null)}
                onBlur={() => setStep(null)}
                onFocus={() => setStep(index)}
                onClick={() => setStep(index)}
              >
                {item.name}
              </button>
            ))}
          </div>
        </figure>

        <div className="auth-privacy-compact" ref={privacyRef}>
          <button
            type="button"
            className="auth-privacy-trigger"
            aria-expanded={privacyOpen}
            aria-controls="auth-privacy-card"
            onClick={() => setPrivacyOpen((value) => !value)}
          >
            <ShieldCheck size={15} aria-hidden="true" />
            <span>{t('Cam kết quyền riêng tư & nguồn dữ liệu')}</span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
          {/* Always in the page, so it can fold away as gently as it unfolds. */}
          <div
            className={`auth-privacy-wrap${privacyOpen ? ' is-open' : ''}`}
          >
            <div>
            <ul className="auth-privacy-card" id="auth-privacy-card">
              {PRIVACY_PILLARS.map(({ icon: Icon, title, desc }, index) => (
                <li key={title} style={{ animationDelay: `${80 + index * 110}ms` }}>
                  <span className="auth-privacy-icon"><Icon size={16} aria-hidden="true" /></span>
                  <span><strong>{title}</strong><span>{desc}</span></span>
                </li>
              ))}
            </ul>
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}
