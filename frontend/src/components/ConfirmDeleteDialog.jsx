import { useEffect, useRef, useState } from 'react';
import CanonicalErrorAlert from './CanonicalErrorAlert.jsx';
import Button from './ui/button.jsx';
import Dialog from './ui/dialog.jsx';
import { t } from '../i18n/locale.js';

/**
 * Confirms a permanent delete. `target` is null or { key, title, description, run, done };
 * nothing is sent until the person confirms, and only one request runs at a time.
 */
export default function ConfirmDeleteDialog({ target, onClose, onDeleted }) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);
  const inFlight = useRef(false);

  useEffect(() => { setError(null); }, [target?.key]);

  // A request that is already on its way cannot be taken back, so the dialog stays open until it answers.
  const close = () => { if (!inFlight.current) onClose(); };

  async function confirm() {
    if (inFlight.current) return;
    inFlight.current = true;
    setDeleting(true);
    setError(null);
    try {
      await target.run();
      await onDeleted(target);
    } catch (requestError) {
      setError(requestError);
    } finally {
      inFlight.current = false;
      setDeleting(false);
    }
  }

  return (
    <Dialog
      open={Boolean(target)}
      title={target?.title ?? ''}
      description={target?.description ?? ''}
      onClose={close}
      footer={(
        <>
          <Button variant="secondary" disabled={deleting} onClick={close}>{t('Hủy')}</Button>
          <Button variant="danger" disabled={deleting} onClick={confirm}>{deleting ? t('Đang xóa…') : t('Xóa vĩnh viễn')}</Button>
        </>
      )}
    >
      <CanonicalErrorAlert error={error} />
    </Dialog>
  );
}
