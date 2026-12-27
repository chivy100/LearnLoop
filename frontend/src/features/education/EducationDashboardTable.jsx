import { Card, CardContent, CardHeader } from '../../components/ui/card.jsx';
import { normalizeServerSuppressedCells, suppressAggregateCells } from './suppression.js';
import { t } from '../../i18n/locale.js';

/** Present only privacy-screened aggregate DTOs; no learner-level data belongs in this component. */
export default function EducationDashboardTable({
  title = t('Tổng quan giáo dục'),
  cells = [],
  preSuppressed = false,
  formatValue = null,
  emptyMessage = t('Chưa có dữ liệu tổng hợp.'),
}) {
  const rows = preSuppressed
    ? normalizeServerSuppressedCells(cells)
    : suppressAggregateCells(cells);

  // An outside partner is given no counts, so the column only explains hidden rows.
  const withCounts = rows.some((row) => Number.isInteger(row.distinctContributorsCount));

  return (
    <Card className="p-5 sm:p-6">
      <CardHeader>
        <h2 className="text-xl font-semibold text-ink">{title}</h2>
        <p className="text-sm text-muted">{t('Các nhóm có ít hơn 10 người đóng góp đều được ẩn để bảo vệ quyền riêng tư.')}</p>
      </CardHeader>
      <CardContent className="mt-5 overflow-x-auto">
        {rows.length === 0 ? (
          <p role="status" data-empty className="rounded-lg border border-hairline p-4 text-sm">{emptyMessage}</p>
        ) : (
          <table className="w-full min-w-[28rem] border-collapse text-left text-sm">
            <caption className="sr-only">{t('Dữ liệu tổng hợp giáo dục đã được sàng lọc quyền riêng tư')}</caption>
            <thead>
              <tr className="border-b border-hairline text-muted">
                <th scope="col" className="px-3 py-3">{t('Nhóm')}</th>
                <th scope="col" className="px-3 py-3">{t('Giá trị tổng hợp')}</th>
                <th scope="col" className="px-3 py-3">{withCounts ? t('Số người góp dữ liệu') : t('Ghi chú')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-hairline">
                  <th scope="row" className="px-3 py-3 font-medium">{row.label}</th>
                  <td className="px-3 py-3">
                    {row.suppressed
                      ? '—'
                      : (typeof formatValue === 'function' ? formatValue(row) : row.value)}
                  </td>
                  <td className="px-3 py-3">
                    {row.suppressed
                      ? (row.suppression === 'complementary' ? t('Đã ẩn (bổ sung)') : t('Chưa đủ dữ liệu để hiện'))
                      : row.distinctContributorsCount ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}
