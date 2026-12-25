import { AlertTriangle, Ban, Cpu, Info } from 'lucide-react';
import { describeAiMode } from './ai-mode-model.js';
import { cn } from './utils.js';

const TONE_META = {
  success: { icon: Cpu, className: 'ai-mode-badge-local' },
  warning: { icon: AlertTriangle, className: 'ai-mode-badge-fallback' },
  info: { icon: Info, className: 'ai-mode-badge-mock' },
  neutral: { icon: Ban, className: 'ai-mode-badge-neutral' },
};

/**
 * Honest AI mode indicator driven strictly by Backend `meta.ai`.
 * Never exposes localhost URLs, filesystem paths, or internal stack details.
 */
export default function AiModeBadge({ aiMeta = null, showDetail = false, className = '' }) {
  const desc = describeAiMode(aiMeta);
  const { icon: Icon, className: toneClass } = TONE_META[desc.tone] || TONE_META.neutral;
  return (
    <div className={cn('ai-mode-indicator', className)}>
      <span className={cn('ai-mode-badge', toneClass)} data-ai-mode={desc.mode}>
        <Icon size={14} aria-hidden="true" />
        <span>{desc.label}</span>
      </span>
      {showDetail && desc.detail && <p className="fine-print mt-1">{desc.detail}</p>}
    </div>
  );
}
