import { describe, expect, it } from 'vitest';
import { buildDocsUrl, DOCS_LOCALE_SEGMENTS, DOCS_ORIGIN } from '../index.mjs';
describe('localized docs links', () => {
  it.each(Object.entries(DOCS_LOCALE_SEGMENTS))('maps %s to %s and preserves anchors', (locale, segment) => {
    expect(buildDocsUrl('/help/board-and-bluetooth#driving', locale)).toBe(
      `${DOCS_ORIGIN}/${segment}/help/board-and-bluetooth#driving`,
    );
    expect(buildDocsUrl('', locale)).toBe(`${DOCS_ORIGIN}/${segment}`);
  });
  it.each(['toString', 'constructor', '__proto__', 'unsupported', ''])('falls back safely for %s', (locale) => {
    expect(buildDocsUrl('help', locale)).toBe(`${DOCS_ORIGIN}/en/help`);
  });
  it('accepts the English docs segment as well as the app locale', () => {
    expect(buildDocsUrl('faq', 'en')).toBe(`${DOCS_ORIGIN}/en/faq`);
  });
});
