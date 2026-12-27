import { useState } from 'react';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import Button from '../../components/ui/button.jsx';
import Dialog from '../../components/ui/dialog.jsx';
import { t } from '../../i18n/locale.js';

/** One decision in a dialog. It closes only when the action worked; a refusal is shown inside. */
export default function ActionDialog({ title, description, confirmLabel = t('Xác nhận'), danger = false, ready = true, onConfirm, onClose, children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function submit(event) {
    event.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (nextError) {
      setError(nextError);
      setBusy(false);
    }
  }

  return (
    <Dialog open title={title} description={description} onClose={() => { if (!busy) onClose(); }}>
      <form className="grid gap-4" onSubmit={submit} aria-busy={busy}>
        <CanonicalErrorAlert error={error} />
        {children}
        <div className="button-row justify-end">
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>{t('Hủy')}</Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} disabled={busy || !ready}>{busy ? t('Đang lưu…') : confirmLabel}</Button>
        </div>
      </form>
    </Dialog>
  );
}
