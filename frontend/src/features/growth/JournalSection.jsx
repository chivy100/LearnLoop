import { useEffect, useRef, useState } from 'react';
import { Card } from '../../components/ui/card.jsx';
import JournalDeleteDialog from './JournalDeleteDialog.jsx';
import { t } from '../../i18n/locale.js';
import { useUnsavedWarning } from '../../components/use-unsaved-warning.js';
import { CONSENT_PURPOSE_LABELS_VI } from '../../i18n/vi.js';
import { BookOpen, Lock } from 'lucide-react';
import { growthApi } from '../../api/growth.js';
import Button from '../../components/ui/button.jsx';
import RevealPanel from '../../components/ui/reveal-panel.jsx';
import { SkeletonCardList } from '../../components/ui/skeleton.jsx';
import EmptyState from '../../components/ui/empty-state.jsx';
import RecipientPicker, { useRecipients } from '../../components/RecipientPicker.jsx';

// Each entry keeps its own choice, so picking a person for one entry never selects them on another.
function JournalShareForm({ journalId, organizationPublicId, recipients, busy, submit, refreshConsents }) {
  const [granteeUserId, setGranteeUserId] = useState('');
  const [purpose, setPurpose] = useState('');
  return (
    <form
      className="mt-4 grid gap-3 border-t border-hairline pt-4 sm:grid-cols-2"
      onSubmit={(e) => submit(e, async () => {
        await growthApi.grantJournalConsent(journalId, { granteeUserId, orgId: organizationPublicId, purpose });
        await refreshConsents(journalId);
      }, () => { setGranteeUserId(''); setPurpose(''); })}
    >
      <RecipientPicker id={`journal-${journalId}-recipient`} recipients={recipients} valueKey="userId" value={granteeUserId} onChange={setGranteeUserId} />
      <label className="field">
        <span>{t('Mục đích chia sẻ')}</span>
        <select name="personal_growth_purpose" required value={purpose} onChange={(e) => setPurpose(e.target.value)}>
          <option value="">{t('Chọn mục đích')}</option>
          {Object.entries(CONSENT_PURPOSE_LABELS_VI).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select>
      </label>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={busy}>{t('Chia sẻ có đồng ý rõ ràng')}</Button>
      </div>
    </form>
  );
}

export default function JournalSection({
  activeOrganizationPublicId,
  searching,
  busy,
  clearFields,
  consents,
  editingJournalId,
  field,
  form,
  onJournalDeleted,
  refreshConsents,
  setEditingJournalId,
  setForm,
  state,
  submit,
}) {
  const recipients = useRecipients(activeOrganizationPublicId, { enabled: state.journals.length > 0 });
  const [pendingDelete, setPendingDelete] = useState(null);
  const [focusHeading, setFocusHeading] = useState(false);
  const headingRef = useRef(null);
  const edited = state.journals.find((journal) => journal.id === editingJournalId);
  useUnsavedWarning(Boolean(form.body?.trim())
    || Boolean(edited && (form.editBody !== edited.body || form.editTitle !== edited.title)));
  // The button that opened the dialog leaves with its entry, so focus moves to the section heading.
  useEffect(() => {
    if (!focusHeading) return;
    headingRef.current?.focus();
    setFocusHeading(false);
  }, [focusHeading]);
  return (
    <Card className="content-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 ref={headingRef} tabIndex={-1} className="font-editorial">{t('Nhật ký học tập riêng tư')}</h2>
          <p className="muted-copy text-sm mt-1">{t('Các bài viết mặc định là riêng tư. Chỉ chia sẻ khi bạn chủ động cấp đồng ý cho giảng viên hoặc mentor.')}</p>
        </div>
        <span className="status-pill inline-flex items-center gap-1.5">
          <Lock size={12} aria-hidden="true" />
          {t('Mặc định riêng tư')}
        </span>
      </div>
    
      <form
        className="mt-4 grid gap-3 rounded-xl border border-hairline bg-subtle p-4"
        onSubmit={(e) => submit(e, () => growthApi.createJournal({ title: form.title, body: form.body }), () => clearFields('title', 'body'))}
      >
        {field('title', t('Tiêu đề'), 'text', true, { maxLength: 180 })}
        {field('body', t('Nội dung'), 'textarea', true)}
        <div>
          <Button type="submit" disabled={busy}>{t('Lưu nhật ký riêng tư')}</Button>
        </div>
      </form>
    
      {busy && state.journals.length === 0 ? (
        <div className="mt-5"><SkeletonCardList count={2} /></div>
      ) : state.journals.length === 0 ? (
        <EmptyState
          className="mt-5"
          icon={BookOpen}
          title={searching ? t('Không tìm thấy kết quả phù hợp') : t('Chưa có ghi chép nhật ký nào')}
          description={searching ? t('Hãy thử từ khóa khác.') : t('Ghi lại điều bạn vừa học, câu hỏi đang vướng hoặc bước tiến nhỏ mỗi ngày. Không gian này hoàn toàn riêng tư.')}
        />
      ) : (
        <ul className="mt-5 grid gap-4 list-none p-0">
          {state.journals.map((journal) => (
            <li key={journal.id} className="rounded-xl border border-hairline bg-surface p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <strong className="font-editorial text-xl text-ink">{journal.title}</strong>
                {/* Freshly loaded consents win over what the list said. */}
                <span className="status-pill">{(consents[journal.id] ? consents[journal.id].some((consent) => consent.status === 'active') : journal.isShared) ? t('Đang chia sẻ') : t('Riêng tư')}</span>
              </div>
              <p className="mt-2 whitespace-pre-wrap leading-7 text-text-secondary">{journal.body}</p>
              <div className="button-row mt-3">
                <Button variant="secondary" onClick={() => refreshConsents(journal.id)}>{t('Xem quyền chia sẻ')}</Button>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    setEditingJournalId(editingJournalId === journal.id ? null : journal.id);
                    // Edit keys differ from the create form's, so opening an editor never fills (or duplicates into) it.
                    setForm({ ...form, editTitle: journal.title, editBody: journal.body });
                  }}
                >
                  {t('Chỉnh sửa')}
                </Button>
                <Button variant="danger" disabled={busy} onClick={() => setPendingDelete(journal)}>
                  {t('Xóa bài viết')}
                </Button>
              </div>
              {editingJournalId === journal.id && (
                <RevealPanel>
                  <form
                    className="mt-3 grid gap-3 rounded-lg bg-subtle p-3"
                    onSubmit={(e) => submit(e, () => growthApi.patchJournal(journal.id, { title: form.editTitle, body: form.editBody }), () => setEditingJournalId(null))}
                  >
                    {field('editTitle', t('Sửa tiêu đề'), 'text', true, { maxLength: 180 })}
                    {field('editBody', t('Sửa nội dung'), 'textarea', true)}
                    <div><Button type="submit" disabled={busy}>{t('Lưu thay đổi')}</Button></div>
                  </form>
                </RevealPanel>
              )}
              {consents[journal.id] && (
                <ul className="mt-3 grid gap-2 list-none p-0">
                  {consents[journal.id].length === 0 ? (
                    <li className="text-sm text-muted">{t('Chưa chia sẻ cho ai.')}</li>
                  ) : consents[journal.id].map((consent) => (
                    <li key={consent.consentId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-subtle p-2.5 text-sm">
                      <span>{consent.grantee.displayName}<span className="ll-gap" />{CONSENT_PURPOSE_LABELS_VI[consent.purpose] || consent.purpose}<span className="ll-gap" />{consent.status === 'active' ? t('Đang hiệu lực') : t('Đã thu hồi')}</span>
                      {consent.status === 'active' && (
                        <Button variant="secondary" disabled={busy} onClick={() => submit({ preventDefault() {} }, async () => { await growthApi.revokeJournalConsent(consent.consentId); await refreshConsents(journal.id); })}>
                          {t('Thu hồi')}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {!activeOrganizationPublicId ? (
                <p className="mt-4 border-t border-hairline pt-4 text-sm text-muted">{t('Muốn chia sẻ nhật ký, hãy chuyển sang không gian tổ chức của bạn ở đầu trang.')}</p>
              ) : (
                <JournalShareForm journalId={journal.id} organizationPublicId={activeOrganizationPublicId} recipients={recipients} busy={busy} submit={submit} refreshConsents={refreshConsents} />
              )}
            </li>
          ))}
        </ul>
      )}
      <JournalDeleteDialog
        journal={pendingDelete}
        onClose={() => setPendingDelete(null)}
        onDeleted={async (journalId) => {
          await onJournalDeleted(journalId);
          setPendingDelete(null);
          setFocusHeading(true);
        }}
      />
    </Card>
  );
}
