import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import i18next, { type TFunction } from 'i18next';
import type { CompLeadUpStage } from '../../../lib/comps/comp-lead-up';
import { compLeadUpCompactLines, compLeadUpLabel, formatCompTime, formatCompWeekday } from '../comp-climber-text';

// The capsule's words in every locale (epic #8916, slice 7), against the
// widths they were measured at in SF Pro (docs/product/gym-comps.md, "The
// lead-up"). A character is a unit and a CJK character two, a proxy that
// holds for these strings: the widest one-line form, "Wettkampf Sa, 00 Uhr"
// (20 units), measures 131 pt, the room a 375-point phone's 151-point slot
// leaves; "Comp today" (10) is 72 pt and "Sat 12:30 AM" (12) 70 pt, inside the
// 76 pt a 96-point compact slot leaves.

const LOCALES_DIR = fileURLToPath(new URL('../../../../../shared/i18n/locales', import.meta.url));
const LOCALES = readdirSync(LOCALES_DIR).filter((entry) => !entry.startsWith('.'));
const FULL_LINE_UNITS = 20;
const COMPACT_TITLE_UNITS = 10;
const COMPACT_WHEN_UNITS = 12;
const STAGES: CompLeadUpStage[] = ['week', 'today', 'live'];

const instance = i18next.createInstance();
void instance.init({
  resources: Object.fromEntries(
    LOCALES.map((locale) => [
      locale,
      { comps: JSON.parse(readFileSync(`${LOCALES_DIR}/${locale}/comps.json`, 'utf8')) as object },
    ]),
  ),
  ns: ['comps'],
  defaultNS: 'comps',
  interpolation: { escapeValue: false },
  initAsync: false,
});

function tFor(locale: string): TFunction<'comps'> {
  return instance.getFixedT(locale, 'comps') as unknown as TFunction<'comps'>;
}

/** Every character in these catalogs is one UTF-16 unit; a CJK one counts twice. */
function units(text: string): number {
  return text.length + (text.match(/[\u3000-\u9fff\uff00-\uffef]/g)?.length ?? 0);
}

/** Every half hour of a day, so the phone's time zone can't hide a two-digit hour. */
const STARTS = Array.from({ length: 48 }, (_unused, index) =>
  new Date(Date.UTC(2027, 0, 16, Math.floor(index / 2), (index % 2) * 30)).toISOString(),
);

describe('the lead-up capsule copy', () => {
  it('reads "Comp Sat 6 PM", "Comp today 6 PM" and "Comp on now" in English', () => {
    const t = tFor('en-US');
    const startsAt = '2027-01-16T18:00:00.000Z';
    const when = new Intl.DateTimeFormat('en-US', { weekday: 'short', hour: 'numeric' }).format(new Date(startsAt));
    const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric' }).format(new Date(startsAt));
    expect(compLeadUpLabel({ stage: 'week', startsAt }, t, 'en-US')).toBe(`Comp ${when}`);
    expect(compLeadUpLabel({ stage: 'today', startsAt }, t, 'en-US')).toBe(`Comp today ${time}`);
    expect(compLeadUpLabel({ stage: 'live', startsAt: null }, t, 'en-US')).toBe('Comp on now');
    expect(compLeadUpCompactLines({ stage: 'week', startsAt }, t, 'en-US')).toEqual({ title: 'Comp', when });
    expect(compLeadUpCompactLines({ stage: 'today', startsAt }, t, 'en-US')).toEqual({
      title: 'Comp today',
      when: time,
    });
    expect(compLeadUpCompactLines({ stage: 'live', startsAt: null }, t, 'en-US')).toEqual({
      title: 'Comp',
      when: 'on now',
    });
  });

  it('falls back to "on now" on the day when the start time is gone', () => {
    const t = tFor('en-US');
    expect(compLeadUpLabel({ stage: 'today', startsAt: null }, t, 'en-US')).toBe('Comp on now');
    expect(compLeadUpCompactLines({ stage: 'today', startsAt: null }, t, 'en-US').when).toBe('on now');
  });

  it('gives a bare-number hour its minutes, and leaves "6 PM", "18 Uhr" and "18 h" alone', () => {
    const onTheHour = '2027-01-16T18:00:00.000Z';
    for (const locale of ['es', 'it']) {
      expect(formatCompTime(onTheHour, locale)).toMatch(/:00$/);
      expect(formatCompWeekday(onTheHour, locale)).toMatch(/:00$/);
    }
    expect(formatCompTime(onTheHour, 'en-US')).not.toContain(':');
    expect(formatCompTime(onTheHour, 'de')).toMatch(/Uhr$/);
    expect(formatCompTime('2027-01-16T18:30:00.000Z', 'en-US')).toMatch(/:30/);
  });

  it.each(LOCALES)('%s: every line fits its slot at any hour, with no comp name in the compact form', (locale) => {
    const t = tFor(locale);
    for (const startsAt of STARTS) {
      for (const stage of STAGES) {
        const leadUp = { stage, startsAt: stage === 'live' ? null : startsAt };
        const full = compLeadUpLabel(leadUp, t, locale);
        const compact = compLeadUpCompactLines(leadUp, t, locale);
        for (const line of [full, compact.title, compact.when]) {
          expect(line).not.toMatch(/\{\{|climber\./);
          expect(line.trim().length).toBeGreaterThan(0);
        }
        expect(units(full), full).toBeLessThanOrEqual(FULL_LINE_UNITS);
        expect(units(compact.title), compact.title).toBeLessThanOrEqual(COMPACT_TITLE_UNITS);
        expect(units(compact.when), compact.when).toBeLessThanOrEqual(COMPACT_WHEN_UNITS);
      }
    }
  });

  it.each(LOCALES)('%s: the Comp sheet keeps a centred title beside a short Open', (locale) => {
    const t = tFor(locale);
    // Measured at 17 pt semibold: "Competición en marcha" (21) is 189 pt beside
    // "Abrir"; "Wettkampf läuft" (15) is 129 pt beside "Öffnen" (6), 55 pt.
    expect(units(t('climber.sheet.title'))).toBeLessThanOrEqual(21);
    expect(units(t('climber.sheet.open'))).toBeLessThanOrEqual(6);
    // The spoken name carries the visible word, for Voice Control.
    expect(t('climber.sheet.watch').toLowerCase()).toContain(t('climber.sheet.open').toLowerCase());
  });
});
