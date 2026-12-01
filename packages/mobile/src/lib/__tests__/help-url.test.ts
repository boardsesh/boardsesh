import { describe, expect, it } from 'vitest';
import { buildHelpSectionUrl, buildHelpUrl } from '../help-url';

const LOCALE_CASES = [
  ['en-US', 'en'],
  ['es', 'es'],
  ['fr', 'fr'],
  ['de', 'de'],
  ['it', 'it'],
  ['zh-CN', 'zh-CN'],
] as const;

describe('mobile docs help links', () => {
  it.each(LOCALE_CASES)('opens spray wall help directly in %s', (locale, segment) => {
    expect(buildHelpUrl('spray-walls', locale)).toBe(`https://docs.boardsesh.com/${segment}/help/spray-walls`);
  });

  it.each(LOCALE_CASES)('opens the Driving heading directly in %s', (locale, segment) => {
    expect(buildHelpSectionUrl('board-and-bluetooth', 'driving', locale)).toBe(
      `https://docs.boardsesh.com/${segment}/help/board-and-bluetooth#driving`,
    );
  });

  it.each(['pt-BR', undefined])('falls back to English for unsupported language %s', (locale) => {
    expect(buildHelpUrl('spray-walls', locale)).toBe('https://docs.boardsesh.com/en/help/spray-walls');
    expect(buildHelpSectionUrl('board-and-bluetooth', 'driving', locale)).toBe(
      'https://docs.boardsesh.com/en/help/board-and-bluetooth#driving',
    );
  });
});
