import { Card } from '../../components/ui/card.jsx';
import { StatusDistributionBar } from '../../components/ui/data-viz.jsx';
import { formatDay, t } from '../../i18n/locale.js';
import { growthApi } from '../../api/growth.js';
import Button from '../../components/ui/button.jsx';
import { SkeletonCardList } from '../../components/ui/skeleton.jsx';
import EmptyState from '../../components/ui/empty-state.jsx';
import { ExternalLink, ShieldCheck, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EVIDENCE_TYPE_LABELS, REVIEW_STATUS_LABELS, SKILL_LEVEL_LABELS, VERIFICATION_LABELS, VISIBILITY_LABELS } from './growth-shared.js';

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
  return (
    <div className="grid gap-5">
      {state.skills.length > 0 && (
        <Card className="content-card">
          <StatusDistributionBar
            title={t('Phân bố mức độ xác minh kỹ năng')}
            segments={skillDistribution}
            total={state.skills.length}
          />
        </Card>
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
          <ul className="mt-5 grid gap-3 list-none p-0">
            {state.skills.map((skill) => {
              const isExpanded = expandedSkillId === skill.id;
              const skillEvidences = evidencesBySkill[skill.id] || [];
              const statusClass = skill.verificationStatus === 'verified'
                ? 'status-verified_active'
                : skill.verificationStatus === 'assessed'
                  ? 'status-validated'
                  : '';
              return (
                <li key={skill.id} className="rounded-xl border border-hairline bg-surface p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <strong className="text-base text-ink">{skill.skillName}</strong>
                      <label className="field mt-2">
                        <span className="text-xs text-muted">{t('Mức tự đánh giá:')}</span>
                        <select
                          name="skillProficiency"
                          value={skill.proficiencyLevel}
                          disabled={busy}
                          onChange={(event) => {
                            const proficiencyLevel = event.target.value;
                            submit({ preventDefault() {} }, () => growthApi.updateSkill(skill.id, { proficiencyLevel }));
                          }}
                        >
                          {Object.entries(SKILL_LEVEL_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                      </label>
                    </div>
                    <span className={`status-pill ${statusClass}`}>
                      {VERIFICATION_LABELS[skill.verificationStatus] || skill.verificationStatus}
                    </span>
                  </div>
                  <div className="button-row mt-3">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy}
                      onClick={async () => {
                        if (isExpanded) { setExpandedSkillId(''); return; }
                        setExpandedSkillId(skill.id);
                        try { await loadEvidencesForSkill(skill.id); }
                        catch (requestError) { setError(requestError); }
                      }}
                    >
                      {isExpanded ? t('Ẩn minh chứng') : t('Xem minh chứng')}
                    </Button>
                    <Link className="ll-inline-action-link" to={`/growth/skill-checks?skillId=${skill.id}`}>
                      <Sparkles size={14} aria-hidden="true" />
                      <span>{t('Tự đánh giá kỹ năng')}</span>
                    </Link>
                    <Button type="button" variant="danger" disabled={busy} onClick={() => askDelete({ key: `skill-${skill.id}`, title: t('Xóa kỹ năng này?'), description: t('Kỹ năng sẽ bị gỡ khỏi hồ sơ của bạn vĩnh viễn.'), run: () => growthApi.deleteSkill(skill.id) })}>
                      {t('Xóa kỹ năng')}
                    </Button>
                  </div>
                  {isExpanded && (
                    <div className="mt-4 border-t border-hairline pt-4">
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
                                  </div>
                                </div>
                                <small className="muted-copy block break-all mt-1">{item.evidenceUrl}</small>
                                {(item.completedOn || item.createdAt) && (
                                  <small className="muted-copy block mt-1 tabular-nums">
                                    {item.completedOn ? t('Ngày hoàn thành: {value}', { value: formatDay(item.completedOn) }) : ''}
                                    {item.completedOn && item.createdAt ? ' · ' : ''}
                                    {item.createdAt ? t('Ngày thêm: {value}', { value: formatDay(item.createdAt) }) : ''}
                                  </small>
                                )}
                                {showReviewNote && (
                                  <p role="note" className="mt-2 rounded-lg bg-subtle p-2.5 text-sm">
                                    <strong>{t('Phản hồi người duyệt:')}</strong> {item.latestReview.comment}
                                  </p>
                                )}
                                {!activeOrganizationPublicId && ['unreviewed', 'needs_revision', 'pending_review'].includes(item.reviewStatus) && (
                                  <p className="fine-print mt-3">{t('Muốn gửi minh chứng cho tổ chức duyệt, hãy chuyển sang không gian tổ chức ở đầu trang.')}</p>
                                )}
                                <div className="button-row mt-3">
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
                                </div>
                                {editingEvidenceId === item.id && (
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
                                    <label className="field"><span>{t('Tiêu đề minh chứng')}</span><input name="personal_growth_f11" type="text" required value={evidenceEditForm.title ?? ''} onChange={(e) => setEvidenceEditForm({ ...evidenceEditForm, title: e.target.value })} /></label>
                                    <label className="field"><span>{t('URL minh chứng bên ngoài')}</span><input name="personal_growth_f12" type="url" required value={evidenceEditForm.evidenceUrl ?? ''} onChange={(e) => setEvidenceEditForm({ ...evidenceEditForm, evidenceUrl: e.target.value })} /></label>
                                    <label className="field"><span>{t('Loại minh chứng')}</span><select name="personal_growth_f13" value={evidenceEditForm.evidenceType ?? 'github'} onChange={(e) => setEvidenceEditForm({ ...evidenceEditForm, evidenceType: e.target.value })}>{['github', 'portfolio', 'public_demo', 'external_document'].map((value) => <option key={value} value={value}>{EVIDENCE_TYPE_LABELS[value]}</option>)}</select></label>
                                    <label className="field"><span>{t('Mô tả')}</span><input name="personal_growth_f14" type="text" value={evidenceEditForm.description ?? ''} onChange={(e) => setEvidenceEditForm({ ...evidenceEditForm, description: e.target.value })} /></label>
                                    <label className="field"><span>{t('Ngày hoàn thành')}</span><input name="personal_growth_f15" type="date" value={evidenceEditForm.completedOn ?? ''} onChange={(e) => setEvidenceEditForm({ ...evidenceEditForm, completedOn: e.target.value })} /></label>
                                    <div className="flex items-end"><Button type="submit" disabled={busy}>{t('Lưu thay đổi minh chứng')}</Button></div>
                                  </form>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      <form
                        className="mt-4 grid gap-3 border-t border-hairline pt-4 md:grid-cols-2"
                        onSubmit={(e) => submit(e, () => growthApi.createSkillEvidence(skill.id, {
                          title: form.evidenceTitle,
                          evidenceType: form.evidenceType || 'github',
                          evidenceUrl: form.evidenceUrl,
                          description: form.evidenceDescription || null,
                          completedOn: form.evidenceCompletedOn || null,
                        }), () => clearFields('evidenceTitle', 'evidenceType', 'evidenceUrl', 'evidenceDescription', 'evidenceCompletedOn'), () => loadEvidencesForSkill(skill.id))}
                      >
                        {field('evidenceTitle', t('Tiêu đề minh chứng'), 'text', true)}
                        {field('evidenceUrl', t('URL minh chứng bên ngoài'), 'url', true)}
                        <label className="field">
                          <span>{t('Loại minh chứng')}</span>
                          <select name="personal_growth_f16" value={form.evidenceType ?? 'github'} onChange={(e) => setForm({ ...form, evidenceType: e.target.value })}>
                            {['github', 'portfolio', 'public_demo', 'external_document'].map((value) => (
                              <option key={value} value={value}>{EVIDENCE_TYPE_LABELS[value]}</option>
                            ))}
                          </select>
                        </label>
                        {field('evidenceDescription', t('Mô tả'))}
                        {field('evidenceCompletedOn', t('Ngày hoàn thành'), 'date')}
                        <div className="flex items-end">
                          <Button type="submit" disabled={busy}>{t('Thêm minh chứng riêng tư')}</Button>
                        </div>
                      </form>
                    </div>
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
