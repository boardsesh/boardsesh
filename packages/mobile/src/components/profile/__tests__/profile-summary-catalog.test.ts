import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import i18next, { type Resource } from 'i18next';
import { SUPPORTED_LOCALES } from '@boardsesh/i18n';
import { beforeAll, describe, expect, it } from 'vitest';
import { headlineTemplate } from '../hero-headline-text';
import { heroTemplateValues, splitEmphasis, type HeroTemplateKey } from '../hero-headline';
import type { VolumeHeroSentence } from '../profile-summary-types';

const LOCALES_DIR = join(__dirname, '..', '..', '..', '..', '..', 'shared', 'i18n', 'locales');

const KEYS: HeroTemplateKey[] = [
  'hero.self.month',
  'hero.self.year',
  'hero.self.allTime',
  'hero.self.soFar',
  'hero.self.none',
  'hero.other.month',
  'hero.other.year',
  'hero.other.allTime',
  'hero.other.soFar',
  'hero.other.none',
];

const COUNT_KEYS = {
  sends: 'mobile.profileSummary.counts.sends',
  days: 'mobile.profileSummary.counts.days',
  sessions: 'mobile.profileSummary.counts.sessions',
} as const;

const SENTENCE: VolumeHeroSentence = {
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
  it.each(KEYS)('%s fills every placeholder', (key) => {
    const t = i18next.getFixedT(locale, 'you');
    const format = {
      count: (kind: 'sends' | 'days' | 'sessions', count: number) => t(COUNT_KEYS[kind], { count }),
      month: () => 'MONTH',
    };
    const text = headlineTemplate(key, t, heroTemplateValues(SENTENCE, format));
    expect(text).not.toMatch(/{{|}}/);
    expect(text.length).toBeGreaterThan(0);
    // A volume sentence emphasises its counts; the empty one has none.
    const strong = splitEmphasis(text).filter((run) => run.tone === 'strong');
    expect(strong.length).toBe(key.endsWith('none') ? 0 : 2);
  });
});
