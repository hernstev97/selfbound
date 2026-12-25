import { afterEach, describe, expect, it, vi } from 'vitest';
import { intlLocale, setDictionary } from '@selfbound/core/i18n';
import { dayText, monthText, periodText } from '../src/pages/roadmap/labels.ts';

describe('roadmap date labels caching', () => {
  afterEach(() => {
    setDictionary('en', null);
    vi.restoreAllMocks();
  });

  it('matches fresh Intl.DateTimeFormat output across en and de locales', () => {
    for (const loc of ['en', 'de'] as const) {
      setDictionary(loc, null);
      const tag = intlLocale();
      const day = 20_540;
      expect(dayText(day)).toBe(new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(day * 86_400_000));
      expect(monthText(2027, 3, 'short')).toBe(new Intl.DateTimeFormat(tag, { month: 'short', timeZone: 'UTC' }).format(Date.UTC(2027, 2, 1)));
      expect(monthText(2027, 3, 'narrow')).toBe(new Intl.DateTimeFormat(tag, { month: 'narrow', timeZone: 'UTC' }).format(Date.UTC(2027, 2, 1)));
      expect(periodText({ kind: 'month', year: 2027, index: 3, start: '2027-03-01', end: '2027-03-31' })).toBe(
        new Intl.DateTimeFormat(tag, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(2027, 2, 1)),
      );
      expect(periodText({ kind: 'quarter', year: 2027, index: 1, start: '2027-01-01', end: '2027-03-31' })).toBe('Q1 2027');
      expect(periodText(null)).toBeNull();
    }
  });

  it('reuses cached Intl.DateTimeFormat instances instead of re-instantiating per call', () => {
    setDictionary('en', null);
    // Warm up the cache for en-US.
    dayText(20_500);
    monthText(2026, 1, 'short');
    monthText(2026, 1, 'narrow');
    periodText({ kind: 'month', year: 2026, index: 1, start: '2026-01-01', end: '2026-01-31' });

    const ctor = vi.spyOn(Intl, 'DateTimeFormat');
    for (let i = 0; i < 200; i++) {
      dayText(20_500 + i);
      monthText(2026, (i % 12) + 1, 'short');
      monthText(2026, (i % 12) + 1, 'narrow');
      periodText({ kind: 'month', year: 2026, index: (i % 12) + 1, start: '2026-01-01', end: '2026-01-28' });
    }
    expect(ctor).not.toHaveBeenCalled();
  });
});
