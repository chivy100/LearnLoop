import { Card } from '../../components/ui/card.jsx';
import { StatusDistributionBar } from '../../components/ui/data-viz.jsx';
import { formatDay, t } from '../../i18n/locale.js';
import { growthApi } from '../../api/growth.js';
import Button from '../../components/ui/button.jsx';
import Drawer from '../../components/ui/drawer.jsx';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import RevealPanel from '../../components/ui/reveal-panel.jsx';
import { SkeletonCardList } from '../../components/ui/skeleton.jsx';
import EmptyState from '../../components/ui/empty-state.jsx';
import { ExternalLink, ShieldCheck, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatWorkspaceName } from '../../components/ui/display-hygiene.js';
import { githubLinkMismatch, localToday, EVIDENCE_TYPE_LABELS, REVIEW_STATUS_LABELS, SKILL_LEVEL_LABELS, VERIFICATION_LABELS, VISIBILITY_LABELS } from './growth-shared.js';

export default function SkillsSection({
  searching,
  askDelete,
  activeOrganizationPublicId,
  busy,
  canonicalSkills,
  clearFields,
  taxonomyError,
  editingEvidenceId,
  evidenceEditForm,
  error,
  evidencesBySkill,
  expandedSkillId,
  field,
  form,
  loadEvidencesForSkill,
  loadMoreSkills,
  setEditingEvidenceId,
  setError,
  setEvidenceEditForm,
  setExpandedSkillId,
  setForm,
  skillDistribution,
  skillsPagination,
  state,
  submit,
}) {
  const activeCount = state.skills.filter((skill) => !skill.archivedAt).length;
  const ordered = [...state.skills].sort((a, b) => Number(Boolean(a.archivedAt)) - Number(Boolean(b.archivedAt)));
  const githubWarning = <small className="text-warning">{t('Liên kết này không trỏ tới GitHub. Bạn vẫn lưu được, hoặc đổi loại minh chứng.')}</small>;

  return (
    <div className="grid gap-5">
      {activeCount > 0 && (
        <div className="ll-open"><Card className="content-card">
          <StatusDistributionBar
            title={t('Phân bố mức độ xác minh kỹ năng')}
            segments={skillDistribution}
            total={activeCount}
          />
        </Card></div>
      )}
      <Card className="content-card">
        <h2>{t('Kỹ năng & minh chứng')}</h2>
        <form
          className="mt-4 grid gap-3 rounded-xl border border-hairline bg-subtle p-4 sm:grid-cols-3"
          onSubmit={(e) => submit(e, () => growthApi.createSkill({
            canonicalSkillId: form.canonicalSkillId,
            proficiencyLevel: form.proficiencyLevel || 'beginner',
          }), () => clearFields('canonicalSkillId', 'proficiencyLevel'))}
        >
          <label className="field">
            <span>{t('Kỹ năng chuẩn')}</span>
            <select name="personal_growth_canonicalSkillId" required value={form.canonicalSkillId ?? ''} onChange={(e) => setForm({ ...form, canonicalSkillId: e.target.value })}>
              <option value="">{taxonomyError ? t('Không tải được danh mục kỹ năng') : t('Chọn kỹ năng')}</option>
              {canonicalSkills.map((skill) => <option key={skill.id} value={skill.id}>{skill.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>{t('Mức độ tự đánh giá')}</span>
            <select name="personal_growth_f10" value={form.proficiencyLevel ?? 'beginner'} onChange={(e) => setForm({ ...form, proficiencyLevel: e.target.value })}>
              {['beginner', 'intermediate', 'advanced'].map((value) => (
                <option key={value} value={value}>{SKILL_LEVEL_LABELS[value]}</option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            <Button type="submit" wide disabled={busy}>{t('Thêm kỹ năng')}</Button>
          </div>
        </form>
    
        {busy && state.skills.length === 0 ? (
          <div className="mt-5"><SkeletonCardList count={3} /></div>
        ) : state.skills.length === 0 ? (
          <EmptyState
            className="mt-5"
            icon={ShieldCheck}
            title={searching ? t('Không tìm thấy kết quả phù hợp') : t('Chưa có kỹ năng nào được theo dõi')}
            description={searching ? t('Hãy thử từ khóa khác.') : t('Thêm kỹ năng chuẩn bạn đang rèn luyện để đính kèm minh chứng thực tế và thực hiện bài Tự đánh giá kỹ năng.')}
          />
        ) : (
          <ul className="ll-card-grid ll-stagger mt-5">
            {ordered.map((skill) => {
              const archived = Boolean(skill.archivedAt);
              const verifiedAtOtherLevel = skill.verifiedLevel && skill.verifiedLevel !== skill.proficiencyLevel;
              const isExpanded = expandedSkillId === skill.id;
              const skillEvidences = evidencesBySkill[skill.id] || [];
              const statusClass = skill.verificationStatus === 'verified'
                ? 'status-verified_active'
                : skill.verificationStatus === 'assessed'
                  ? 'status-validated'
                  : '';
              return (
                <li key={skill.id} className="ll-skill-card">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <strong className="text-base text-ink">{skill.skillName}</strong>
                      <label className="field mt-2">
                        <span className="text-xs text-muted">{t('Mức tự đánh giá:')}</span>
                        <select
                          name="skillProficiency"
                          value={skill.proficiencyLevel}
                          disabled={busy || archived}
                          onChange={(event) => {
                            const proficiencyLevel = event.target.value;
                            submit({ preventDefault() {} }, () => growthApi.updateSkill(skill.id, { proficiencyLevel }));
                          }}
                        >
                          {Object.entries(SKILL_LEVEL_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                      </label>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {archived && <span className="status-pill">{t('Đã lưu trữ')}</span>}
                      <span className={`status-pill ${statusClass}`}>
                        {VERIFICATION_LABELS[skill.verificationStatus] || skill.verificationStatus}
                      </span>
                    </div>
                  </div>
                  {skill.verifiedLevel && (
                    <p className="mt-2 text-sm text-muted">
                      {t('Đã xác minh mức {level} bởi {organization} ngày {date}.', { level: SKILL_LEVEL_LABELS[skill.verifiedLevel], organization: formatWorkspaceName(skill.verifiedOrganizationName) || '—', date: formatDay(skill.lastVerifiedAt) })}
                      {verifiedAtOtherLevel ? ` ${t('Mức {level} đang chọn là do bạn tự khai.', { level: SKILL_LEVEL_LABELS[skill.proficiencyLevel] })}` : ''}
                    </p>
                  )}
                  {skill.verificationStatus === 'assessed' && <p className="mt-2 text-sm text-muted">{t('Bài tự đánh giá không xác nhận mức trình độ.')}</p>}
                  <div className="mt-3">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy}
                      onClick={async () => {
                        setError(null);
                        setExpandedSkillId(skill.id);
                        try { await loadEvidencesForSkill(skill.id); }
                        catch (requestError) { setError(requestError); }
                      }}
                    >
                      {t('Xem minh chứng')}
                    </Button>
                  </div>
                  {isExpanded && (
                    <Drawer title={skill.skillName} description={VERIFICATION_LABELS[skill.verificationStatus] || null} onClose={() => setExpandedSkillId('')}>
                  <CanonicalErrorAlert error={error} />
                  <div className="button-row">
                    {!archived && (
                      <Link className="ll-inline-action-link" to={`/growth/skill-checks?skillId=${skill.id}`}>
                        <Sparkles size={14} aria-hidden="true" />
                        <span>{t('Tự đánh giá kỹ năng')}</span>
                      </Link>
                    )}
                    <Button type="button" variant="secondary" disabled={busy} onClick={() => submit({ preventDefault() {} }, () => growthApi.updateSkill(skill.id, { archived: !archived }))}>
                      {archived ? t('Khôi phục kỹ năng') : t('Lưu trữ kỹ năng')}
                    </Button>
                    <Button type="button" variant="danger" disabled={busy} onClick={() => askDelete({ key: `skill-${skill.id}`, title: t('Xóa kỹ năng này?'), description: t('Kỹ năng sẽ bị gỡ khỏi hồ sơ của bạn vĩnh viễn.'), run: () => growthApi.deleteSkill(skill.id) })}>
                      {t('Xóa kỹ năng')}
                    </Button>
                  </div>
                  {!archived && <p className="fine-print mt-2">{t('Lưu trữ sẽ ẩn kỹ năng khỏi phân tích và ngừng chia sẻ minh chứng của nó; lịch sử duyệt được giữ.')}</p>}
                    <div className="border-t border-hairline pt-4">
                      {skillEvidences.length === 0 && !busy ? (
                        <EmptyState
                          compact
                          title={t('Chưa có liên kết minh chứng nào')}
                          description={t('Đính kèm đường dẫn GitHub, Portfolio hoặc bản demo công khai bên dưới.')}
                        />
                      ) : (
                        <ul className="grid gap-3 list-none p-0">
                          {skillEvidences.map((item) => {
                            const isSharedWithCurrent = activeOrganizationPublicId && (item.sharedOrganizationPublicIds || []).includes(activeOrganizationPublicId);
                            const showReviewNote = item.latestReview && ['needs_revision', 'rejected', 'approved'].includes(item.reviewStatus) && item.latestReview.comment;
                            return (
                              <li key={item.id} className="border-t border-hairline pt-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <a href={item.evidenceUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-teal-800 inline-flex items-center gap-1.5 hover:underline">
                                    <span>{item.title}</span>
                                    <ExternalLink size={13} aria-hidden="true" />
                                  </a>
                                  <div className="flex flex-wrap gap-1.5">
                                    <span className="status-pill">{REVIEW_STATUS_LABELS[item.reviewStatus] || item.reviewStatus}</span>
                                    <span className="status-pill">{VISIBILITY_LABELS[item.visibility] || item.visibility}</span>
                                    {item.archivedAt && <span className="status-pill">{t('Đã lưu trữ')}</span>}
                                  </div>
                                </div>
                                <small className="muted-copy block break-all mt-1">{item.evidenceUrl}</small>
                                {(item.completedOn || item.createdAt) && (
                                  <small className="muted-copy block mt-1 tabular-nums">
                                    {item.completedOn ? t('Ngày hoàn thành: {value}', { value: formatDay(item.completedOn) }) : ''}
                                    {item.completedOn && item.createdAt ? ', ' : ''}
                                    {item.createdAt ? t('Ngày thêm: {value}', { value: formatDay(item.createdAt) }) : ''}
                                  </small>
                                )}
                                {showReviewNote && (
                                  <p role="note" className="mt-2 rounded-lg bg-subtle p-2.5 text-sm">
                                    <strong>{t('Phản hồi người duyệt:')}</strong> {item.latestReview.comment}
                                  </p>
                                )}
                                {!archived && !item.archivedAt && !activeOrganizationPublicId && ['unreviewed', 'needs_revision', 'pending_review'].includes(item.reviewStatus) && (
                                  <p className="fine-print mt-3">{t('Muốn gửi minh chứng cho tổ chức duyệt, hãy chuyển sang không gian tổ chức ở đầu trang.')}</p>
                                )}
                                {!archived && <div className="button-row mt-3">
                                  <Button variant="secondary" disabled={busy} onClick={() => submit({ preventDefault() {} }, () => growthApi.patchSkillEvidence(skill.id, item.id, { archived: !item.archivedAt }), () => setEditingEvidenceId(null), () => loadEvidencesForSkill(skill.id))}>
                                    {item.archivedAt ? t('Khôi phục minh chứng') : t('Lưu trữ minh chứng')}
                                  </Button>
                                  {!item.archivedAt && <>
                                  {activeOrganizationPublicId && item.reviewStatus === 'needs_revision' && isSharedWithCurrent && (
                                    <Button disabled={busy} onClick={() => submit({ preventDefault() {} }, () => growthApi.shareSkillEvidence(skill.id, item.id, activeOrganizationPublicId), null, () => loadEvidencesForSkill(skill.id))}>
                                      {t('Gửi duyệt lại')}
                                    </Button>
                                  )}
                                  {activeOrganizationPublicId && (isSharedWithCurrent || ['unreviewed', 'needs_revision', 'pending_review'].includes(item.reviewStatus)) && (
                                    <Button
                                      variant="secondary"
                                      disabled={busy}
                                      onClick={() => submit({ preventDefault() {} }, () => (
                                        isSharedWithCurrent
                                          ? growthApi.revokeSkillEvidenceShare(skill.id, item.id, activeOrganizationPublicId)
                                          : growthApi.shareSkillEvidence(skill.id, item.id, activeOrganizationPublicId)
                                      ), null, () => loadEvidencesForSkill(skill.id))}
                                    >
                                      {isSharedWithCurrent ? t('Ngừng chia sẻ với tổ chức') : t('Chia sẻ cho tổ chức')}
                                    </Button>
                                  )}
                                  {['unreviewed', 'needs_revision'].includes(item.reviewStatus) && (
                                    <Button
                                      variant="secondary"
                                      disabled={busy}
                                      onClick={() => {
                                        if (editingEvidenceId === item.id) {
                                          setEditingEvidenceId(null);
                                          setEvidenceEditForm({});
                                        } else {
                                          setEditingEvidenceId(item.id);
                                          setEvidenceEditForm({
                                            title: item.title ?? '',
                                            evidenceUrl: item.evidenceUrl ?? '',
                                            evidenceType: item.evidenceType ?? 'github',
                                            description: item.description ?? '',
                                            completedOn: item.completedOn ?? '',
                                          });
                                        }
                                      }}
                                    >
                                      {t('Chỉnh sửa minh chứng')}
                                    </Button>
                                  )}
                                  {item.reviewStatus === 'unreviewed' && (
                                    <Button variant="danger" disabled={busy} onClick={() => askDelete({ key: `evidence-${item.id}`, title: t('Xóa minh chứng này?'), description: t('Minh chứng sẽ bị xóa vĩnh viễn.'), run: () => growthApi.deleteSkillEvidence(skill.id, item.id) })}>
                                      {t('Xóa minh chứng')}
                                    </Button>
                                  )}
                                  </>}
                                </div>}
                                {!archived && !item.archivedAt && editingEvidenceId === item.id && (
                                  <RevealPanel>
                                    <form
                                      className="mt-3 grid gap-3 rounded-lg bg-subtle p-3 md:grid-cols-2"
                                      onSubmit={(e) => submit(e, () => growthApi.patchSkillEvidence(skill.id, item.id, {
                                        title: evidenceEditForm.title,
                                        evidenceUrl: evidenceEditForm.evidenceUrl,
                                        evidenceType: evidenceEditForm.evidenceType || 'github',
                                        description: evidenceEditForm.description || null,
                                        completedOn: evidenceEditForm.completedOn || null,
                                      }), () => { setEditingEvidenceId(null); setEvidenceEditForm({}); }, () => loadEvidencesForSkill(skill.id))}
                                    >
                                      <label className="field"><span>{t('Tiêu đề minh chứng')}</span><input name="personal_growth_f11" type="text" required maxLength={160} value={evidenceEditForm.title ?? ''} onChange={(e) => setEvidenceEditForm({ ...evidenceEditForm, title: e.target.value })} /></label>
                                      <label className="field"><span>{t('URL minh chứng bên ngoài')}</span><input name="personal_growth_f12" type="url" required maxLength={500} value={evidenceEditForm.evidenceUrl ?? ''} onChange={(e) => setEvidenceEditForm({ ...evidenceEditForm, evidenceUrl: e.target.value })} />{githubLinkMismatch(evidenceEditForm.evidenceType, evidenceEditForm.evidenceUrl) && githubWarning}</label>
                                      <label className="field"><span>{t('Loại minh chứng')}</span><select name="personal_growth_f13" required value={evidenceEditForm.evidenceType ?? 'github'} onChange={(e) => setEvidenceEditForm({ ...evidenceEditForm, evidenceType: e.target.value })}>{['github', 'portfolio', 'public_demo', 'external_document'].map((value) => <option key={value} value={value}>{EVIDENCE_TYPE_LABELS[value]}</option>)}</select></label>
                                      <label className="field"><span>{t('Mô tả (tùy chọn)')}</span><input name="personal_growth_f14" type="text" maxLength={1000} value={evidenceEditForm.description ?? ''} onChange={(e) => setEvidenceEditForm({ ...evidenceEditForm, description: e.target.value })} /></label>
                                      <label className="field"><span>{t('Ngày hoàn thành (tùy chọn)')}</span><input name="personal_growth_f15" type="date" max={localToday()} value={evidenceEditForm.completedOn ?? ''} onChange={(e) => setEvidenceEditForm({ ...evidenceEditForm, completedOn: e.target.value })} /></label>
                                      <div className="flex items-end"><Button type="submit" disabled={busy}>{t('Lưu thay đổi minh chứng')}</Button></div>
                                    </form>
                                  </RevealPanel>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      {!archived && <form
                        className="mt-4 grid gap-3 border-t border-hairline pt-4 md:grid-cols-2"
                        onSubmit={(e) => submit(e, () => growthApi.createSkillEvidence(skill.id, {
                          title: form.evidenceTitle,
                          evidenceType: form.evidenceType,
                          evidenceUrl: form.evidenceUrl,
                          description: form.evidenceDescription || null,
                          completedOn: form.evidenceCompletedOn || null,
                        }), () => clearFields('evidenceTitle', 'evidenceType', 'evidenceUrl', 'evidenceDescription', 'evidenceCompletedOn'), () => loadEvidencesForSkill(skill.id))}
                      >
                        {field('evidenceTitle', t('Tiêu đề minh chứng'), 'text', true, { maxLength: 160 })}
                        {field('evidenceUrl', t('URL minh chứng bên ngoài'), 'url', true, { maxLength: 500 })}
                        <label className="field">
                          <span>{t('Loại minh chứng')}</span>
                          <select name="personal_growth_f16" required value={form.evidenceType ?? ''} onChange={(e) => setForm({ ...form, evidenceType: e.target.value })}>
                            <option value="">{t('Chọn loại minh chứng')}</option>
                            {['github', 'portfolio', 'public_demo', 'external_document'].map((value) => (
                              <option key={value} value={value}>{EVIDENCE_TYPE_LABELS[value]}</option>
                            ))}
                          </select>
                        </label>
                        {field('evidenceDescription', t('Mô tả (tùy chọn)'), 'text', false, { maxLength: 1000 })}
                        {field('evidenceCompletedOn', t('Ngày hoàn thành (tùy chọn)'), 'date', false, { max: localToday() })}
                        {githubLinkMismatch(form.evidenceType, form.evidenceUrl) && <p className="md:col-span-2 text-sm">{githubWarning}</p>}
                        <div className="flex items-end">
                          <Button type="submit" disabled={busy}>{t('Thêm minh chứng riêng tư')}</Button>
                        </div>
                      </form>}
                    </div>
                    </Drawer>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {skillsPagination?.hasNext && (
          <div className="mt-4">
            <Button type="button" variant="secondary" disabled={busy} onClick={loadMoreSkills}>
              {t('Tải thêm kỹ năng')}
            </Button>
          </div>
        )}
        <p className="fine-print mt-3">{t('Liên kết minh chứng trỏ ra bên ngoài và không được LearnLoop tự động truy xuất.')}</p>
      </Card>
    </div>
  );
}
