// Display names of the roadmap (SELF-113): stages, project states, periods. Getters translate on every
// read (translated), so this may run at module level.
import { STAGE_LABEL, type PeriodRange, type StageChoice } from '@selfbound/backend/shared/roadmap';
import { intlLocale, t, translated } from '@selfbound/core/i18n';
import { PROJECT_STATE_LABEL } from '@selfbound/core/app/admin';

export const STAGE_TEXT: Record<StageChoice, string> = translated({ ...STAGE_LABEL });

export const PROJECT_STATE_TEXT: Record<string, string> = PROJECT_STATE_LABEL;

const FORMAT_OPTIONS = {
  period: { month: 'long', year: 'numeric', timeZone: 'UTC' },
  'month:short': { month: 'short', timeZone: 'UTC' },
  'month:narrow': { month: 'narrow', timeZone: 'UTC' },
  day: { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(style: keyof typeof FORMAT_OPTIONS): Intl.DateTimeFormat {
  const locale = intlLocale();
  const key = `${locale}:${style}`;
  let fmt = formatters.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, FORMAT_OPTIONS[style]);
    formatters.set(key, fmt);
  }
  return fmt;
}

/** "Q1 2027" or "March 2027". */
export function periodText(period: PeriodRange | null): string | null {
  if (!period) return null;
  if (period.kind === 'quarter') return t('Q{quarter} {year}', { quarter: period.index, year: period.year });
  return formatter('period').format(Date.UTC(period.year, period.index - 1, 1));
}

/** Short month name of a 1-based month ("Jan", "Feb"). */
export function monthText(year: number, month: number, style: 'short' | 'narrow' = 'short'): string {
  return formatter(style === 'narrow' ? 'month:narrow' : 'month:short').format(Date.UTC(year, month - 1, 1));
}

/** A day number (core/src/roadmap.ts) as a date ("12 Mar 2027"). */
export function dayText(day: number): string {
  return formatter('day').format(day * 86_400_000);
}
