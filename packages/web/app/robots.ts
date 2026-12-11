import type { MetadataRoute } from 'next';
import { absoluteUrl } from '@/app/lib/seo/base-url';
import {
  BLOCKED_CRAWLER_TOKENS,
  CLAUDE_SEARCH_CRAWLER_TOKEN,
  CLAUDE_SEARCH_RESTRICTED_ROBOTS_PATHS,
} from './lib/crawler-policy';

export default function robots(): MetadataRoute.Robots {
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
        userAgent: [...BLOCKED_CRAWLER_TOKENS, 'Google-Extended'],
        disallow: '/',
      },
    ],
    sitemap: absoluteUrl('/sitemap.xml'),
  };
}
