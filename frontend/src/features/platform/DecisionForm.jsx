import { useId, useState } from 'react';
import Button from '../../components/ui/button.jsx';
import Input from '../../components/ui/input.jsx';
import { t } from '../../i18n/locale.js';

/**
 * The buttons that decide one waiting item, with the password they need right beside them.
 * `actions` is a list of { key, label, variant, run(password, note) }; `noteLabel` asks for a note as well.
 */
export default function DecisionForm({ name, actions, noteLabel = '', busy = false }) {
  const hintId = useId();
  const [password, setPassword] = useState('');
  const [note, setNote] = useState('');
  const ready = Boolean(password) && (!noteLabel || Boolean(note.trim()));

  async function run(action) {
    if (busy || !ready) return;
    await action.run(password, note.trim());
    setPassword('');
  }

  return (
    <form className="mt-3 grid gap-3 rounded-lg bg-subtle p-3" onSubmit={(event) => { event.preventDefault(); if (actions.length === 1) void run(actions[0]); }}>
      {noteLabel && <label className="field"><span>{noteLabel}</span><Input required name={`${name}_note`} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} disabled={busy} /></label>}
      <label className="field"><span>{t('Mật khẩu của bạn, dùng cho các nút ngay bên dưới')}</span><Input required name={`${name}_password`} type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} /></label>
      <div className="flex flex-wrap items-center gap-2">
        {actions.map((action) => (
          <Button key={action.key} type={actions.length === 1 ? 'submit' : 'button'} variant={action.variant} disabled={busy || !ready} aria-describedby={ready ? undefined : hintId} onClick={actions.length === 1 ? undefined : () => { void run(action); }}>{action.label}</Button>
        ))}
        {!ready && !busy && <span id={hintId} className="text-sm text-muted">{noteLabel ? t('Nhập ghi chú và mật khẩu để bấm được.') : t('Nhập mật khẩu để bấm được.')}</span>}
      </div>
    </form>
  );
}
