import { describe, expect, it } from 'vite-plus/test';
import { isDeveloperPage, isPageIndexable, isPagePublished } from '../publication';

describe('developer documentation publication', () => {
  const developerPaths = [['developers'], ['developers', 'auth'], ['api', 'partner', 'logbook']];

  it('omits unavailable developer pages from static output', () => {
    for (const slugs of developerPaths) {
      expect(isDeveloperPage(slugs)).toBe(true);
      expect(isPagePublished(slugs, 'unavailable')).toBe(false);
      expect(isPageIndexable(slugs, 'unavailable')).toBe(false);
    }
  });

  it('builds invitation pages while keeping them out of search indexes', () => {
    for (const slugs of developerPaths) {
      expect(isPagePublished(slugs, 'invitation')).toBe(true);
      expect(isPageIndexable(slugs, 'invitation')).toBe(false);
      expect(isPageIndexable(slugs, 'open')).toBe(true);
    }
  });

  it('keeps help and public API documentation available in every state', () => {
    for (const slugs of [[], ['help'], ['faq'], ['api'], ['api', 'rest'], ['api', 'graphql']]) {
      expect(isDeveloperPage(slugs)).toBe(false);
      expect(isPagePublished(slugs, 'unavailable')).toBe(true);
      expect(isPageIndexable(slugs, 'invitation')).toBe(true);
    }
  });
});
