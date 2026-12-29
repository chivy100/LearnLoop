import { Link } from 'react-router-dom';
import { localizeCanonicalError } from '../i18n/vi.js';
import { t } from '../i18n/locale.js';
import Alert from './ui/alert.jsx';
import Button, { buttonStyles } from './ui/button.jsx';
import ConnectionErrorState from './ui/connection-error-state.jsx';
import { isBackendConnectionError, isFinalRefusal, isInputRefusal } from './ui/display-hygiene.js';

/**
 * Pass `onRetry` only for a failed load. It adds a retry action (a way back when asking again would only be
 * refused again, nothing when the entry itself must change), and the `data-load-error` marker hides empty
 * states so a failure is never presented as "no data".
 */
export default function CanonicalErrorAlert({ error, message, id, onRetry = null, busy = false, compact = true }) {
  // A failed change is not a failed load: reloading would not send it again, so no retry is offered for it.
  const failedChange = !['get', undefined].includes(error?.config?.method?.toLowerCase());
  const retry = failedChange ? null : onRetry;
  const loadError = retry ? { 'data-load-error': true } : {};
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
      {retry && !isInputRefusal(error) && (isFinalRefusal(error) ? (
        <Link className={buttonStyles({ variant: 'secondary', className: 'mt-2 flex w-fit' })} to="/">{t('Về trang chủ')}</Link>
      ) : (
        <Button variant="secondary" type="button" className="mt-2 block" onClick={retry} disabled={busy}>
          {t('Thử lại')}
        </Button>
      ))}
    </Alert>
  );
}
