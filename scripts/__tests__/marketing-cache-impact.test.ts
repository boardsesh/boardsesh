import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { MARKETING_ROUTES } from '../../packages/web/app/lib/marketing-page-cache';
import { changedMarketingTags, websiteSections } from '../marketing-cache-impact';
import { revalidateMarketingPages } from '../revalidate-marketing-pages';

function changed(...files: string[]) {
  return changedMarketingTags(files, () => {
    throw new Error('Unexpected catalog read');
  });
}

describe('marketing deployment scope', () => {
  it('leaves cached pages untouched during unrelated releases', () => {
    expect(
      changed(
        'packages/web/app/(site)/profile/[user_id]/page.tsx',
        'packages/mobile/app/index.tsx',
        'packages/web/app/(site)/developers/gym-mcp/page.tsx',
        'packages/web/app/gyms/new/page.tsx',
        'packages/backend/src/index.ts',
        'packages/web/app/components/home/__tests__/home.test.tsx',
      ),
    ).toEqual([]);
  });
  it('identifies all six translations of a changed renderer or imported child', () => {
    const about = MARKETING_ROUTES.filter((route) => route.path === '/about').map((route) => route.tag);
    expect(changed('packages/web/app/(site)/about/page.tsx')).toEqual(about);
    expect(changed('packages/web/app/about/about-content.tsx')).toEqual(about);
    expect(changed('packages/web/app/gyms/directory-page.tsx')).toEqual(
      MARKETING_ROUTES.filter((route) => route.group === 'gyms').map((route) => route.tag),
    );
  });
  it('traces the shared application layout, including its dynamic import', () => {
    expect(changed('packages/web/app/components/providers/application-document.tsx')).toEqual(
      MARKETING_ROUTES.filter(
        (route) => route.path !== '/' && !route.path.startsWith('/apps') && !route.path.startsWith('/compare/'),
      ).map((route) => route.tag),
    );
  });
  it('tracks shared marketing chrome across both homepage layouts and the guides', () => {
    expect(changed('packages/web/app/components/marketing/marketing-chrome.tsx')).toEqual(
      MARKETING_ROUTES.filter(
        (route) => route.path === '/' || route.path.startsWith('/apps') || route.path.startsWith('/compare/'),
      ).map((route) => route.tag),
    );
  });
  it('limits copy changes to the route and language that use them', () => {
    function previous(file: string) {
      const catalog = JSON.parse(readFileSync(file, 'utf8'));
      if (file.endsWith('marketing.json')) {
        catalog.about = {};
      } else {
        catalog.pages.kilter = {};
      }
      return JSON.stringify(catalog);
    }
    expect(
      changedMarketingTags(
        ['packages/shared/i18n/locales/fr/marketing.json', 'packages/shared/i18n/locales/en-US/appGuides.json'],
        previous,
      ),
    ).toEqual(['marketing-en-US-apps-kilter', 'marketing-fr-about']);
  });
  it('leaves every page alone when only the video rules change', () => {
    const affected = changedMarketingTags(['packages/shared/i18n/locales/de/marketing.json'], (file) => {
      const catalog = JSON.parse(readFileSync(file, 'utf8'));
      catalog.videoRules = {};
      catalog.metadata.videoRules = {};
      return JSON.stringify(catalog);
    });
    expect(affected).toEqual([]);
  });
  it('tracks shared gym labels and home support links without invalidating unrelated languages', () => {
    const affected = changedMarketingTags(
      ['packages/shared/i18n/locales/es/gyms.json', 'packages/shared/i18n/locales/it/marketing.json'],
      (file) => {
        const catalog = JSON.parse(readFileSync(file, 'utf8'));
        if (file.endsWith('gyms.json')) {
          catalog.facets = {};
        } else {
          catalog.support = {};
        }
        return JSON.stringify(catalog);
      },
    );
    expect(affected).toEqual([
      'marketing-es-home',
      'marketing-es-gyms',
      'marketing-es-gyms-kilter',
      'marketing-es-gyms-moonboard',
      'marketing-es-gyms-tension',
      'marketing-it-home',
    ]);
  });
  it('maps every current website copy section to its consuming routes', () => {
    const catalog = JSON.parse(readFileSync('packages/shared/i18n/locales/en-US/website.json', 'utf8'));
    expect(new Set([...websiteSections.values()].flat())).toEqual(new Set(Object.keys(catalog)));
  });
  it.each([
    ['sprayDirectory', ['spraywalls-find']],
    ['buildPlans', ['home']],
    ['boardsTitle', ['boards']],
    ['membersTitle', ['for-gyms']],
    ['boardAppGuideLink', ['bring-your-logbook', 'boards']],
    ['claimGym', ['home', 'for-gyms']],
    ['sprayRoute', ['home', 'for-gyms', 'boards', 'spraywalls-find']],
    ['compatibility', ['for-gyms', 'spraywalls-find']],
  ] as const)('refreshes only the consumers of website.%s in one language', (section, slugs) => {
    const tags = changedMarketingTags(['packages/shared/i18n/locales/fr/website.json'], (file) => {
      const prior = JSON.parse(readFileSync(file, 'utf8'));
      delete prior[section];
      return JSON.stringify(prior);
    });
    expect(tags).toEqual(slugs.map((slug) => 'marketing-fr-' + slug));
  });
  it('ignores mobile-only copy and unchanged catalog formatting', () => {
    expect(
      changedMarketingTags(['packages/shared/i18n/locales/it/common.json'], (file) => {
        const catalog = JSON.parse(readFileSync(file, 'utf8'));
        catalog.mobile = {};
        return JSON.stringify(catalog);
      }),
    ).toEqual([]);
  });
  it('compares the live web release and invalidates only after a successful smoke', () => {
    const workflow = readFileSync('.github/workflows/production-deploy.yml', 'utf8');
    expect(workflow).toContain(
      'LIVE_WEB_RELEASE: ${{ steps.retained-compatibility.outputs.verified_previous_release }}',
    );
    expect(workflow).toContain('marketing_tags: ${{ steps.marketing-impact.outputs.tags }}');
    expect(workflow).toContain('MARKETING_REVALIDATE_SECRET: ${{ secrets.MARKETING_REVALIDATE_SECRET }}');
    const invalidation = workflow.indexOf('run: node scripts/revalidate-marketing-pages.ts');
    expect(invalidation).toBeGreaterThan(workflow.indexOf('Post-deploy smoke against the Railway web origin'));
    expect(invalidation).toBeLessThan(workflow.indexOf('run: node scripts/warm-marketing-pages.ts'));
    expect(workflow.slice(workflow.indexOf('Invalidate changed marketing documents'), invalidation)).toContain(
      "steps.railway-smoke.outcome == 'success'",
    );
  });
});

describe('production marketing invalidation', () => {
  it('deduplicates registered tags and refuses redirects', async () => {
    const send = vi.fn(async () => new Response(null, { status: 204 }));
    await revalidateMarketingPages('["marketing-fr-about","marketing-fr-about"]', 'test', send);
    expect(send).toHaveBeenCalledWith(
      'https://www.boardsesh.com/api/internal/revalidate-marketing',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
        body: '{"tags":["marketing-fr-about"]}',
      }),
    );
  });
  it('sends no invalidation for unrelated deploys, invalid tags, or missing credentials', async () => {
    const send = vi.fn();
    await revalidateMarketingPages('[]', '', send);
    await expect(revalidateMarketingPages('["marketing-fr-about"]', '', send)).rejects.toThrow(/Missing/);
    await expect(revalidateMarketingPages('["climb-example"]', 'test', send)).rejects.toThrow(/Invalid/);
    expect(send).not.toHaveBeenCalled();
  });
  it('requires the endpoint to confirm successful invalidation', async () => {
    await expect(
      revalidateMarketingPages('["marketing-fr-about"]', 'test', async () => new Response('no', { status: 502 })),
    ).rejects.toThrow(/502/);
  });
});
