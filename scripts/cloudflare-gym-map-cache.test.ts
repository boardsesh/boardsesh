import { describe, expect, it } from 'vite-plus/test';
import {
  CACHE_RULE_DESCRIPTION,
  GYM_MAP_CACHE_EXPRESSION,
  OG_CACHE_EXPRESSION,
  PARTNER_IMAGES_CACHE_EXPRESSION,
  WS_HOSTNAME,
  ZONE_PLAN_RULE_QUOTAS,
  desiredCloudflareState,
} from '../infra/cloudflare/config';

const ogRule = desiredCloudflareState.cacheRules.find((rule) => rule.description === CACHE_RULE_DESCRIPTION);

describe('gym map snapshot edge cache (docs/data/gym-map-snapshot.md)', () => {
  it('caches only /gyms/map/ on the ws host, inside the og rule', () => {
    expect(GYM_MAP_CACHE_EXPRESSION).toBe(
      `(http.host eq "${WS_HOSTNAME}" and starts_with(http.request.uri.path, "/gyms/map/"))`,
    );
    expect(ogRule?.expression).toBe(
      `(${OG_CACHE_EXPRESSION} or ${PARTNER_IMAGES_CACHE_EXPRESSION} or ${GYM_MAP_CACHE_EXPRESSION})`,
    );
  });

  it('honours the origin: s-maxage at the edge, no-store and errors never cached', () => {
    expect(ogRule?.action_parameters).toEqual({
      cache: true,
      edge_ttl: { mode: 'bypass_by_default' },
      browser_ttl: { mode: 'respect_origin' },
    });
  });

  it('adds no cache rule, so the live dashboard rule still fits the Free plan', () => {
    expect(desiredCloudflareState.cacheRules.length).toBeLessThan(ZONE_PLAN_RULE_QUOTAS.free.cacheRules);
  });
});
