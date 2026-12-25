import { describe, expect, it, vi } from 'vitest';
import { SUPPORTED_LOCALES } from '@boardsesh/i18n';

vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8 } }));

const { savedLineHeight } = await import('../saved-line-height');

const CARD = 104;
const CAPTION = { fontSize: 12, lineHeight: 16 };
const height = (lines: string[], fontScale = 1, { platform = 'ios', boldText = false } = {}) =>
  savedLineHeight(lines, CARD, CAPTION, { fontScale, platform, boldText });

const savedLines = await Promise.all(
  SUPPORTED_LOCALES.map(async (locale) => {
    const catalog = await import(`@boardsesh/i18n/locales/${locale}/common.json`);
    const savedAt: string = catalog.default.climbLater.shelf.savedAt;
    return [locale, savedAt.replace('{{angle}}', '45')] as const;
  }),
);

describe('savedLineHeight', () => {
  it('keeps no room when no card says where it was saved', () => {
    expect(height([])).toBe(0);
  });

  it.each(savedLines)('is one line at the usual text size in %s', (_locale, line) => {
    expect(height([line])).toBe(16);
  });

  it('is two lines at large text once the longest line on the shelf wraps', () => {
    // 18 pt type on a 24 pt line.
    expect(height(['Gespeichert: 45°'], 1.353)).toBe(48);
    expect(height(['45°', 'Gespeichert: 45°'], 1.353)).toBe(48);
    expect(height(['45°'], 1.353)).toBe(24);
  });

  it('stops growing where the card’s text does', () => {
    expect(height(['Gespeichert: 45°'], 3.571)).toBe(48);
    expect(height(['Gespeichert: 45°'], 2, { platform: 'android' })).toBe(48);
  });

  it('keeps more room for the wider letters of Bold Text', () => {
    expect(height(['Gespeichert: 45°'], 1, { boldText: true })).toBe(32);
  });
});
