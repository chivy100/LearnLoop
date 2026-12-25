import { useState } from 'react';
import Button from '../../components/ui/button.jsx';
import { t } from '../../i18n/locale.js';

const MISSING_ANSWER = t('Bạn chưa chọn đáp án cho câu này.');

/**
 * Question form for one skill check. Scoring stays on the server: this component
 * only collects answers and stops a submit while a question is unanswered.
 */
export default function SkillCheckQuiz({ check, answers, busy, hasResult, onAnswer, onSubmit, onReset }) {
  const [showMissing, setShowMissing] = useState(false);
  const total = check.questions.length;
  const answered = check.questions.filter((question) => answers[question.id]).length;

  function handleSubmit(event) {
    event.preventDefault();
    const missing = check.questions.find((question) => !answers[question.id]);
    if (missing) {
      setShowMissing(true);
      event.currentTarget.querySelector(`input[name="sc-${missing.id}"]`)?.focus();
      return;
    }
    setShowMissing(false);
    onSubmit(event);
  }

  return (
    <form className="quiz" onSubmit={handleSubmit} noValidate>
      <div className="quiz-header">
        <div className="min-w-0">
          <h3 className="quiz-title">{check.title}</h3>
          <p className="quiz-meta">
            {t('Phiên bản {version} · {total} câu hỏi · Ngưỡng tham chiếu {passingScorePct}%', { version: check.version, total, passingScorePct: check.passingScorePct })}
          </p>
        </div>
        <div className="quiz-progress">
          <p className="quiz-progress-text" aria-live="polite">{t('Đã trả lời {answered}/{total} câu', { answered, total })}</p>
          <div className="quiz-progress-track" aria-hidden="true">
            <span style={{ transform: `scaleX(${total ? answered / total : 0})` }} />
          </div>
        </div>
      </div>

      {check.questions.map((question, index) => {
        const invalid = showMissing && !answers[question.id];
        const errorId = `sc-${question.id}-error`;
        return (
          <fieldset key={question.id} className={`quiz-question ${invalid ? 'is-invalid' : ''}`}>
            <legend className="quiz-legend">
              <span className="quiz-number">{t('Câu')}{' '}{index + 1}/{total}</span>
              <span className="quiz-prompt">{question.prompt}</span>
            </legend>
            <div className="quiz-options">
              {question.options.map((option) => {
                const selected = answers[question.id] === option.id;
                return (
                  <label key={option.id} className={`quiz-option ${selected ? 'is-selected' : ''}`}>
                    <input
                      type="radio"
                      name={`sc-${question.id}`}
                      value={option.id}
                      required
                      aria-invalid={invalid || undefined}
                      aria-describedby={invalid ? errorId : undefined}
                      checked={selected}
                      onChange={() => onAnswer(question.id, option.id)}
                    />
                    <span>{option.label}</span>
                  </label>
                );
              })}
            </div>
            {invalid && <p id={errorId} className="field-error quiz-error" role="alert">{MISSING_ANSWER}</p>}
          </fieldset>
        );
      })}

      <div className="button-row mt-5">
        <Button type="submit" disabled={busy}>{busy ? t('Đang nộp bài…') : t('Nộp bài Tự đánh giá kỹ năng')}</Button>
        {hasResult && (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => { setShowMissing(false); onReset(); }}>
            {t('Làm lượt mới')}
          </Button>
        )}
      </div>
    </form>
  );
}
