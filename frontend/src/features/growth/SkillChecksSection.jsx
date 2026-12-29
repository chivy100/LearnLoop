import { Card } from '../../components/ui/card.jsx';
import { intlLocale, t } from '../../i18n/locale.js';
import { localizeContent } from '../../i18n/server-content.js';
import { localizeQuiz } from '../../i18n/content.vi.js';
import EmptyState from '../../components/ui/empty-state.jsx';
import { CheckCircle2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { SkeletonCardList } from '../../components/ui/skeleton.jsx';
import SkillCheckQuiz from './SkillCheckQuiz.jsx';
import { ProgressRing } from '../../components/ui/data-viz.jsx';
import { SKILL_CHECK_DISCLAIMER, VERIFICATION_LABELS, makeAttemptKey } from './growth-shared.js';

export default function SkillChecksSection({
  attemptResult,
  busy,
  checkAnswers,
  checkBusy,
  checkData,
  loadSkillCheck,
  resultRef,
  selectedSkillId,
  setAttemptKey,
  setAttemptResult,
  setCheckAnswers,
  setCheckData,
  setSelectedSkillId,
  state,
  submitSkillCheck,
}) {
  return (
    <Card className="content-card">
      <h2>{t('Tự đánh giá kỹ năng')}</h2>
      <p role="note" className="mt-2 rounded-xl border border-hairline bg-subtle p-3 text-sm text-text-secondary">
        <strong>{t('Lưu ý:')}</strong> {localizeContent(checkData?.disclaimer || SKILL_CHECK_DISCLAIMER)}
      </p>
      {state.skills.length === 0 && !busy && (
        <EmptyState
          className="mt-4"
          icon={CheckCircle2}
          title={t('Chưa có kỹ năng để tự đánh giá')}
          description={t('Thêm ít nhất một kỹ năng tại mục Kỹ năng & minh chứng trước khi bắt đầu bài tự đánh giá.')}
          action={<Link className="ll-inline-action-link" to="/growth/skills">{t('Mở Kỹ năng & minh chứng')}</Link>}
        />
      )}
      {state.skills.length > 0 && (
        <label className="field mt-4">
          <span>{t('Chọn kỹ năng')}</span>
          <select
            name="personal_growth_f19"
            value={selectedSkillId}
            onChange={(e) => {
              const next = e.target.value;
              setSelectedSkillId(next);
              setCheckAnswers({});
              setAttemptResult(null);
              setAttemptKey(makeAttemptKey());
              setCheckData(null);
              loadSkillCheck(next);
            }}
          >
            {state.skills.map((skill) => (
              <option key={skill.id} value={skill.id}>
                {skill.skillName} ({VERIFICATION_LABELS[skill.verificationStatus] || skill.verificationStatus})
              </option>
            ))}
          </select>
        </label>
      )}
      {checkBusy && !checkData && <div className="mt-4"><SkeletonCardList count={2} /></div>}
      {checkData?.userSkill && !checkData.check && !checkBusy && (
        <EmptyState
          compact
          className="mt-4"
          title={t('Chưa có bài Tự đánh giá kỹ năng cho {skillName}', { skillName: checkData.userSkill.skillName })}
          description={t('Bạn vẫn có thể đính kèm minh chứng thực tế cho kỹ năng này.')}
        />
      )}
      {checkData?.check && (
        <SkillCheckQuiz
          key={`${checkData.check.code}-${selectedSkillId}`}
          check={localizeQuiz(checkData.check)}
          answers={checkAnswers}
          busy={checkBusy}
          hasResult={Boolean(attemptResult)}
          onSubmit={submitSkillCheck}
          onAnswer={(questionId, optionId) => {
            setCheckAnswers((current) => ({ ...current, [questionId]: optionId }));
            if (attemptResult) {
              setAttemptResult(null);
              setAttemptKey(makeAttemptKey());
            }
          }}
          onReset={() => {
            setAttemptResult(null);
            setCheckAnswers({});
            setAttemptKey(makeAttemptKey());
          }}
        />
      )}
      {attemptResult && (
        <Card className="quiz-result mt-5 p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 ref={resultRef} tabIndex={-1}>{t('Kết quả gần nhất')}</h3>
              <p className="mt-1">
                <strong>{attemptResult.attempt?.passed ? t('Đạt ngưỡng tham chiếu') : t('Chưa đạt ngưỡng')}</strong>
              </p>
              <p className="text-sm text-text-secondary mt-1">
                {t('Trạng thái xác minh:')}{' '}<strong>{VERIFICATION_LABELS[attemptResult.userSkill?.verificationStatus] || attemptResult.userSkill?.verificationStatus}</strong>
              </p>
            </div>
            <ProgressRing
              value={Number(attemptResult.attempt?.scorePct) || 0}
              total={100}
              label={t('Điểm số')}
              caption={attemptResult.totalQuestions ? t('{correctCount}/{totalQuestions} câu đúng', { correctCount: attemptResult.correctCount, totalQuestions: attemptResult.totalQuestions }) : null}
              size={78}
            />
          </div>
          {attemptResult.reviewGuidance?.length > 0 && (
            <ul className="mt-3 list-disc pl-5 text-sm">
              {attemptResult.reviewGuidance.map((tip) => <li key={tip}>{localizeQuiz(tip)}</li>)}
            </ul>
          )}
          <p role="note" className="mt-3 text-xs text-muted">
            <strong>{t('Lưu ý:')}</strong> {localizeContent(attemptResult.disclaimer || SKILL_CHECK_DISCLAIMER)}
          </p>
        </Card>
      )}
      {checkData?.attempts?.length > 0 && (
        <div className="mt-5 border-t border-hairline pt-4">
          <h3>{t('Lịch sử làm bài')}</h3>
          <ul className="mt-2 grid gap-2 list-none p-0 text-sm">
            {checkData.attempts.map((attempt) => (
              <li key={attempt.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-subtle px-3 py-2">
                <span>{attempt.submittedAt ? t('Nộp lúc {value}', { value: new Date(attempt.submittedAt).toLocaleString(intlLocale()) }) : t('Lượt làm bài')}{t(', phiên bản {skillCheckVersion}', { skillCheckVersion: attempt.skillCheckVersion })}</span>
                <span className={`status-pill tabular-nums ${attempt.passed ? 'status-verified_active' : ''}`}>
                  {attempt.scorePct}% ({attempt.passed ? t('Đạt') : t('Cần ôn lại')})
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
