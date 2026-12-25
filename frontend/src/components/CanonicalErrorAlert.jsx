import { localizeCanonicalError } from '../i18n/vi.js';
import { t } from '../i18n/locale.js';
import Alert from './ui/alert.jsx';
import Button from './ui/button.jsx';
import ConnectionErrorState from './ui/connection-error-state.jsx';
import { isBackendConnectionError } from './ui/display-hygiene.js';

/**
 * Pass `onRetry` only for a failed load. It adds a retry action, and the `data-load-error`
 * marker hides empty states so a failure is never presented as "no data".
 */
export default function CanonicalErrorAlert({ error, message, id, onRetry = null, busy = false, compact = true }) {
  const loadError = onRetry ? { 'data-load-error': true } : {};
  if (!message && isBackendConnectionError(error)) {
    return (
      <div id={id} className="my-2" {...loadError}>
        <ConnectionErrorState onRetry={onRetry} busy={busy} compact={compact} />
      </div>
    );
  }
  const text = localizeCanonicalError(error, message);
  if (!text) return null;
  return (
    <Alert variant="error" className="alert alert-error" id={id} role="alert" {...loadError}>
      {text}
      {onRetry && (
        <Button variant="secondary" type="button" className="mt-2 block" onClick={onRetry} disabled={busy}>
          {t('Thử lại')}
        </Button>
      )}
    </Alert>
  );
}
