import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import i18next, { type Resource } from 'i18next';
import { SUPPORTED_LOCALES } from '@boardsesh/i18n';
import { beforeAll, describe, expect, it } from 'vitest';
import { headlineTemplate } from '../hero-headline-text';
import { heroTemplateKey, heroTemplateValues, splitEmphasis } from '../hero-headline';
import type { HeroSentence, HeroSentenceKey } from '@boardsesh/profile-stats';

const LOCALES_DIR = join(__dirname, '..', '..', '..', '..', '..', 'shared', 'i18n', 'locales');

// Every key `buildHeroSentence` can return: two perspectives, five kinds, four ungraded variants.
const KEYS: HeroSentenceKey[] = (['self', 'other'] as const).flatMap((perspective) => [
  ...(['month', 'year', 'allTime', 'soFar', 'none'] as const).map(
    (kind): HeroSentenceKey => `hero.${perspective}.${kind}`,
  ),
  ...(['month', 'year', 'allTime', 'soFar'] as const).map(
    (kind): HeroSentenceKey => `hero.${perspective}.${kind}Ungraded`,
  ),
]);

const COUNT_KEYS = {
  sends: 'mobile.profileSummary.counts.sends',
  days: 'mobile.profileSummary.counts.days',
} as const;

const SENTENCE: HeroSentence = {
  key: 'hero.self.month',
  params: { sends: 14, month: '2026-12', year: 2026, hardest: null, sessions: 4, climbingDays: 5 },
};

beforeAll(async () => {
  const resources: Resource = {};
  for (const locale of SUPPORTED_LOCALES) {
    resources[locale] = { you: JSON.parse(readFileSync(join(LOCALES_DIR, locale, 'you.json'), 'utf8')) };
  }
  await i18next.init({ lng: 'en-US', resources, ns: ['you'], defaultNS: 'you', interpolation: { escapeValue: false } });
});

describe.each([...SUPPORTED_LOCALES])('hero sentence in %s', (locale) => {
  it('covers all 18 sentence keys', () => {
    expect(new Set(KEYS).size).toBe(18);
  });

  it.each(KEYS)('%s fills every placeholder', (key) => {
    const t = i18next.getFixedT(locale, 'you');
    const format = {
      count: (kind: 'sends' | 'days', count: number) => t(COUNT_KEYS[kind], { count }),
      month: () => 'MONTH',
    };
    const text = headlineTemplate(heroTemplateKey(key), t, heroTemplateValues({ ...SENTENCE, key }, format));
    expect(text).not.toMatch(/{{|}}|mobile\.profileSummary/);
    const runs = splitEmphasis(text);
    // Every tag pairs up: no markup is left in what the climber reads.
    expect(runs.map((run) => run.text).join('')).not.toMatch(/[<>]/);
    expect(runs.length).toBeGreaterThan(0);
    // A volume sentence stresses its two counts; the empty one reads strong as a whole.
    expect(runs.filter((run) => run.tone === 'strong')).toHaveLength(key.endsWith('none') ? 1 : 2);
    if (!key.endsWith('none')) {
      expect(text).toContain('14');
      expect(text).toContain('5');
    }
  });

  it.each([0, 1, 2, 5, 21])('reads %i in every count form', (count) => {
    const t = i18next.getFixedT(locale, 'you');
    for (const key of [
      ...Object.values(COUNT_KEYS),
      'mobile.profileSummary.grades.rowA11y',
      'mobile.profileSummary.logbook.metaTries',
    ]) {
      const text = t(key, { count, grade: 'V4', date: 'D' });
      expect(text).toContain(String(count));
      expect(text).not.toMatch(/{{|}}|mobile\.profileSummary/);
    }
  });
});
