import { t } from '../i18n/locale.js';

/**
 * Bespoke LearnLoop geometric brand mark representing:
 * - Interlocking continuous learning loop (Market -> Skills -> Growth)
 * - Warm amber milestone node symbolizing verified evidence
 */
export default function BrandLogo({
  variant = 'default',
  compact = false,
  showTagline = false,
  className = '',
}) {
  const inverse = variant === 'inverse';
  const tileFill = inverse ? 'rgba(255, 255, 255, 0.14)' : '#0f5257';
  const tileStroke = inverse ? 'rgba(255, 255, 255, 0.24)' : 'transparent';
  const loopMain = inverse ? '#faf9f6' : '#f4faf9';
  const loopSub = inverse ? '#5ec5c9' : '#7ad3d6';
  const nodeFill = '#e9b872';

  return (
    <span className={`ll-brand-logo ${inverse ? 'is-inverse' : ''} ${className}`}>
      <svg
        width="30"
        height="30"
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="ll-brand-mark-svg"
        aria-hidden="true"
      >
        <rect x="1" y="1" width="34" height="34" rx="10" fill={tileFill} stroke={tileStroke} strokeWidth="1" />
        <path
          d="M11.5 23.5c0-4.97 3.81-9 8.5-9 1.66 0 3.21.5 4.52 1.38"
          stroke={loopMain}
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <path
          d="M24.5 19.5c0 3.87-3.02 7-6.75 7-2.62 0-4.9-1.54-6.02-3.8"
          stroke={loopSub}
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M11.5 10.5v13"
          stroke={loopMain}
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <circle cx="24.5" cy="14" r="3.1" fill={nodeFill} />
      </svg>
      {!compact && (
        <span className="ll-brand-wordmark-wrap">
          <span className="ll-brand-wordmark">
            Learn<span className="ll-brand-wordmark-accent">Loop</span>
          </span>
          {showTagline && (
            <span className="ll-brand-tagline">
              <span>{t('HỌC TẬP THÔNG MINH')}</span>
              <span>{t('VỮNG BƯỚC HÀNH TRÌNH')}</span>
            </span>
          )}
        </span>
      )}
    </span>
  );
}
