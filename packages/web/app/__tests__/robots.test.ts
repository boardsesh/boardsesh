import { describe, it, expect, vi } from 'vite-plus/test';
import robots from '../robots';

const walls = vi.hoisted(() => vi.fn(async () => [{ sprayWallSlug: 'garage' }]));
vi.mock('../lib/seo/robots-spray-walls', () => ({ getRobotsSprayWalls: walls }));
const baseline = await robots();

function getRules(result: Awaited<ReturnType<typeof robots>>) {
  return Array.isArray(result.rules) ? result.rules[0] : result.rules;
}

function toList(value: string | string[] | undefined): string[] {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

/**
 * Evaluate a path the way a crawler does, so these assertions test what
 * `robots.ts` actually emits rather than restating the literals under test.
 *
 * Per the Robots Exclusion Protocol (RFC 9309 §2.2.2) the most specific —
 * longest — matching rule wins regardless of the order rules appear in the
 * file, and Allow wins a tie against Disallow. Path matching is a prefix
 * match against the path, ignoring the query string. '*' matches any sequence
 * and a final '$' anchors the match to the end of the path.
 */
function isPathCrawlable(rules: ReturnType<typeof getRules>, url: string): boolean {
  const path = url.split('?')[0];
  const longestMatch = (patterns: string[]) =>
    patterns
      .filter((pattern) => {
        const expression = pattern
          .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
          .replaceAll('*', '.*')
          .replace(/\\\$$/, '$');
        return new RegExp(`^${expression}`).test(path);
      })
      .reduce((longest, pattern) => Math.max(longest, pattern.replaceAll('*', '').replace(/\$$/, '').length), -1);

  const allowLength = longestMatch(toList(rules.allow));
  const disallowLength = longestMatch(toList(rules.disallow));

  return allowLength >= disallowLength;
}

describe('robots', () => {
  it('steers only Applebot away from duplicate climbs across locales', () => {
    const apple = Array.isArray(baseline.rules) && baseline.rules.find((rule) => rule.userAgent === 'Applebot');
    if (!apple) {
      throw new Error('Missing Applebot group');
    }
    for (const prefix of ['', '/es', '/fr', '/de', '/it', '/zh-CN']) {
      const alias = prefix + '/b/garage-other/40/view/climb';
      expect(isPathCrawlable(apple, alias)).toBe(false);
      expect(isPathCrawlable(getRules(baseline), alias)).toBe(true);
      for (const path of ['/b/garage/40/view/climb', '/b/other/40/list', '/kilter/1/7/1/40/view/climb', '/apps']) {
        expect(isPathCrawlable(apple, prefix + path)).toBe(true);
      }
    }
    expect(isPathCrawlable(apple, '/api/og/profile')).toBe(true);
    expect(isPathCrawlable(apple, '/api/internal/dev-metadata')).toBe(false);
    expect(isPathCrawlable(apple, '/auth/login')).toBe(false);
  });

  it('falls back to the default group on incomplete or unsafe exceptions', async () => {
    walls
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([{ sprayWallSlug: 'bad\nDisallow: /' }])
      .mockResolvedValueOnce(Array(3000).fill({ sprayWallSlug: 'long-wall-name' }));
    for (let attempt = 0; attempt < 3; attempt++) {
      const result = await robots();
      expect(result.rules).not.toContainEqual(expect.objectContaining({ userAgent: 'Applebot' }));
      expect(getRules(result)).toEqual(getRules(baseline));
    }
  });
  it('restricts bulk AI search crawling while preserving public and image access', () => {
    const rules = baseline.rules;
    const allRules = Array.isArray(rules) ? rules : [rules];
    const claudeRules = allRules.find((rule) => toList(rule.userAgent).includes('claude-searchbot'));
    const perplexityRules = allRules.find((rule) => toList(rule.userAgent).includes('perplexitybot'));
    expect(claudeRules).toBeDefined();
    expect(perplexityRules).toBeDefined();
    if (!claudeRules) {
      throw new Error('Missing Claude search robots group');
    }
    if (!perplexityRules) {
      throw new Error('Missing Perplexity search robots group');
    }

    for (const path of [
      '/b/my-board/40/view/a-climb',
      '/fr/b/my-board/40/view/a-climb',
      '/kilter/1/7/1,20/40/list',
      '/es/kilter/1/7/1,20/40/list/',
      '/de/setter/marco',
      '/setter/marco',
      '/api/internal/dev-metadata',
      '/auth/login',
      '/settings',
    ]) {
      expect(isPathCrawlable(claudeRules, path), path).toBe(false);
      expect(isPathCrawlable(perplexityRules, path), path).toBe(false);
    }
    for (const path of [
      '/',
      '/boards',
      '/apps',
      '/apps/kilter',
      '/apps/moonboard',
      '/apps/aurora',
      '/apps/woods',
      '/compare/spray-wall-apps',
      '/robots.txt',
      '/sitemap.xml',
      '/sitemaps/app-guides.xml',
      '/api/og/setter',
      '/api/internal/board-render?frames=p1',
      '/developers/view/example',
      '/gyms/list',
    ]) {
      expect(isPathCrawlable(claudeRules, path), path).toBe(true);
      expect(isPathCrawlable(perplexityRules, path), path).toBe(true);
    }
    for (const prefix of ['', '/es', '/fr', '/de', '/it', '/zh-CN']) {
      for (const path of ['/gyms', '/b/a-board', '/b/a-board/40/play/a-climb']) {
        expect(isPathCrawlable(perplexityRules, prefix + path), prefix + path).toBe(false);
        expect(isPathCrawlable(claudeRules, prefix + path), prefix + path).toBe(true);
      }
      expect(isPathCrawlable(perplexityRules, prefix + '/gyms/tension')).toBe(true);
    }
    expect(toList(claudeRules.userAgent)).not.toContain('perplexitybot');
    expect(toList(perplexityRules.userAgent)).not.toContain('claude-searchbot');
    expect(toList(claudeRules.userAgent)).not.toContain('claude-user');
    expect(toList(claudeRules.userAgent)).not.toContain('oai-searchbot');
  });
  it('opts blocked crawlers out without closing traditional search or share previews', () => {
    const rules = baseline.rules;
    expect(Array.isArray(rules)).toBe(true);
    const allRules = Array.isArray(rules) ? rules : [rules];
    const blockedRule = allRules.find((rule) => toList(rule.userAgent).includes('gptbot'));
    expect(blockedRule?.disallow).toBe('/');
    expect(blockedRule?.allow).toBeUndefined();
    expect(toList(blockedRule?.userAgent)).toEqual(
      expect.arrayContaining(['gptbot', 'claudebot', 'amazonbot', 'ccbot', 'Google-Extended']),
    );
    // AI search crawlers cite pages with a link back, so they crawl like any
    // search engine (owner decision, 2026-11-24).
    for (const searchBot of ['oai-searchbot', 'claude-searchbot', 'perplexitybot', 'amzn-searchbot']) {
      expect(toList(blockedRule?.userAgent)).not.toContain(searchBot);
    }
    expect(toList(blockedRule?.userAgent)).not.toContain('googlebot');
    expect(toList(blockedRule?.userAgent)).not.toContain('facebookexternalhit');
  });

  it('names Yandex in the disallow group, so the block is declared and not only enforced', () => {
    // robots.txt is the polite half of the Yandex block; the Cloudflare WAF
    // rule and the middleware 403 are the enforcing halves. Declaring it here
    // is what lets a well-behaved crawler stop before it costs us a render.
    const rules = baseline.rules;
    const allRules = Array.isArray(rules) ? rules : [rules];
    const blockedRule = allRules.find((rule) => toList(rule.userAgent).includes('gptbot'));
    expect(toList(blockedRule?.userAgent)).toEqual(
      expect.arrayContaining(['yandexbot', 'yandexrenderresourcesbot', 'lightpanda']),
    );
    expect(toList(blockedRule?.userAgent)).not.toContain('applebot');
  });
  it('allows crawling the root path', () => {
    const result = baseline;
    const rules = getRules(result);
    expect(rules.userAgent).toBe('*');
    expect(toList(rules.allow)).toEqual(expect.arrayContaining(['/']));
  });

  it('disallows crawling /api/, /auth/, and /settings', () => {
    const result = baseline;
    const rules = getRules(result);
    expect(rules.disallow).toEqual(expect.arrayContaining(['/api/', '/auth/', '/settings']));
  });

  it('never re-adds a Disallow for a surface that now redirects into the app', () => {
    const rules = getRules(baseline);

    // W-19 (#4437) deleted /feed and /you*. Both now 307 to app.boardsesh.com,
    // and a crawler that is not allowed to fetch the URL never sees the 307 —
    // the dead URL would stay in the index forever.
    expect(toList(rules.disallow)).not.toEqual(expect.arrayContaining(['/feed']));
    expect(toList(rules.disallow)).not.toEqual(expect.arrayContaining(['/you']));
    expect(toList(rules.disallow)).not.toEqual(expect.arrayContaining(['/you/*']));
  });

  it('includes a sitemap URL', () => {
    const result = baseline;
    expect(result.sitemap).toBe('https://www.boardsesh.com/sitemap.xml');
  });

  it('carves out Googlebot-Image access to OG images and the board-render LCP image despite the blanket /api/ disallow', () => {
    const rules = getRules(baseline);

    // Each of these is fetched by a crawler as an image: the OG cards for the
    // setter/profile/playlist/session pages (buildVersionedOgImagePath emits
    // relative /api/og/... paths) and the climb page's LCP board render.
    expect(isPathCrawlable(rules, '/api/og/setter')).toBe(true);
    expect(isPathCrawlable(rules, '/api/og/profile/abc?v=2')).toBe(true);
    expect(isPathCrawlable(rules, '/api/internal/board-render?frames=p1')).toBe(true);

    // The carve-outs must stay carve-outs: the rest of /api/ is still closed.
    expect(isPathCrawlable(rules, '/api/internal/dev-metadata')).toBe(false);
    expect(isPathCrawlable(rules, '/api/v1/kilter/grades')).toBe(false);
  });

  it('keeps the surviving private surfaces closed and lets crawlers reach the deleted ones', () => {
    const rules = getRules(baseline);

    expect(isPathCrawlable(rules, '/auth/signin')).toBe(false);
    expect(isPathCrawlable(rules, '/settings')).toBe(false);

    // /feed and /you are deleted and redirect into the app. Googlebot has to be
    // allowed to fetch them to see the 307; a surviving Disallow would leave the
    // old URLs indexed forever.
    expect(isPathCrawlable(rules, '/feed')).toBe(true);
    expect(isPathCrawlable(rules, '/you')).toBe(true);
    expect(isPathCrawlable(rules, '/you/sessions')).toBe(true);

    expect(isPathCrawlable(rules, '/kilter/1/7/1,20/40/list')).toBe(true);
    expect(isPathCrawlable(rules, '/b/my-board/40/list')).toBe(true);
  });
});
