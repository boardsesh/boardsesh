import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_LOCALES } from '../config';

const consentText = (locale: string) =>
  JSON.parse(readFileSync(new URL(`../../locales/${locale}/consent.json`, import.meta.url), 'utf8')) as Record<
    string,
    string
  >;
const VIDEOS = /videos|vídeos|vidéos|\bvideo\b|视频/i;

describe.each(SUPPORTED_LOCALES)('the consent text in %s', (locale) => {
  // An Allow next to one of these is sent as an Allow to CONSENT_COPY_VERSION, and the
  // server then keeps how they watch videos.
  it.each(['body', 'mobileBody', 'settingsBody'])('names how they watch videos in %s', (key) => {
    expect(consentText(locale)[key]).toMatch(VIDEOS);
  });

  // The banner on www shows only this, and sends no number with its Allow.
  it('does not claim it in the short summary', () => {
    expect(consentText(locale).bannerSummary).not.toMatch(VIDEOS);
  });
});
