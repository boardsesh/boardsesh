import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { SUPPORTED_LOCALES } from '@boardsesh/i18n';
import { quickTileTitleWidth } from '../../../playlist/discover-quick-grid-layout';
import { largestUnbrokenFontSize } from '../../../playlist/playlist-card-layout';
import { homeActionTileLayout } from '../home-action-tile-layout';

vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: () => undefined },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));

type Words = { [key: string]: Words | string };
const root = fileURLToPath(new URL('../../../../../../shared/i18n/locales/', import.meta.url));
const word = (locale: string, namespace: string, path: string) => {
  let found: Words | string = JSON.parse(readFileSync(`${root}${locale}/${namespace}.json`, 'utf8')) as Words;
  for (const key of path.split('.')) {
    found = typeof found === 'string' ? found : found[key];
  }
  if (typeof found !== 'string') {
    throw new Error(`No ${namespace}:${path} in ${locale}`);
  }
  return found;
};
const titles = (locale: string) => [
  word(locale, 'feed', 'mobile.home.boardCard.climb'),
  word(locale, 'feed', 'mobile.home.boardCard.keepClimbing'),
  word(locale, 'feed', 'mobile.home.sections.session.open'),
  word(locale, 'session', 'mobile.session.recordTab'),
];
const SIZES = { ios: { subheadline: 15, footnote: 13 }, android: { subheadline: 14, footnote: 12 } };
const roomAt = (width: number) => quickTileTitleWidth(width, 2);

describe.each(Object.entries(SIZES))('on %s', (_platform, fontSizes) => {
  it.each(SUPPORTED_LOCALES.flatMap((locale) => titles(locale).map((title) => [locale, title] as const)))(
    'breaks no word at any phone width from 320pt: %s, %s',
    (_locale, title) => {
      for (const width of [320, 344, 360, 375, 393, 402, 440]) {
        const { titleVariant, textWidth } = homeActionTileLayout(title, roomAt(width), fontSizes);
        expect(largestUnbrokenFontSize(title, textWidth)).toBeGreaterThanOrEqual(fontSizes[titleVariant]);
      }
    },
  );
});

it('is the tile as drawn where the title fits, and before the grid has a width', () => {
  const drawn = { titleVariant: 'subheadline', artWidth: 56, inset: 8 };
  expect(homeActionTileLayout('Keep climbing', roomAt(402), SIZES.ios)).toEqual({ ...drawn, textWidth: 109 });
  expect(homeActionTileLayout('Weiterklettern', 0, SIZES.ios)).toEqual({ ...drawn, textWidth: 0 });
});

it('takes a size off before it takes room off the art', () => {
  const at = (width: number) => homeActionTileLayout('Weiterklettern', roomAt(width), SIZES.ios);
  expect(at(375)).toMatchObject({ titleVariant: 'footnote', artWidth: 56 });
  expect(at(320).artWidth).toBeLessThan(56);
});
