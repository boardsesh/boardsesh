import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Temporary while www and MDX both serve help. Remove with the www cut-over.
const HELP_CATALOG_DIGESTS = {
  'en-US': '78ff088098c28a4ca04312a6f7c4a7abcaa690f9eb66f2aa808b6c14bf1edf34',
  es: '26697fb510407e27d78546fbcb40a9ccaf8b5fe182ac448e6971253554d8df2d',
  fr: '43b0a8df3a66bf4309ec6280ea46ecb3844081df2a46de49af992f71e73f266c',
  de: '058b74fa9d186f50433b6a96f61003796983f6bf99568ae78705d8e1c622ae81',
  it: '181b8c2d89387fb45d118c73dea09530a07e7234b29dff9a3ad3f5251c8677dc',
  'zh-CN': '4611b2edb573c39459e40997667f4863e5556f76a8ed6f3b1bbef5e8b3bfcd17',
};

describe('help catalog migration freeze', () => {
  it.each(Object.entries(HELP_CATALOG_DIGESTS))('%s stays unchanged until www cut-over', (locale, digest) => {
    const catalog = JSON.parse(
      readFileSync(new URL(`../../../shared/i18n/locales/${locale}/marketing.json`, import.meta.url), 'utf8'),
    ) as {
      help: unknown;
      metadata: Record<string, unknown>;
    };
    const frozen = {
      help: catalog.help,
      metadata: Object.fromEntries(Object.entries(catalog.metadata).filter(([key]) => key.startsWith('help'))),
    };
    expect(createHash('sha256').update(JSON.stringify(frozen)).digest('hex')).toBe(digest);
  });
});
