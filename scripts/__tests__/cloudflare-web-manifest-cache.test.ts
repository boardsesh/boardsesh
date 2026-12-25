import { describe, expect, it } from 'vite-plus/test';
import {
  NEXT_STATIC_CACHE_RULE_DESCRIPTION,
  RSC_REQUEST_HEADER_NAME,
  WWW_HOSTNAME,
  ZONE_PLAN_RULE_QUOTAS,
  desiredCloudflareState,
} from '../../infra/cloudflare/config';
import { WEB_MANIFEST_PATH } from '../../infra/cloudflare/next-static-cache';
import { SITE_ICON_HEADER_RULES } from '../../packages/web/config/site-icon-headers.mjs';

const rulesNamingTheManifest = desiredCloudflareState.cacheRules.filter((rule) =>
  rule.expression.includes(WEB_MANIFEST_PATH),
);

describe('web app manifest edge cache (docs/operations/cloudflare.md)', () => {
  it('is on www only, by exact path, and never for a router request', () => {
    expect(rulesNamingTheManifest.map((rule) => rule.description)).toEqual([NEXT_STATIC_CACHE_RULE_DESCRIPTION]);
    expect(rulesNamingTheManifest[0].expression).toContain(
      `(http.host eq "${WWW_HOSTNAME}" and http.request.uri.path eq "/manifest.webmanifest"` +
        ' and not (any(http.request.headers["rsc"][*] != "")))',
    );
  });

  it('takes its lifetime from the header www sends, for the same requests', () => {
    expect(rulesNamingTheManifest[0].action_parameters).toMatchObject({
      cache: true,
      edge_ttl: { mode: 'bypass_by_default' },
      browser_ttl: { mode: 'respect_origin' },
    });
    // Without this header the rule would store nothing.
    expect(SITE_ICON_HEADER_RULES.filter((rule) => rule.source === WEB_MANIFEST_PATH)).toEqual([
      {
        source: WEB_MANIFEST_PATH,
        missing: [{ type: 'header', key: RSC_REQUEST_HEADER_NAME }],
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }],
      },
    ]);
  });

  it('adds no cache rule, so the live dashboard rule still fits the Free plan', () => {
    expect(desiredCloudflareState.cacheRules.length).toBeLessThan(ZONE_PLAN_RULE_QUOTAS.free.cacheRules);
  });
});
