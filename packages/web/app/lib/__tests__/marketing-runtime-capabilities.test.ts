import { describe, expect, it } from 'vite-plus/test';
import { DOCS_LANGUAGES, buildDocsUrl } from '@boardsesh/docs-links';
import { parseMarketingRuntimeCapabilities } from '../marketing-runtime-capabilities';

const capabilities = { enableExpoAuthBridge: false, hasMonthlySupport: true };

describe('public developer documentation destinations', () => {
  it.each(DOCS_LANGUAGES)('accepts canonical API and developer links in %s', (language) => {
    for (const section of ['api', 'developers']) {
      const developerHref = buildDocsUrl(section, language);
      expect(parseMarketingRuntimeCapabilities({ ...capabilities, developerHref })).toEqual({
        ...capabilities,
        developerHref,
      });
    }
  });

  it.each([
    '/docs',
    '/developers',
    'https://example.com/en/developers',
    'https://docs.boardsesh.com.evil.test/en/developers',
    'https://docs.boardsesh.com/en/help',
    'https://docs.boardsesh.com/xx/developers',
    'https://docs.boardsesh.com/en/developers?redirect=elsewhere',
    'https://docs.boardsesh.com/en/developers#auth',
    'https://name@docs.boardsesh.com/en/developers',
    'https://docs.boardsesh.com/en/developers/',
    null,
  ])('rejects noncanonical capability destination %s', (developerHref) => {
    expect(parseMarketingRuntimeCapabilities({ ...capabilities, developerHref })).toBeNull();
  });
});
