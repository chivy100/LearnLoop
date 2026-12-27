import { intlLocale, t } from '../../i18n/locale.js';

/** The pay a posting states. The source rarely says per month or per year, so neither is claimed. */
export function formatSalary({ salaryMin, salaryMax, currencyCode } = {}) {
  const amount = (value) => (value === null || value === undefined || value === '' ? null : Number(value).toLocaleString(intlLocale()));
  const min = amount(salaryMin);
  const max = amount(salaryMax);
  const currency = currencyCode ?? '';
  if (min && max) return `${min}–${max} ${currency}`.trim();
  if (min) return t('Từ {amount}', { amount: `${min} ${currency}`.trim() });
  if (max) return t('Đến {amount}', { amount: `${max} ${currency}`.trim() });
  return t('Không công bố');
}

/** A report without a role covers only the postings in it, so its title says how many. */
export function reportTitle(report) {
  return report?.role || t('Thống kê {count} tin, chưa tách theo vai trò', { count: report?.sampleSize ?? 0 });
}
