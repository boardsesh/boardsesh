import type { CacheRuleDesired } from './desired-state';

/** Keep this marker stable: the apply script finds the live rule by it. */
export const NEXT_STATIC_CACHE_RULE_DESCRIPTION =
  'boardsesh:next-static-edge-cache (managed by scripts/cloudflare-apply.ts)';

/** www's web app manifest. Next serves `packages/web/app/manifest.ts` here, the same for everyone. */
export const WEB_MANIFEST_PATH = '/manifest.webmanifest';

interface NextStaticCacheRuleOptions {
  /** Matches the hosts that serve `/_next/static/`. */
  buildAssetHosts: string;
  buildAssetPath: string;
  wwwHostname: string;
  rscRequestHeader: string;
}

/**
 * Edge-cache the public files Next serves: its hashed build assets, and www's
 * web app manifest.
 *
 * Cloudflare caches by file extension and `.webmanifest` is not on its list, so
 * the manifest needs a rule that names it. It shares this rule because the
 * declared rules and one live dashboard rule fill the ten slots of the Free plan.
 *
 * The origin sets both lifetimes: immutable for build assets, one day for the
 * manifest (packages/web/config/site-icon-headers.mjs). Next answers `RSC: 1`
 * for the manifest with a redirect under the same URL, so router requests stay
 * out of the cache.
 */
export function nextStaticCacheRule({
  buildAssetHosts,
  buildAssetPath,
  wwwHostname,
  rscRequestHeader,
}: NextStaticCacheRuleOptions): CacheRuleDesired {
  const webManifest =
    `http.host eq "${wwwHostname}" and http.request.uri.path eq "${WEB_MANIFEST_PATH}"` +
    ` and not (any(http.request.headers["${rscRequestHeader}"][*] != ""))`;
  return {
    description: NEXT_STATIC_CACHE_RULE_DESCRIPTION,
    expression:
      '(http.request.method in {"GET" "HEAD"}' +
      ` and ((${buildAssetHosts} and ${buildAssetPath}) or (${webManifest})))`,
    action: 'set_cache_settings',
    action_parameters: {
      cache: true,
      edge_ttl: {
        mode: 'bypass_by_default',
        status_code_ttl: [{ status_code_range: { from: 400, to: 599 }, value: -1 }],
      },
      browser_ttl: { mode: 'respect_origin' },
    },
    enabled: true,
  };
}
