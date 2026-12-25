import { useEffect, useRef, useState } from 'react';
import { cn } from './utils.js';
import { t } from '../../i18n/locale.js';

/**
 * Semantic accessible data table wrapped in a horizontal scroll container
 * with an automatic Vietnamese scroll cue when content overflows horizontally.
 */
export default function DataTable({
  caption,
  captionHidden = true,
  columns,
  rows,
  getRowKey,
  emptyMessage = t('Chưa có dữ liệu.'),
  minWidthClass = 'min-w-[36rem]',
  className = '',
}) {
  const wrapRef = useRef(null);
  const [hasOverflow, setHasOverflow] = useState(false);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const check = () => {
      setHasOverflow(el.scrollWidth > el.clientWidth + 4);
    };
    check();
    window.addEventListener('resize', check);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null;
    observer?.observe(el);
    return () => {
      window.removeEventListener('resize', check);
      observer?.disconnect();
    };
  }, [rows, columns]);

  return (
    <div className="data-table-container">
      {hasOverflow && (
        <p className="data-table-scroll-hint" aria-hidden="true">
          {t('Kéo ngang để xem thêm cột →')}
        </p>
      )}
      <div ref={wrapRef} className={cn('table-scroll data-table-wrap', className)} {...(hasOverflow && { tabIndex: 0, role: 'region', 'aria-label': t('Bảng, cuộn ngang được') })}>
        <table className={cn('data-table', minWidthClass)}>
          {caption && <caption className={captionHidden ? 'sr-only' : 'mb-2 text-left text-sm font-semibold text-text-secondary'}>{caption}</caption>}
          <thead>
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cn(column.numeric && 'text-right tabular-nums', column.headerClassName)}
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="text-muted py-6 text-center">
                  {emptyMessage}
                </td>
              </tr>
            ) : rows.map((row, rowIndex) => (
              <tr key={getRowKey ? getRowKey(row, rowIndex) : row.id ?? rowIndex}>
                {columns.map((column) => {
                  const content = column.render ? column.render(row, rowIndex) : row[column.key];
                  if (column.rowHeader) {
                    return (
                      <th key={column.key} scope="row" className={column.cellClassName}>
                        {content}
                      </th>
                    );
                  }
                  return (
                    <td
                      key={column.key}
                      className={cn(column.numeric && 'text-right tabular-nums', column.cellClassName)}
                    >
                      {content}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
