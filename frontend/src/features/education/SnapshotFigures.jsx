import { REPORT_CATALOGUE, periodLabel } from '../../api/education-model.js';
import { intlLocale, t } from '../../i18n/locale.js';

const decimal = (value, digits = 2) => Number(value).toLocaleString(intlLocale(), { maximumFractionDigits: digits });

/** One line per figure the saved numbers hold; nothing that was hidden is ever in them. */
function figureLines(metrics) {
  if (!metrics) return [];
  if (Array.isArray(metrics.topics)) {
    return metrics.topics.map((topic) => ({
      name: topic.scopeNames?.length ? `${topic.topicLabel} (${topic.scopeNames.join(', ')})` : topic.topicLabel,
      value: `${decimal(topic.sharePct, 1)}%`,
    }));
  }
  if (Array.isArray(metrics.cells)) {
    return metrics.cells.flatMap((cell) => figureLines(cell.metrics).map((line) => ({ name: `${cell.label} · ${line.name}`, value: line.value })));
  }
  const lines = [];
  if (metrics.meanConfidence != null) lines.push({ name: t('Mức tự tin trung bình'), value: t('{value} trên 5', { value: decimal(metrics.meanConfidence) }) });
  if (metrics.difficultyRate != null) lines.push({ name: t('Tỷ lệ gặp khó khăn cao'), value: `${decimal(metrics.difficultyRate * 100, 1)}%` });
  return lines;
}

export default function SnapshotFigures({ snapshot, cohortName }) {
  const lines = figureLines(snapshot.metrics);
  return (
    <div className="rounded-xl border border-hairline bg-canvas p-3 text-sm">
      <p className="font-semibold text-ink">{REPORT_CATALOGUE[snapshot.reportCode]?.label ?? t('Báo cáo tổng hợp')}</p>
      <p className="text-xs text-muted">
        {[cohortName || t('Toàn tổ chức'), periodLabel(snapshot.periodBucket), t('{count} người góp dữ liệu', { count: snapshot.contributors }), snapshot.savedAt ? t('lưu ngày {date}', { date: new Date(snapshot.savedAt).toLocaleDateString(intlLocale()) }) : null].filter(Boolean).join(' · ')}
      </p>
      <dl className="mt-2 grid gap-1">
        {lines.map((line) => (
          <div key={line.name} className="flex flex-wrap justify-between gap-2">
            <dt>{line.name}</dt>
            <dd className="font-semibold tabular-nums">{line.value}</dd>
          </div>
        ))}
      </dl>
      {snapshot.metrics && snapshot.metrics.calcMethod !== 'per_person' && (
        <p className="mt-2 text-xs text-muted">{t('Số liệu lưu theo cách tính cũ: trung bình theo từng lượt check-in.')}</p>
      )}
    </div>
  );
}
