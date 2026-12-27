import type { MetadataRoute } from 'next';
import { absoluteUrl } from '@/app/lib/seo/base-url';
import {
  BLOCKED_CRAWLER_TOKENS,
  withLocaleForms,
  CLAUDE_SEARCH_CRAWLER_TOKEN,
  CLAUDE_SEARCH_RESTRICTED_ROBOTS_PATHS,
  PERPLEXITY_SEARCH_CRAWLER_TOKEN,
  PERPLEXITY_SEARCH_RESTRICTED_ROBOTS_PATHS,
} from './lib/crawler-policy';

import { getRobotsSprayWalls } from './lib/seo/robots-spray-walls';

export const dynamic = 'force-dynamic';

// Catalogue aliases and canonical spray climbs share /b/. Only publish the
// restriction when every public spray exception fits in the same robots file.
async function applebotRules(allow: string[], disallow: string[]) {
  try {
    const walls = await getRobotsSprayWalls();
    const exceptions: string[] = [];
    let remaining = 400_000; // Leave room under 500 KiB for other groups and CDN directives.
    for (const { sprayWallSlug } of walls) {
      if (!/^[a-zA-Z0-9_-]+$/.test(sprayWallSlug)) {
        return [];
      }
      for (const path of withLocaleForms([`/b/${sprayWallSlug}/*/view/`])) {
        remaining -= path.length + 9;
        if (remaining < 0) {
          return [];
        }
        exceptions.push(path);
      }
    }
    return [
      {
        userAgent: 'Applebot',
        allow: [...allow, ...exceptions],
        disallow: [...disallow, ...withLocaleForms(['/b/*/*/view/'])],
      },
    ];
  } catch {
    return [];
  }
}

export default async function robots(): Promise<MetadataRoute.Robots> {
  const publicAllows = ['/', '/api/og/', '/api/internal/board-render'];
  const privateDisallows = ['/api/', '/auth/', '/settings'];
  return {
    rules: [
      {
        userAgent: '*',
        // robots.txt precedence is longest-path-match, not file order: these
        // two allow rules are more specific than the blanket `/api/` disallow
        // below, so they carve out Googlebot-Image access to the setter,
        // profile, playlist and session OG cards (buildVersionedOgImagePath
        // returns relative /api/og/... paths) and to /api/internal/board-render,
        // the climb page's LCP image. Climb OG cards use the absolute
        // https://ws.boardsesh.com/og/climb URL and never hit this rule.
        allow: publicAllows,
        // `/feed`, `/you` and `/you/*` came out with W-19 (#4437): those pages are
        // deleted and now 307 into the app. A surviving `Disallow` would stop
        // Googlebot fetching the URL at all, so it would never see the redirect
        // and the dead URL would stay indexed.
        disallow: privateDisallows,
      },
      {
        // A specific user-agent group replaces '*', rather than inheriting it.
        userAgent: CLAUDE_SEARCH_CRAWLER_TOKEN,
        allow: publicAllows,
        disallow: [...privateDisallows, ...CLAUDE_SEARCH_RESTRICTED_ROBOTS_PATHS],
      },
      {
        userAgent: PERPLEXITY_SEARCH_CRAWLER_TOKEN,
        allow: publicAllows,
        disallow: [
          ...privateDisallows,
          ...CLAUDE_SEARCH_RESTRICTED_ROBOTS_PATHS,
          ...PERPLEXITY_SEARCH_RESTRICTED_ROBOTS_PATHS,
        ],
      },
      {
        userAgent: [...BLOCKED_CRAWLER_TOKENS, 'Google-Extended'],
        disallow: '/',
      },
      ...(await applebotRules(publicAllows, privateDisallows)),
    ],
    sitemap: absoluteUrl('/sitemap.xml'),
  };
}
