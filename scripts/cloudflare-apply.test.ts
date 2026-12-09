/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { diffR2Bucket, r2CorsHasUnmanagedRules } from '../infra/cloudflare/plan';
import { API_HOSTNAME as BACKEND_API_HOSTNAME } from '../packages/backend/src/handlers/api-host';
import { CloudflareApiRequestError, isAuthorizationError } from './cloudflare-apply';
import {
  API_HOSTNAME,
  API_RAILWAY_CNAME_TARGET,
  API_RAILWAY_VERIFY_HOSTNAME,
  API_RAILWAY_VERIFY_VALUE,
  APEX_HOSTNAME,
  DOCS_HOSTNAME,
  APEX_ORIGINLESS_ADDRESS,
  APEX_REDIRECT_RULE_DESCRIPTION,
  ASSETS_CACHE_RULE_DESCRIPTION,
  NEXT_STATIC_REQUEST_HEADER_RULE_DESCRIPTION,
  NEXT_STATIC_CACHE_RULE_DESCRIPTION,
  ASSETS_HOSTNAME,
  ASSETS_STAGING_HOSTNAME,
  SNAPSHOTS_HOSTNAME,
  OTA_ASSETS_HOSTNAME,
  OTA_ASSETS_CACHE_RULE_DESCRIPTION,
  OTA_ASSETS_COMPRESSION_RULE_DESCRIPTION,
  NEXT_STATIC_COMPRESSION_RULE_DESCRIPTION,
  NEXT_STATIC_COMPRESSION_EXPRESSION,
  COMPRESSION_RULE_PHASE,
  CONFIGURATION_RULE_PHASE,
  MARKETING_EMAIL_RULE_DESCRIPTION,
  CACHE_RULE_PHASE,
  USER_EXPORT_LIFECYCLE_RULE,
  desiredR2Buckets,
  BACKEND_BOARD_RENDER_CACHE_RULE_DESCRIPTION,
  BOARD_CONTENT_CHALLENGE_RULE_DESCRIPTION,
  BOARD_RENDER_CACHE_RULE_DESCRIPTION,
  AUTOMATION_DEFAULT_DENY_RULE_DESCRIPTION,
  CACHE_RULE_DESCRIPTION,
  CRAWLER_ALLOW_RULE_DESCRIPTION,
  CLAUDE_SEARCH_RESTRICTED_EXPRESSION,
  PERPLEXITY_PUBLIC_GUIDES_RULE_DESCRIPTION,
  CRAWLER_ALLOW_TOKENS,
  CRAWLER_BLOCK_RULE_DESCRIPTION,
  CRAWLER_BLOCK_TOKENS,
  CLIMB_VIEW_PATH_SEGMENT,
  CLIMB_VIEW_RATE_LIMIT_RULE_DESCRIPTION,
  DR_PRIMARY_CNAME_TARGET,
  DR_PRIMARY_HOSTNAME,
  DYNAMIC_REDIRECT_RULE_PHASE,
  LIST_PAGE_PATH_SUFFIX,
  OBSERVE_COUNTRY_HEADER_EXPRESSION,
  OBSERVE_COUNTRY_HEADER_NAME,
  OBSERVE_COUNTRY_HEADER_RULE_DESCRIPTION,
  RATE_LIMIT_RULE_PHASE,
  REQUEST_HEADER_RULE_PHASE,
  RSC_QUERY_PARAM,
  RSC_REQUEST_HEADER_NAME,
  SESSION_COOKIE_NAME_SUBSTRING,
  FIRST_PARTY_SESSION_COOKIE_NAME_SUBSTRINGS,
  WWW_API_PATH_PREFIX,
  BOARD_RENDER_CACHE_EXPRESSION,
  SPRAY_WALL_CAPABILITY_QUERY,
  BOARD_INVITE_QUERY,
  WWW_HOSTNAME,
  WWW_HTML_CACHE_EXCLUDED_BOARDS,
  WWW_HTML_CACHE_LOCALE_PREFIXES,
  WWW_HTML_CACHE_ROOT_SEGMENTS,
  WWW_HTML_CACHE_RULE_DESCRIPTION,
  WWW_MARKETING_HTML_CACHE_RULE_DESCRIPTION,
  LEGACY_PARTNER_IMAGES_CACHE_RULE_DESCRIPTION,
  OG_CACHE_EXPRESSION,
  PARTNER_IMAGES_CACHE_EXPRESSION,
  WWW_MARKETING_HTML_CACHE_EXPRESSION,
  WWW_RAILWAY_CNAME_TARGET,
  WS_HOSTNAME,
  UPDATES_HOSTNAME,
  buildWwwHtmlCachePathPrefixes,
  desiredCloudflareState,
  CLOUDFLARE_WORKER_EGRESS_ADDRESS,
  CLOUDFLARE_ZONE_PLAN,
  MINIMUM_PLAN_BY_RULE,
  PARTNER_API_FLOOD_EXEMPT_ADDRESSES,
  PARTNER_API_FLOOD_EXEMPT_WORKER_ZONES,
  buildPartnerApiFloodExemptExpression,
  partnerApiFloodExemptRules,
  zonePlanAllows,
  PARTNER_API_FLOOD_EXEMPT_RULE_DESCRIPTION,
  PARTNER_API_FLOOD_RATE_LIMIT_RULE_DESCRIPTION,
  PARTNER_API_FLOOD_REQUESTS_PER_MINUTE,
  WAF_RULE_PHASE,
  ZONE_PLANS,
  ZONE_PLAN_RULE_QUOTAS,
  declaredCloudflareState,
  resolveCloudflareStateForPlan,
  withheldCloudflareRules,
} from '../infra/cloudflare/config';
import { isBlockedCrawler } from '../packages/web/app/lib/crawler-policy';
import type {
  DnsRecordDesired,
  FullyManagedDnsRecordDesired,
  R2BucketDesired,
  R2Cors,
  R2LifecycleRule,
  CloudflareDesiredState,
  PlanGatedRuleDescription,
  WithheldCloudflareRule,
  ZonePlan,
} from '../infra/cloudflare/config';
import {
  MANAGED_RULE_PHASES,
  buildPlan,
  cacheRuleMatches,
  checkZonePlan,
  ruleQuotaProblems,
  diffCacheRule,
  diffManagedRules,
  diffDnsRecord,
  diffSslMode,
  jsonEqual,
  resolveRulePhase,
  upsertCacheRule,
} from '../infra/cloudflare/plan';
import type { LiveDnsRecord, LiveState, ManagedRulePhase, RulesetRule } from '../infra/cloudflare/plan';
import {
  MANAGED_DNS_RECORD_TYPES,
  SHARED_TOKEN_SCOPES,
  TOKEN_SCOPES,
  fullyManagedDnsBody,
  parseArgs,
  runCloudflareApply,
  selectManagedDnsRecord,
} from './cloudflare-apply';

const desired = desiredCloudflareState;

function requiredDnsRecord(name: string): DnsRecordDesired {
  const record = desired.dnsRecords.find((candidate) => candidate.name === name);
  if (!record) {
    throw new Error(`Expected ${name} in desired Cloudflare DNS state`);
  }
  return record;
}

function requiredFullyManagedDnsRecord(name: string): FullyManagedDnsRecordDesired {
  const record = requiredDnsRecord(name);
  if (record.management !== 'full') {
    throw new Error(`Expected ${name} to be fully managed`);
  }
  return record;
}

const wsDnsRecord = requiredDnsRecord(WS_HOSTNAME);
// Historical DNS fixture still exercises generic DNS convergence.
const ASSETS_CNAME_TARGET = 'boardsesh-static-assets.t3.tigrisbucket.io';
const assetsDnsRecord: FullyManagedDnsRecordDesired = {
  management: 'full',
  name: ASSETS_HOSTNAME,
  type: 'CNAME',
  content: ASSETS_CNAME_TARGET,
  ttl: 1,
  proxied: false,
  settings: { flatten_cname: false },
};
const wwwDnsRecord = requiredFullyManagedDnsRecord(WWW_HOSTNAME);
const docsDnsRecord = requiredFullyManagedDnsRecord(DOCS_HOSTNAME);
const apexDnsRecord = requiredFullyManagedDnsRecord(APEX_HOSTNAME);
const apiDnsRecord = requiredFullyManagedDnsRecord(API_HOSTNAME);
const apiVerifyDnsRecord = requiredFullyManagedDnsRecord(API_RAILWAY_VERIFY_HOSTNAME);
const drPrimaryDnsRecord = requiredFullyManagedDnsRecord(DR_PRIMARY_HOSTNAME);
/** The og cache rule — the one the pre-existing cases in this file were written against. */
const ogCacheRule = desired.cacheRules[0];

function liveDnsRecord(overrides: Partial<LiveDnsRecord> = {}): LiveDnsRecord {
  return {
    id: 'dns-record-id',
    name: wsDnsRecord.name,
    type: 'CNAME',
    content: 'boardsesh-backend.up.railway.app',
    ttl: 1,
    proxied: true,
    ...overrides,
  };
}

/** www as Cloudflare returns it once converged: a proxied CNAME to the Railway web service (#4655). */
function liveWwwDnsRecord(overrides: Partial<LiveDnsRecord> = {}): LiveDnsRecord {
  return {
    id: 'www-dns-record-id',
    name: WWW_HOSTNAME,
    type: wwwDnsRecord.type,
    content: wwwDnsRecord.content,
    ttl: wwwDnsRecord.ttl,
    proxied: wwwDnsRecord.proxied,
    ...overrides,
  };
}

/** The docs Pages domain once its proxied CNAME is converged. */
function liveDocsDnsRecord(overrides: Partial<LiveDnsRecord> = {}): LiveDnsRecord {
  return {
    id: 'docs-dns-record-id',
    name: DOCS_HOSTNAME,
    type: docsDnsRecord.type,
    content: docsDnsRecord.content,
    ttl: docsDnsRecord.ttl,
    proxied: docsDnsRecord.proxied,
    ...overrides,
  };
}

/** Railway's ownership proof as Cloudflare returns it: the value wrapped in double quotes. */
function liveApiVerifyDnsRecord(overrides: Partial<LiveDnsRecord> = {}): LiveDnsRecord {
  return {
    id: 'api-verify-dns-record-id',
    name: API_RAILWAY_VERIFY_HOSTNAME,
    type: 'TXT',
    content: `"${API_RAILWAY_VERIFY_VALUE}"`,
    ttl: 1,
    proxied: false,
    ...overrides,
  };
}

function liveApiDnsRecord(overrides: Partial<LiveDnsRecord> = {}): LiveDnsRecord {
  return {
    id: 'api-dns-record-id',
    name: API_HOSTNAME,
    type: apiDnsRecord.type,
    content: apiDnsRecord.content,
    ttl: apiDnsRecord.ttl,
    proxied: apiDnsRecord.proxied,
    ...overrides,
  };
}

/** The apex once converged: the same A record, now proxied and originless. */
function liveApexDnsRecord(overrides: Partial<LiveDnsRecord> = {}): LiveDnsRecord {
  return {
    id: 'apex-dns-record-id',
    name: APEX_HOSTNAME,
    type: apexDnsRecord.type,
    content: apexDnsRecord.content,
    ttl: apexDnsRecord.ttl,
    proxied: apexDnsRecord.proxied,
    ...overrides,
  };
}

/** The apex as it stands BEFORE this change: a DNS-only A record to Vercel. */
function liveVercelApexDnsRecord(): LiveDnsRecord {
  return liveApexDnsRecord({ type: 'A', content: '76.76.21.21', proxied: false });
}

function liveAssetsDnsRecord(overrides: Partial<LiveDnsRecord> = {}): LiveDnsRecord {
  return {
    id: 'assets-dns-record-id',
    name: assetsDnsRecord.name,
    type: assetsDnsRecord.type,
    content: assetsDnsRecord.content,
    ttl: assetsDnsRecord.ttl,
    proxied: assetsDnsRecord.proxied,
    settings: assetsDnsRecord.settings,
    ...overrides,
  };
}

function liveDrPrimaryDnsRecord(overrides: Partial<LiveDnsRecord> = {}): LiveDnsRecord {
  return {
    id: 'dr-primary-dns-record-id',
    name: drPrimaryDnsRecord.name,
    type: drPrimaryDnsRecord.type,
    content: drPrimaryDnsRecord.content,
    ttl: drPrimaryDnsRecord.ttl,
    proxied: drPrimaryDnsRecord.proxied,
    settings: drPrimaryDnsRecord.settings,
    ...overrides,
  };
}

/** A live cache rule that matches the desired rule (plus Cloudflare's read-only fields). */
function matchingLiveCacheRule(): RulesetRule {
  return {
    id: 'our-rule-id',
    version: '3',
    last_updated: '2026-07-20T00:00:00Z',
    ref: 'our-rule-ref',
    description: ogCacheRule.description,
    expression: ogCacheRule.expression,
    action: ogCacheRule.action,
    action_parameters: {
      cache: true,
      edge_ttl: { mode: 'bypass_by_default' },
      browser_ttl: { mode: 'respect_origin' },
    },
    enabled: true,
  };
}

/** A foreign rule this tool must never disturb. */
function foreignRule(id: string): RulesetRule {
  return {
    id,
    version: '1',
    last_updated: '2026-01-01T00:00:00Z',
    ref: `${id}-ref`,
    description: `some other rule ${id}`,
    expression: '(http.request.uri.path eq "/graphql")',
    action: 'set_cache_settings',
    action_parameters: { cache: false },
    enabled: true,
  };
}

/** Live copies of every managed rule, matching desired (plus Cloudflare's read-only fields). */
function matchingLiveRules(
  desiredRules: readonly {
    description: string;
    expression: string;
    action: string;
    action_parameters?: unknown;
    // Carried through so a rate-limit rule can be "in sync" in a fixture at all:
    // its threshold lives here, and cacheRuleMatches compares it.
    ratelimit?: unknown;
  }[],
): RulesetRule[] {
  return desiredRules.map((rule, index) => ({
    id: `our-rule-id-${index}`,
    version: '3',
    last_updated: '2026-07-20T00:00:00Z',
    ref: `our-rule-ref-${index}`,
    description: rule.description,
    expression: rule.expression,
    action: rule.action,
    action_parameters: rule.action_parameters,
    ratelimit: rule.ratelimit,
    enabled: true,
  }));
}

/**
 * Live rules for every REGISTERED phase, keyed off MANAGED_RULE_PHASES rather
 * than a literal per phase. A phase added to the registry without a fixture here
 * would otherwise leave its key missing and every buildPlan test reading
 * `undefined` for it.
 */
function rulesForEveryPhase(
  select: (phase: (typeof MANAGED_RULE_PHASES)[number]) => RulesetRule[],
): LiveState['rules'] {
  return Object.fromEntries(MANAGED_RULE_PHASES.map((phase) => [phase.resource, select(phase)])) as LiveState['rules'];
}

/** Every managed rule present and matching. */
function inSyncRules(): LiveState['rules'] {
  return rulesForEveryPhase((phase) => matchingLiveRules([...phase.selectDesired(desired)]));
}

/** No rules anywhere — a zone that has never carried any of our phases. */
function emptyRules(): LiveState['rules'] {
  return rulesForEveryPhase(() => []);
}

function inSyncDnsRecords(): LiveState['dnsRecords'] {
  return {
    [wsDnsRecord.name]: liveDnsRecord(),
    [assetsDnsRecord.name]: liveAssetsDnsRecord(),
    [wwwDnsRecord.name]: liveWwwDnsRecord(),
    [docsDnsRecord.name]: liveDocsDnsRecord(),
    [apiDnsRecord.name]: liveApiDnsRecord(),
    [apiVerifyDnsRecord.name]: liveApiVerifyDnsRecord(),
    [apexDnsRecord.name]: liveApexDnsRecord(),
    [drPrimaryDnsRecord.name]: liveDrPrimaryDnsRecord(),
  };
}

function inSyncLiveState(): LiveState {
  return {
    dnsRecords: inSyncDnsRecords(),
    rules: inSyncRules(),
    sslMode: 'strict',
    flattenAllCnames: false,
  };
}

describe('parseArgs', () => {
  it('defaults to dry-run (apply=false)', () => {
    expect(parseArgs([])).toEqual({ apply: false, allowZoneSsl: false, help: false });
  });

  it('reads --apply, --allow-zone-ssl, --help and ignores the -- separator', () => {
    expect(parseArgs(['--', '--apply', '--allow-zone-ssl'])).toEqual({
      apply: true,
      allowZoneSsl: true,
      help: false,
    });
    expect(parseArgs(['--help']).help).toBe(true);
    expect(parseArgs(['-h']).help).toBe(true);
  });

  it('lets a later --dry-run override an earlier --apply', () => {
    expect(parseArgs(['--apply', '--dry-run']).apply).toBe(false);
  });
});

describe('diffDnsRecord', () => {
  it('is a no-op when the record is already proxied', () => {
    expect(diffDnsRecord(wsDnsRecord, liveDnsRecord({ proxied: true }))).toBeNull();
  });

  it('plans a proxied flip when the record is grey-clouded', () => {
    const change = diffDnsRecord(wsDnsRecord, liveDnsRecord({ proxied: false }));
    expect(change).not.toBeNull();
    expect(change?.resource).toBe('dns');
    expect(change?.dnsName).toBe(WS_HOSTNAME);
    expect(change?.summary).toContain('proxied false → true');
  });

  it('does not take ownership of the existing ws record target, type, or TTL', () => {
    expect(
      diffDnsRecord(wsDnsRecord, liveDnsRecord({ type: 'A', content: '203.0.113.10', ttl: 300, proxied: true })),
    ).toBeNull();
  });

  it('fails closed when the proxy-only ws record is missing', () => {
    expect(() => diffDnsRecord(wsDnsRecord, null)).toThrow('proxy-only managed');
  });

  it('plans creation of the fully managed assets record when it is missing', () => {
    const change = diffDnsRecord(assetsDnsRecord, null);
    expect(change).toMatchObject({
      resource: 'dns',
      dnsName: ASSETS_HOSTNAME,
      summary: expect.stringContaining('missing — will create'),
    });
    expect(change?.detail).toContain(ASSETS_CNAME_TARGET);
    expect(change?.detail).toContain('ttl automatic');
    expect(change?.detail).toContain('proxied false');
    expect(change?.detail).toContain('CNAME flattening disabled');
  });

  it('is a no-op when every owned assets field matches', () => {
    expect(diffDnsRecord(assetsDnsRecord, liveAssetsDnsRecord())).toBeNull();
  });

  it('plans correction of every owned assets field when it drifts', () => {
    const change = diffDnsRecord(
      assetsDnsRecord,
      liveAssetsDnsRecord({ type: 'A', content: 'old.example.com', ttl: 300, proxied: true }),
    );
    expect(change?.summary).toContain('managed fields differ — will update');
    expect(change?.detail).toContain('type A → CNAME');
    expect(change?.detail).toContain(`content old.example.com → ${ASSETS_CNAME_TARGET}`);
    expect(change?.detail).toContain('ttl 300 → automatic');
    expect(change?.detail).toContain('proxied true → false');
  });

  it('plans disabling per-record CNAME flattening when it drifts', () => {
    const change = diffDnsRecord(assetsDnsRecord, liveAssetsDnsRecord({ settings: { flatten_cname: true } }));

    expect(change?.detail).toContain('flatten_cname true → false');
  });

  it('reports explicit desired TTLs without calling them automatic', () => {
    const explicitTtl = { ...assetsDnsRecord, ttl: 300 };
    const change = diffDnsRecord(explicitTtl, liveAssetsDnsRecord({ ttl: 1 }));

    expect(change?.detail).toContain('ttl automatic → 300');
  });
});

describe('diffSslMode (SSL weaker warning)', () => {
  it('is a no-op when already strict', () => {
    expect(diffSslMode('strict', 'strict', false)).toBeNull();
  });

  it('blocks the change when the live mode is weaker and --allow-zone-ssl is absent', () => {
    const change = diffSslMode('strict', 'full', false);
    expect(change).not.toBeNull();
    expect(change?.resource).toBe('ssl');
    expect(change?.blocked).toBe(true);
    expect(change?.summary).toContain('weaker');
  });

  it('unblocks the change when --allow-zone-ssl is given', () => {
    const change = diffSslMode('strict', 'flexible', true);
    expect(change?.blocked).toBe(false);
    expect(change?.detail).toContain('--allow-zone-ssl given');
  });

  it('flags every weaker mode (off/flexible/full)', () => {
    for (const weaker of ['off', 'flexible', 'full']) {
      expect(diffSslMode('strict', weaker, false)?.blocked).toBe(true);
    }
  });
});

describe('upsertCacheRule (foreign-rule preservation)', () => {
  it('appends our rule when the phase has none, leaving foreign rules first and untouched', () => {
    const foreignA = foreignRule('foreign-a');
    const foreignB = foreignRule('foreign-b');
    const { rules, changed } = upsertCacheRule([foreignA, foreignB], ogCacheRule);

    expect(changed).toBe(true);
    expect(rules).toHaveLength(3);
    // Foreign rules preserved verbatim, in order, at the front.
    expect(rules[0]).toBe(foreignA);
    expect(rules[1]).toBe(foreignB);
    // Our rule appended last, carrying the marker.
    expect(rules[2].description).toBe(CACHE_RULE_DESCRIPTION);
    expect(rules[2].id).toBeUndefined();
  });

  it('is a no-op when our rule already matches', () => {
    const existing = [foreignRule('foreign-a'), matchingLiveCacheRule()];
    const { rules, changed } = upsertCacheRule(existing, ogCacheRule);
    expect(changed).toBe(false);
    expect(rules).toBe(existing);
  });

  it('updates our rule in place — keeping its id and position — when it drifts, without touching foreign rules', () => {
    const foreignA = foreignRule('foreign-a');
    const staleOurs: RulesetRule = { ...matchingLiveCacheRule(), expression: '(http.host eq "stale")' };
    const foreignB = foreignRule('foreign-b');

    const { rules, changed } = upsertCacheRule([foreignA, staleOurs, foreignB], ogCacheRule);

    expect(changed).toBe(true);
    expect(rules).toHaveLength(3);
    // Our rule stays at index 1, keeps its Cloudflare-assigned id, gets the desired expression.
    expect(rules[1].id).toBe('our-rule-id');
    expect(rules[1].expression).toBe(ogCacheRule.expression);
    expect(rules[1].action_parameters).toEqual({
      cache: true,
      edge_ttl: { mode: 'bypass_by_default' },
      browser_ttl: { mode: 'respect_origin' },
    });
    // Foreign rules untouched (same references, same order).
    expect(rules[0]).toBe(foreignA);
    expect(rules[2]).toBe(foreignB);
  });
});

describe('cacheRuleMatches', () => {
  it('treats a missing enabled field as enabled', () => {
    const withoutEnabled: RulesetRule = { ...matchingLiveCacheRule() };
    delete withoutEnabled.enabled;
    expect(cacheRuleMatches(withoutEnabled, ogCacheRule)).toBe(true);
  });

  it('detects an action_parameters difference', () => {
    const drifted: RulesetRule = { ...matchingLiveCacheRule(), action_parameters: { cache: false } };
    expect(cacheRuleMatches(drifted, ogCacheRule)).toBe(false);
  });
});

describe('diffCacheRule', () => {
  it('is a no-op when our rule already matches', () => {
    expect(diffCacheRule([matchingLiveCacheRule()], ogCacheRule)).toBeNull();
  });

  it('reports a create when our rule is absent', () => {
    const change = diffCacheRule([foreignRule('foreign-a')], ogCacheRule);
    expect(change?.summary).toContain('missing');
    expect(change?.detail).toContain('1 other rule');
  });
});

describe('buildPlan', () => {
  it('returns no changes when the live zone already matches desired (no drift)', () => {
    expect(buildPlan(desired, inSyncLiveState(), { allowZoneSsl: false })).toEqual([]);
  });

  it('collects every drift (dns + cache + ssl) into one plan', () => {
    const drifted: LiveState = {
      ...inSyncLiveState(),
      dnsRecords: { ...inSyncDnsRecords(), [wsDnsRecord.name]: liveDnsRecord({ proxied: false }) },
      rules: { ...inSyncRules(), 'cache-rule': [foreignRule('foreign-a')] },
      sslMode: 'full',
    };
    const changes = buildPlan(desired, drifted, { allowZoneSsl: false });
    // Cutover-safe order: the proxied flip is planned last, after SSL + the rules.
    // EVERY cache rule is missing (the phase holds only a foreign rule), and the
    // WAF phase is already in sync, so it contributes nothing. Derived from the
    // declared rules rather than a literal count, so adding a cache rule does not
    // silently narrow what this asserts about the ORDER.
    expect(changes.map((change) => change.resource)).toEqual([
      'ssl',
      ...desired.cacheRules.map(() => 'cache-rule'),
      'dns',
    ]);
    // The SSL change is blocked without the opt-in flag, but still reported as drift.
    expect(changes.find((change) => change.resource === 'ssl')?.blocked).toBe(true);
    // And the proxied flip is held back while the required SSL change is blocked —
    // orange-clouding with weak SSL would redirect-loop every host on the record.
    const dnsChange = changes.find((change) => change.resource === 'dns');
    expect(dnsChange?.blocked).toBe(true);
    expect(dnsChange?.detail).toContain('Held back');
  });

  it('does not hold back the proxied flip when SSL is already compliant', () => {
    const drifted: LiveState = {
      ...inSyncLiveState(),
      dnsRecords: { ...inSyncDnsRecords(), [wsDnsRecord.name]: liveDnsRecord({ proxied: false }) },
      rules: emptyRules(),
    };
    const changes = buildPlan(desired, drifted, { allowZoneSsl: false });
    const dnsChange = changes.find((change) => change.resource === 'dns');
    expect(dnsChange?.blocked).toBeUndefined();
  });

  // The first apply after this record is declared is a create, and the DR standby
  // cannot verify a certificate for a name that does not resolve -- so the create
  // must be planned, and must not be held back behind the zone-wide SSL change the
  // way a proxied record is.
  it('creates the DR primary record when the zone does not have it yet', () => {
    const drifted: LiveState = {
      ...inSyncLiveState(),
      dnsRecords: { ...inSyncDnsRecords(), [drPrimaryDnsRecord.name]: null },
      sslMode: 'full',
    };
    const changes = buildPlan(desired, drifted, { allowZoneSsl: false });
    const dnsChanges = changes.filter((change) => change.resource === 'dns');

    expect(dnsChanges.map((change) => change.dnsName)).toEqual([DR_PRIMARY_HOSTNAME]);
    expect(dnsChanges[0]?.blocked).toBeUndefined();
    expect(dnsChanges[0]?.summary).toContain('missing — will create');
    // What the apply would actually create, read off the plan rather than off the
    // constant it was built from. Orange-clouding this record would break
    // replication outright: Cloudflare's proxy carries neither raw TCP nor a
    // non-HTTP port.
    expect(dnsChanges[0]?.detail).toContain(`CNAME ${DR_PRIMARY_HOSTNAME} → ${DR_PRIMARY_CNAME_TARGET}`);
    expect(dnsChanges[0]?.detail).toContain('proxied false');
    expect(dnsChanges[0]?.detail).toContain('CNAME flattening disabled');
  });

  it('plans multiple DNS records independently and does not SSL-block a DNS-only create', () => {
    const drifted: LiveState = {
      ...inSyncLiveState(),
      dnsRecords: {
        ...inSyncDnsRecords(),
        [wsDnsRecord.name]: liveDnsRecord({ proxied: false }),
        [drPrimaryDnsRecord.name]: null,
      },
      sslMode: 'full',
    };
    const changes = buildPlan(desired, drifted, { allowZoneSsl: false });
    const dnsChanges = changes.filter((change) => change.resource === 'dns');

    expect(dnsChanges.map((change) => change.dnsName)).toEqual([WS_HOSTNAME, DR_PRIMARY_HOSTNAME]);
    expect(dnsChanges.find((change) => change.dnsName === WS_HOSTNAME)?.blocked).toBe(true);
    expect(dnsChanges.find((change) => change.dnsName === DR_PRIMARY_HOSTNAME)?.blocked).toBeUndefined();
  });

  it('fails closed when zone-wide flattening would hide the Tigris verification CNAME', () => {
    const flattenedZone: LiveState = { ...inSyncLiveState(), flattenAllCnames: true };

    expect(() => buildPlan(desired, flattenedZone, { allowZoneSsl: false })).toThrow('Disable "Flatten all CNAMEs"');
  });
});

describe('pgdr.boardsesh.com desired state', () => {
  it('declares the exact DNS-only CNAME to the Railway TCP proxy', () => {
    expect(drPrimaryDnsRecord).toEqual({
      management: 'full',
      name: 'pgdr.boardsesh.com',
      type: 'CNAME',
      content: 'iriguchi.proxy.rlwy.net',
      ttl: 1,
      proxied: false,
      settings: {
        flatten_cname: false,
      },
    });
  });
});

describe('assets.boardsesh.com routing and historical generic DNS fixture', () => {
  it('leaves live asset DNS to R2 even if the legacy record drifts', () => {
    expect(desired.dnsRecords.some((record) => record.name === ASSETS_HOSTNAME)).toBe(false);
    const drifted = {
      ...inSyncLiveState(),
      dnsRecords: {
        ...inSyncDnsRecords(),
        [ASSETS_HOSTNAME]: liveAssetsDnsRecord({ content: 'old.example.com', proxied: false }),
      },
    };
    expect(
      buildPlan(desired, drifted, { allowZoneSsl: false }).some(
        (change) => change.resource === 'dns' && change.dnsName === ASSETS_HOSTNAME,
      ),
    ).toBe(false);
  });
  it('retains the DNS-only Tigris generic convergence fixture with automatic TTL', () => {
    expect(assetsDnsRecord).toEqual({
      management: 'full',
      name: 'assets.boardsesh.com',
      type: 'CNAME',
      content: 'boardsesh-static-assets.t3.tigrisbucket.io',
      ttl: 1,
      proxied: false,
      settings: {
        flatten_cname: false,
      },
    });
  });

  it('writes the complete Cloudflare create/update body including the anti-flattening guard', () => {
    expect(fullyManagedDnsBody(assetsDnsRecord)).toEqual({
      type: 'CNAME',
      name: 'assets.boardsesh.com',
      content: 'boardsesh-static-assets.t3.tigrisbucket.io',
      ttl: 1,
      proxied: false,
      settings: {
        flatten_cname: false,
      },
    });
  });

  it('keeps DNS record identities unique', () => {
    expect(new Set(desired.dnsRecords.map((record) => record.name)).size).toBe(desired.dnsRecords.length);
  });

  it('now declares an assets cache rule, which the DNS-only record made pointless', () => {
    // The inverse of this used to be asserted here, and was correct while the
    // record was grey-clouded: traffic never reached Cloudflare's proxy, so a
    // cache rule could not match. It becomes load-bearing at the flip, and is
    // declared ahead of it so the rule is already converged when the hostname
    // starts resolving to R2.
    const assetsRule = desired.cacheRules.find((rule) => rule.expression.includes(ASSETS_HOSTNAME));
    expect(assetsRule?.action_parameters.cache).toBe(true);
    expect(assetsRule?.expression).toContain('starts_with(http.request.uri.path, "/_next/static/")');
    expect(assetsRule?.action_parameters.edge_ttl?.mode).toBe('bypass_by_default');
    expect(assetsRule?.action_parameters.browser_ttl?.mode).toBe('respect_origin');
  });

  it('sets the CORS header unconditionally at the edge, on both hostnames', () => {
    // The bug this prevents, measured 2026-09-15:
    //   Tigris  → `access-control-allow-origin: *` on every response.
    //   R2      → ACAO only when the request carried `Origin`.
    // The same objects are loaded as <img> (no Origin) and via fetch() by the
    // board-render worker. One cache key, and Cloudflare does not key on Vary
    // below Enterprise, so the <img> copy can be served to the fetch() and fail
    // CORS — silently, for a year, behind `immutable`.
    const corsRule = desired.responseHeaderRules.find((rule) => rule.expression.includes(ASSETS_HOSTNAME));
    expect(corsRule?.expression).toContain(ASSETS_STAGING_HOSTNAME);
    expect(corsRule?.action_parameters.headers['access-control-allow-origin']).toEqual({
      operation: 'set',
      value: '*',
    });
    expect(corsRule?.enabled).toBe(true);
  });
});

describe('public Next.js asset delivery', () => {
  const cacheRules = desired.cacheRules.filter((rule) => rule.description === NEXT_STATIC_CACHE_RULE_DESCRIPTION);
  const headerRules = desired.requestHeaderRules.filter(
    (rule) => rule.description === NEXT_STATIC_REQUEST_HEADER_RULE_DESCRIPTION,
  );

  it('strips credentials and the referring page only on the three public Next asset paths', () => {
    expect(headerRules).toEqual([
      {
        description: NEXT_STATIC_REQUEST_HEADER_RULE_DESCRIPTION,
        expression:
          '(http.host in {"www.boardsesh.com" "assets.boardsesh.com" "assets-r2.boardsesh.com"} and starts_with(http.request.uri.path, "/_next/static/"))',
        action: 'rewrite',
        action_parameters: {
          headers: {
            cookie: { operation: 'remove' },
            authorization: { operation: 'remove' },
            referer: { operation: 'remove' },
          },
        },
        enabled: true,
      },
    ]);
  });

  it('overrides only public Next asset GET and HEAD requests, after the catalogue rule', () => {
    expect(cacheRules).toHaveLength(1);
    expect(cacheRules[0].expression).toBe(
      '(http.host in {"www.boardsesh.com" "assets.boardsesh.com" "assets-r2.boardsesh.com"} and http.request.method in {"GET" "HEAD"} and starts_with(http.request.uri.path, "/_next/static/"))',
    );
    const catalogueIndex = desired.cacheRules.findIndex((rule) => rule.description === ASSETS_CACHE_RULE_DESCRIPTION);
    expect(catalogueIndex).toBeGreaterThanOrEqual(0);
    expect(desired.cacheRules.indexOf(cacheRules[0])).toBeGreaterThan(catalogueIndex);
    expect(desired.cacheRules[catalogueIndex].action_parameters.edge_ttl).toEqual({ mode: 'bypass_by_default' });
  });

  it('respects origin TTLs and prevents storing 400–599 on www and the retained asset hosts', () => {
    expect(cacheRules[0]).toMatchObject({ action: 'set_cache_settings', enabled: true });
    expect(cacheRules[0].action_parameters).toEqual({
      cache: true,
      edge_ttl: {
        mode: 'bypass_by_default',
        status_code_ttl: [{ status_code_range: { from: 400, to: 599 }, value: -1 }],
      },
      browser_ttl: { mode: 'respect_origin' },
    });
  });

  it('plans updates for a missing error override or omitted header removal and converges after applying', () => {
    const staleCache = cacheRules.map((rule) => ({
      ...rule,
      action_parameters: { ...rule.action_parameters, edge_ttl: { mode: 'bypass_by_default' } },
    }));
    const staleHeaders = headerRules.map((rule) => ({
      ...rule,
      action_parameters: { headers: { cookie: { operation: 'remove' }, authorization: { operation: 'remove' } } },
    }));
    expect(diffManagedRules(matchingLiveRules(staleCache), cacheRules, 'cache-rule')).toHaveLength(1);
    expect(diffManagedRules(matchingLiveRules(staleHeaders), headerRules, 'request-header-rule')).toHaveLength(1);
    expect(diffManagedRules(matchingLiveRules(cacheRules), cacheRules, 'cache-rule')).toEqual([]);
    expect(diffManagedRules(matchingLiveRules(headerRules), headerRules, 'request-header-rule')).toEqual([]);
  });
});

describe('api.boardsesh.com (#6981)', () => {
  it('names the host the backend filter guards', () => {
    expect(API_HOSTNAME).toBe('api.boardsesh.com');
    expect(API_HOSTNAME).toBe(BACKEND_API_HOSTNAME);
  });

  it('is a fully managed proxied CNAME to the Railway backend service', () => {
    expect(apiDnsRecord).toEqual({
      management: 'full',
      name: API_HOSTNAME,
      type: 'CNAME',
      content: API_RAILWAY_CNAME_TARGET,
      ttl: 1,
      proxied: true,
    });
    expect(apiDnsRecord.content).toMatch(/\.up\.railway\.app$/);
    expect('settings' in fullyManagedDnsBody(apiDnsRecord)).toBe(false);
  });

  it('is created when absent and is zero drift once live matches', () => {
    const { [API_HOSTNAME]: _absent, ...withoutApi } = inSyncDnsRecords();
    const plan = buildPlan(desired, { ...inSyncLiveState(), dnsRecords: withoutApi }, { allowZoneSsl: false });
    expect(plan.map((change) => change.dnsName)).toEqual([API_HOSTNAME]);

    expect(diffDnsRecord(apiDnsRecord, liveApiDnsRecord())).toBeNull();
  });

  it('declares the Railway ownership proof as a DNS-only TXT record, ahead of the CNAME', () => {
    expect(apiVerifyDnsRecord).toEqual({
      management: 'full',
      name: '_railway-verify.api.boardsesh.com',
      type: 'TXT',
      content: API_RAILWAY_VERIFY_VALUE,
      ttl: 1,
      proxied: false,
    });
    const names = desired.dnsRecords.map((record) => record.name);
    expect(names.indexOf(API_RAILWAY_VERIFY_HOSTNAME)).toBeLessThan(names.indexOf(API_HOSTNAME));
  });

  it('sends the proof quoted, and reads the quoted live value as in sync', () => {
    expect(fullyManagedDnsBody(apiVerifyDnsRecord).content).toBe(`"${API_RAILWAY_VERIFY_VALUE}"`);
    // A record added by hand in the dashboard comes back quoted; a bare one must match too.
    expect(diffDnsRecord(apiVerifyDnsRecord, liveApiVerifyDnsRecord())).toBeNull();
    expect(diffDnsRecord(apiVerifyDnsRecord, liveApiVerifyDnsRecord({ content: API_RAILWAY_VERIFY_VALUE }))).toBeNull();
    expect(
      diffDnsRecord(apiVerifyDnsRecord, liveApiVerifyDnsRecord({ content: '"railway-verify=stale"' }))?.detail,
    ).toContain('content railway-verify=stale');
  });

  it('is named by no managed rule but the partner API flood rules and the image cache rule, on any plan', () => {
    const phases: readonly ManagedRulePhase[] = MANAGED_RULE_PHASES;
    const managedRules = phases.flatMap((phase) => phase.selectDesired(declaredCloudflareState));
    expect(
      managedRules.filter((rule) => rule.expression.includes(API_HOSTNAME)).map((rule) => rule.description),
    ).toEqual([
      // Only the bearer-free image URLs are cached; every other API host path answers no-store.
      CACHE_RULE_DESCRIPTION,
      ...(exemptionDeclared ? [PARTNER_API_FLOOD_EXEMPT_RULE_DESCRIPTION] : []),
      PARTNER_API_FLOOD_RATE_LIMIT_RULE_DESCRIPTION,
    ]);
  });

  it('is not a bucket domain', () => {
    expect(desiredR2Buckets.filter((bucket) => bucket.customDomain === API_HOSTNAME)).toEqual([]);
  });
});

describe('Observe country request header', () => {
  const countryRule = desired.requestHeaderRules.find(
    (rule) => rule.description === OBSERVE_COUNTRY_HEADER_RULE_DESCRIPTION,
  );

  it('sets the origin header from Cloudflare country data only on the OTA host', () => {
    expect(countryRule).toEqual({
      description: OBSERVE_COUNTRY_HEADER_RULE_DESCRIPTION,
      expression: OBSERVE_COUNTRY_HEADER_EXPRESSION,
      action: 'rewrite',
      action_parameters: {
        headers: {
          [OBSERVE_COUNTRY_HEADER_NAME]: { operation: 'set', expression: 'ip.src.country' },
        },
      },
      enabled: true,
    });
    expect(countryRule?.expression).toBe(`http.host eq "${UPDATES_HOSTNAME}"`);
  });

  it('uses the Cloudflare request-header transform phase', () => {
    expect(MANAGED_RULE_PHASES.find((phase) => phase.resource === 'request-header-rule')?.phase).toBe(
      REQUEST_HEADER_RULE_PHASE,
    );
  });
});

describe('www.boardsesh.com under Cloudflare management (#4655)', () => {
  it('is a fully managed proxied CNAME to the Railway web service', () => {
    // Landed here first as `management: 'proxied-only'` (target left to the
    // dashboard, same boundary as ws) so the origin flip could be a reviewable
    // diff instead of a dashboard click. This PR is that flip: `management: 'full'`
    // now owns type, content and TTL too.
    expect(wwwDnsRecord).toEqual({
      management: 'full',
      name: WWW_HOSTNAME,
      type: 'CNAME',
      content: WWW_RAILWAY_CNAME_TARGET,
      ttl: 1,
      proxied: true,
    });
  });

  it('is a proxied CNAME to a Railway host, not Vercel', () => {
    // Read directly off the desired state rather than a fixture, so pointing
    // `content` back at a Vercel target — by accident, or a bad revert — fails
    // this test instead of passing silently.
    expect(wwwDnsRecord.type).toBe('CNAME');
    expect(wwwDnsRecord.proxied).toBe(true);
    expect(wwwDnsRecord.content).toMatch(/\.up\.railway\.app$/);
  });

  it('sends the exact CNAME body Cloudflare needs, without a flatten_cname setting', () => {
    // `management: 'full'` has to be able to express a PROXIED CNAME, or the
    // flip would still be a dashboard click. Owning `content` is what makes it
    // reviewable and revertable.
    expect(fullyManagedDnsBody(wwwDnsRecord)).toEqual({
      type: 'CNAME',
      name: WWW_HOSTNAME,
      content: WWW_RAILWAY_CNAME_TARGET,
      ttl: 1,
      proxied: true,
    });
    // `settings` is omitted, not sent as false: Cloudflare always flattens a
    // proxied CNAME, so flatten_cname is not ours to set on this record.
    expect('settings' in fullyManagedDnsBody(wwwDnsRecord)).toBe(false);
  });

  it('is zero drift once the live record already matches Railway', () => {
    expect(diffDnsRecord(wwwDnsRecord, liveWwwDnsRecord())).toBeNull();
  });

  it('plans the flip when the live record still points at Vercel', () => {
    // What `deploy-cloudflare` actually does on merge: the zone still answers
    // with the Vercel CNAME until the apply PATCHes it onto Railway.
    const change = diffDnsRecord(wwwDnsRecord, liveWwwDnsRecord({ content: 'cname.vercel-dns.com' }));
    expect(change?.summary).toContain('managed fields differ — will update');
    expect(change?.detail).toContain(`content cname.vercel-dns.com → ${WWW_RAILWAY_CNAME_TARGET}`);
  });

  it('plans the orange cloud back on if www is ever grey-clouded', () => {
    const change = diffDnsRecord(wwwDnsRecord, liveWwwDnsRecord({ proxied: false }));
    expect(change?.dnsName).toBe(WWW_HOSTNAME);
    expect(change?.summary).toContain('managed fields differ — will update');
    expect(change?.detail).toContain('proxied false → true');
  });

  it('plans creation of the www record if it is ever missing', () => {
    const change = diffDnsRecord(wwwDnsRecord, null);
    expect(change).toMatchObject({
      resource: 'dns',
      dnsName: WWW_HOSTNAME,
      summary: expect.stringContaining('missing — will create'),
    });
    expect(change?.detail).toContain(WWW_RAILWAY_CNAME_TARGET);
  });

  it('does not put a proxied CNAME behind the zone-wide flattening guard', () => {
    // That guard exists for the DNS-only Tigris CNAME, whose literal answer has
    // to stay visible. A proxied record is flattened by Cloudflare no matter
    // what, so a zone with "Flatten all CNAMEs" on must not fail the www apply.
    const wwwOnly = {
      dnsRecords: [wwwDnsRecord],
      cacheRules: [],
      wafRules: [],
      rateLimitRules: [],
      redirectRules: [],
      requestHeaderRules: [],
      responseHeaderRules: [],
      compressionRules: [],
      configurationRules: [],
      ssl: desired.ssl,
    };
    const flattenedZone: LiveState = {
      dnsRecords: { [WWW_HOSTNAME]: liveWwwDnsRecord() },
      rules: emptyRules(),
      sslMode: 'strict',
      flattenAllCnames: true,
    };

    expect(buildPlan(wwwOnly, flattenedZone, { allowZoneSsl: false })).toEqual([]);
  });
});

describe('selectManagedDnsRecord', () => {
  const recordAt = (type: string, content: string, overrides: Partial<LiveDnsRecord> = {}): LiveDnsRecord => ({
    id: `${type}-id`,
    name: WWW_HOSTNAME,
    type,
    content,
    ttl: 1,
    proxied: true,
    ...overrides,
  });

  it('ignores the non-address records Cloudflare returns for the same name', () => {
    // The lookup is by name and Cloudflare answers with every type at it. The
    // apex carries MX/TXT/CAA as a matter of course, and treating those as
    // candidates would fail the whole apply with "ambiguous" on an ordinary zone.
    const records = [
      recordAt('TXT', 'v=spf1 -all'),
      recordAt('MX', 'mx.example.com'),
      recordAt('CNAME', 'cname.vercel-dns.com'),
      recordAt('CAA', '0 issue "letsencrypt.org"'),
    ];

    expect(selectManagedDnsRecord(records, WWW_HOSTNAME)?.type).toBe('CNAME');
    expect(MANAGED_DNS_RECORD_TYPES).toEqual(['A', 'AAAA', 'CNAME']);
  });

  it('still refuses to guess between two address records at one name', () => {
    expect(() =>
      selectManagedDnsRecord([recordAt('A', '203.0.113.1'), recordAt('AAAA', '2001:db8::1')], WWW_HOSTNAME),
    ).toThrow('ambiguous');
  });

  it('matches only TXT records for a desired TXT, and refuses two of them', () => {
    const records = [recordAt('TXT', '"railway-verify=abc"'), recordAt('CNAME', 'cname.vercel-dns.com')];
    expect(selectManagedDnsRecord(records, WWW_HOSTNAME, 'TXT')?.type).toBe('TXT');
    expect(selectManagedDnsRecord([recordAt('CNAME', 'cname.vercel-dns.com')], WWW_HOSTNAME, 'TXT')).toBeNull();
    expect(() => selectManagedDnsRecord([recordAt('TXT', '"a"'), recordAt('TXT', '"b"')], WWW_HOSTNAME, 'TXT')).toThrow(
      'ambiguous',
    );
  });

  it('ignores a different name, and reports absence as null', () => {
    const elsewhere = recordAt('A', '203.0.113.1', { name: 'other.boardsesh.com' });
    expect(selectManagedDnsRecord([elsewhere], WWW_HOSTNAME)).toBeNull();
    expect(selectManagedDnsRecord([], WWW_HOSTNAME)).toBeNull();
  });
});

describe('parseArgs strictness', () => {
  it('rejects unknown flags instead of silently dry-running', () => {
    expect(() => parseArgs(['--appply'])).toThrow('Unknown flag: --appply');
  });
});

describe('diffSslMode with an unrecognized live mode', () => {
  it('treats an unknown mode as drift needing a change', () => {
    const change = diffSslMode('strict', 'mystery_mode', false);
    expect(change).not.toBeNull();
    expect(change?.blocked).toBe(true);
  });
});

describe('jsonEqual', () => {
  it('compares nested objects independent of key order', () => {
    expect(jsonEqual({ a: 1, b: { c: 2 } }, { b: { c: 2 }, a: 1 })).toBe(true);
    expect(jsonEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(jsonEqual([1, 2, 3], [1, 2, 3])).toBe(true);
    expect(jsonEqual([1, 2], [1, 2, 3])).toBe(false);
    expect(jsonEqual(null, undefined)).toBe(false);
  });
});

describe('www cost-control rules (#4650)', () => {
  const boardRenderRule = desired.cacheRules.find((rule) => rule.description === BOARD_RENDER_CACHE_RULE_DESCRIPTION);
  const backendBoardRenderRule = desired.cacheRules.find(
    (rule) => rule.description === BACKEND_BOARD_RENDER_CACHE_RULE_DESCRIPTION,
  );
  const allowRule = desired.wafRules.find((rule) => rule.description === CRAWLER_ALLOW_RULE_DESCRIPTION);
  const blockRule = desired.wafRules.find((rule) => rule.description === CRAWLER_BLOCK_RULE_DESCRIPTION);

  it('scopes the board-render cache rule to www and the render path', () => {
    // Cloudflare caches by file extension by default and this path has none, which
    // is the entire reason the route measured cf-cache-status: DYNAMIC despite
    // sending `immutable, max-age=31536000`.
    expect(boardRenderRule?.expression).toBe(
      `(http.host eq "${WWW_HOSTNAME}" and starts_with(http.request.uri.path, "/api/internal/board-render"))`,
    );
    expect(boardRenderRule?.action_parameters.cache).toBe(true);
    // A 503 from the render semaphore sends no cacheable Cache-Control; bypassing
    // by default is what keeps load-shed responses out of the edge cache.
    expect(boardRenderRule?.action_parameters.edge_ttl.mode).toBe('bypass_by_default');
  });

  it('caches the canonical and released Live Activity board-render paths on ws', () => {
    expect(backendBoardRenderRule?.expression).toBe(
      `(http.host eq "${WS_HOSTNAME}" and (http.request.uri.path eq "/render/board" or http.request.uri.path eq "/api/internal/board-render"))`,
    );
    expect(backendBoardRenderRule?.action_parameters.cache).toBe(true);
    expect(backendBoardRenderRule?.action_parameters.edge_ttl.mode).toBe('bypass_by_default');
    expect(backendBoardRenderRule?.action_parameters.browser_ttl.mode).toBe('respect_origin');
  });

  it('keeps every cache rule separately addressable', () => {
    // Identity is the description marker; a duplicate would make the upsert treat
    // one rule as the other and silently drop it.
    expect(new Set(desired.cacheRules.map((rule) => rule.description)).size).toBe(desired.cacheRules.length);
    expect(CACHE_RULE_DESCRIPTION).not.toBe(BOARD_RENDER_CACHE_RULE_DESCRIPTION);
    expect(BACKEND_BOARD_RENDER_CACHE_RULE_DESCRIPTION).not.toBe(BOARD_RENDER_CACHE_RULE_DESCRIPTION);
    expect(BACKEND_BOARD_RENDER_CACHE_RULE_DESCRIPTION).not.toBe(CACHE_RULE_DESCRIPTION);
    expect(WWW_HTML_CACHE_RULE_DESCRIPTION).not.toBe(BOARD_RENDER_CACHE_RULE_DESCRIPTION);
  });

  it('lowercases the user agent in every WAF expression', () => {
    // Cloudflare's `contains` is CASE-SENSITIVE. Without lower(), the rule installs
    // cleanly and matches nothing — the worst kind of failure, because it looks done.
    // Not every rule matches on user agent — the climb-view challenge is
    // path-only, because the population it exists for rotates its UA. The
    // invariant is narrower than "every rule names an agent": every READ of the
    // header must be a lowered one.
    for (const rule of desired.wafRules) {
      const comparisons = [...rule.expression.matchAll(/lower\(http\.user_agent\) contains "([^"]*)"/g)];
      for (const [, token] of comparisons) {
        expect(token).toBe(token.toLowerCase());
      }
      // Every read of the header must be a lowered one. Counting occurrences
      // rather than splitting on ' or ' is what makes this hold when an
      // expression is wrapped — the allow rule gates its alternation on
      // http.request.method, and a split would leave the first and last
      // fragments carrying the wrapper.
      const headerReads = rule.expression.split('http.user_agent').length - 1;
      expect(headerReads).toBe(comparisons.length);
    }

    // And the guard must not pass by matching nothing: the two rules that are
    // ABOUT user agents still have to carry lowered comparisons.
    for (const description of [CRAWLER_ALLOW_RULE_DESCRIPTION, CRAWLER_BLOCK_RULE_DESCRIPTION]) {
      const rule = desired.wafRules.find((candidate) => candidate.description === description);
      expect(rule?.expression).toMatch(/lower\(http\.user_agent\) contains "/);
    }
  });

  it('never blocks a search engine or unfurler we allow', () => {
    // The real hazard of a token list: one short token catching a crawler we depend
    // on. Checked against full UA strings, not just the tokens.
    const allowedUserAgents = [
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (compatible; Googlebot-Image/1.0; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
      'Mozilla/5.0 (compatible; Brave-Search/1.0; +https://search.brave.com/help/brave-search-crawler)',
      'Mozilla/5.0 (compatible; DuckDuckBot-Https/1.1; https://duckduckgo.com/duckduckbot)',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
      'Twitterbot/1.0',
      // Real people on Yandex's browser and in-app search. They share the
      // `yandex` substring with the crawler and are the reason
      // COST_BLOCKED_CRAWLER_TOKENS spells out the two bot tokens in full.
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 YaBrowser/23.9.1.962 Yowser/2.5 Safari/537.36',
      'Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/106.0.0.0 Mobile Safari/537.36 YandexSearch/1.0',
    ];
    for (const userAgent of allowedUserAgents) {
      for (const token of CRAWLER_BLOCK_TOKENS) {
        expect(userAgent.toLowerCase()).not.toContain(token);
      }
    }
  });

  it('matches the scrapers it is meant to block', () => {
    const blockedUserAgents = [
      'Mozilla/5.0 (compatible; GPTBot/1.4; +https://openai.com/gptbot)',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
      'Mozilla/5.0 (compatible; Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot)',
      'CCBot/2.0 (https://commoncrawl.org/faq/)',
      'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)',
      'Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)',
      'Mozilla/5.0 (compatible; DataForSeoBot/1.0; +https://dataforseo.com/dataforseo-bot)',
      'Mozilla/5.0 (compatible; MJ12bot/v1.4.8; http://mj12bot.com/)',
      'Mozilla/5.0 (compatible; DotBot/1.2; +https://opensiteexplorer.org/dotbot;)',
      'Screaming Frog SEO Spider/21.4',
      'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
      'Mozilla/5.0 (compatible; YandexRenderResourcesBot/1.0; +http://yandex.com/bots)',
      'Lightpanda/1.0',
    ];
    for (const userAgent of blockedUserAgents) {
      const matched = CRAWLER_BLOCK_TOKENS.some((token) => userAgent.toLowerCase().includes(token));
      expect(matched, `${userAgent} must be blocked`).toBe(true);
    }
  });

  it('never lists the same token as both allowed and blocked', () => {
    for (const blockToken of CRAWLER_BLOCK_TOKENS) {
      for (const allowToken of CRAWLER_ALLOW_TOKENS) {
        expect(blockToken.includes(allowToken) || allowToken.includes(blockToken)).toBe(false);
      }
    }
  });

  it('skips the ruleset only for GET, so a bot POST stays governable', () => {
    // `skip` with `ruleset: current` takes an allow-listed agent past every
    // later rule in the ruleset. Scoping it to GET keeps that protection for
    // reads while leaving writes reachable — Applebot executes our JavaScript
    // and was measured POSTing 190 of its 253 www requests to the Sentry
    // tunnel on 2026-09-10.
    expect(allowRule?.expression.startsWith('(http.request.method eq "GET" and (')).toBe(true);
    expect(allowRule?.expression).toContain('and not (lower(http.user_agent) contains "claude-searchbot")');
    for (const token of CRAWLER_ALLOW_TOKENS) {
      expect(allowRule?.expression).toContain(`lower(http.user_agent) contains "${token}"`);
    }
  });

  it('challenges every surface the farm moved to, and not the homepage', () => {
    // Parses the SHIPPED expression rather than restating its logic. A helper
    // that re-implemented the three clauses would pass no matter what the rule
    // actually said, which is the failure mode worth guarding against here.
    const expression = desired.wafRules.find(
      (rule) => rule.description === BOARD_CONTENT_CHALLENGE_RULE_DESCRIPTION,
    )!.expression;

    const containsTokens = [...expression.matchAll(/http\.request\.uri\.path contains "([^"]+)"/g)].map(
      ([, token]) => token,
    );
    const endsWithTokens = [...expression.matchAll(/ends_with\(http\.request\.uri\.path, "([^"]+)"\)/g)].map(
      ([, token]) => token,
    );
    // If the expression ever stops using these two forms this test would start
    // passing vacuously, so assert it still parses into something.
    expect(containsTokens.length + endsWithTokens.length).toBeGreaterThan(0);

    const challenged = (path: string): boolean =>
      containsTokens.some((token) => path.includes(token)) || endsWithTokens.some((token) => path.endsWith(token));

    // What the farm actually fetched in the 2026-09-11 08:34-08:53 window,
    // after the /view/-only rule pushed it off climb pages: 102 /setter/,
    // 67 /list.
    for (const path of [
      '/de/tension/two-mirror/12-high-x-12-wide/wood_plastic/50/list',
      '/kilter/original/12x12-square/screw_bolt/40/list',
      '/setter/someclimber',
      '/fr/setter/someclimber',
    ]) {
      expect(challenged(path), `${path} must be challenged`).toBe(true);
    }

    // Climb pages must NOT be challenged. They are the surface people share,
    // and an unfurler reading og:image executes no JavaScript, so a challenge
    // is an unconditional fail for every one of them — that is how previews
    // broke on 2026-09-11. Naming every unfurler is not a finishable list, so
    // shareable surfaces stay out of this rule.
    for (const path of [
      '/kilter/original/12x12-square/screw_bolt/40/view/some-climb',
      '/de/kilter/original/12x12-square/screw_bolt/40/view/some-climb',
      '/b/kilter-original-12x12/40/view/some-climb',
    ]) {
      expect(challenged(path), `${path} must stay shareable`).toBe(false);
    }

    // The homepage stays open on purpose — it is where a real first-time
    // visitor lands before any clearance cookie exists, and the farm hit it
    // 8 times against 169 for the surfaces above.
    for (const path of ['/', '/about', '/legal', '/gyms']) {
      expect(challenged(path), `${path} must stay open`).toBe(false);
    }
  });

  it('lets every link unfurler past the ruleset, challenge or not', () => {
    // The 2026-09-11 regression in one assertion. An unfurler reads og:image
    // and executes no JavaScript, so if it is not on the allow list (whose
    // action is `skip`) a managed challenge fails it outright and the share
    // preview goes blank. Measured that day: Signal, Bluesky, Mastodon and
    // Teams all returned `403 cf-mitigated: challenge` on a live climb page.
    const unfurlers: [string, string][] = [
      ['Slack', 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)'],
      ['Discord', 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)'],
      ['Twitter', 'Twitterbot/1.0'],
      ['Facebook', 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)'],
      ['WhatsApp', 'WhatsApp/2.23.20.0'],
      ['Telegram', 'TelegramBot (like TwitterBot)'],
      ['LinkedIn', 'LinkedInBot/1.0'],
      ['Signal', 'SignalBot/1.0'],
      ['Bluesky', 'Bluesky Cardyb/1.1'],
      ['Mastodon', 'Mastodon/4.2.1 (+https://mastodon.social/)'],
      ['Teams', 'Mozilla/5.0 (compatible; MicrosoftPreview/2.0; +https://aka.ms/MicrosoftPreview)'],
      ['Skype', 'SkypeUriPreview Preview/0.5'],
      ['Reddit', 'Mozilla/5.0 (compatible; redditbot/1.0)'],
    ];
    for (const [label, userAgent] of unfurlers) {
      const matched = CRAWLER_ALLOW_TOKENS.some((token) => userAgent.toLowerCase().includes(token));
      expect(matched, `${label} must be allow-listed or its link previews break`).toBe(true);
    }
  });

  it('balances its parentheses', () => {
    // A stray paren installs nothing and the deploy still goes green.
    const expression = desired.wafRules.find(
      (rule) => rule.description === BOARD_CONTENT_CHALLENGE_RULE_DESCRIPTION,
    )!.expression;
    const opens = expression.split('(').length - 1;
    const closes = expression.split(')').length - 1;
    expect(opens).toBe(closes);
  });

  it('challenges the scraped surfaces, and does it last', () => {
    // The scraper this exists for rotates ordinary Chrome/Edge/Safari strings,
    // so no token list reaches it. What separates it from a person is that it
    // executes no JavaScript — 350 climb pages and zero `/_next/static` chunks
    // in a 2026-09-11 sample — and a managed challenge is exactly that test.
    const challengeRule = desired.wafRules.find(
      (rule) => rule.description === BOARD_CONTENT_CHALLENGE_RULE_DESCRIPTION,
    );
    expect(challengeRule?.action).toBe('managed_challenge');
    expect(challengeRule?.expression).toContain(`http.host eq "${WWW_HOSTNAME}"`);
    // Never the climb-view surface: see the shareability case above.
    expect(challengeRule?.expression).not.toContain('/view/');

    // Last, because it is the only rule that can catch a real browser string.
    // Anything we have a verdict on must be judged before it.
    expect(desired.wafRules.indexOf(challengeRule!)).toBe(desired.wafRules.length - 1);
    expect(desired.wafRules.indexOf(challengeRule!)).toBeGreaterThan(desired.wafRules.indexOf(blockRule!));
  });

  it('never challenges an engine that sends people back', () => {
    // The allow rule skips the whole ruleset, so an allow-listed agent cannot
    // reach the challenge. That is load-bearing for SEO and it is why Baidu and
    // Qwant had to be added: they were passing by default, which stops working
    // the moment an unlisted agent gets challenged.
    const challengeIndex = desired.wafRules.findIndex(
      (rule) => rule.description === BOARD_CONTENT_CHALLENGE_RULE_DESCRIPTION,
    );
    expect(desired.wafRules.indexOf(allowRule!)).toBeLessThan(challengeIndex);
    expect(allowRule?.action).toBe('skip');
    expect(allowRule?.action_parameters).toEqual({ ruleset: 'current' });
    for (const sendsTraffic of ['googlebot', 'bingbot', 'duckduckbot', 'bravebot', 'baiduspider', 'qwantify']) {
      expect(CRAWLER_ALLOW_TOKENS).toContain(sendsTraffic);
    }
  });

  it('declares the allow rule before the block rule', () => {
    // Precedence is the whole safety mechanism: skip-remaining only protects a
    // crawler if it is evaluated first.
    expect(desired.wafRules.indexOf(allowRule!)).toBeLessThan(desired.wafRules.indexOf(blockRule!));
    expect(allowRule?.action).toBe('skip');
    expect(allowRule?.action_parameters).toEqual({ ruleset: 'current' });
    expect(blockRule?.action).toBe('block');
  });
});

/** Interpret the small grammar shipped by these WAF rules, including scoped exceptions. */
function evaluateCrawlerExpression(
  expression: string,
  request: { pathname: string; userAgent: string; method: string; host: string },
): boolean {
  const quotedStrings = (set: string): string[] => [...set.matchAll(/"([^"]*)"/g)].map(([, text]) => text);
  let parsed = expression
    .replace(/substring\(http\.request\.uri\.path, 0, (\d+)\) in \{([^}]*)\}/g, (_match, length: string, set: string) =>
      String(quotedStrings(set).includes(request.pathname.slice(0, Number(length)))),
    )
    .replace(/http\.request\.uri\.path in \{([^}]*)\}/g, (_match, set: string) =>
      String(quotedStrings(set).includes(request.pathname)),
    )
    .replace(/lower\(http\.user_agent\) contains "([^"]*)"/g, (_match, token: string) =>
      String(request.userAgent.toLowerCase().includes(token)),
    )
    .replace(/http\.host eq "([^"]*)"/g, (_match, host: string) => String(request.host === host))
    .replace(/http\.request\.method eq "([^"]*)"/g, (_match, method: string) => String(request.method === method))
    .replace(/http\.request\.uri\.path eq "([^"]*)"/g, (_match, path: string) => String(request.pathname === path))
    .replace(/http\.request\.uri\.path contains "([^"]*)"/g, (_match, segment: string) =>
      String(request.pathname.includes(segment)),
    )
    .replace(/starts_with\(http\.request\.uri\.path, "([^"]*)"\)/g, (_match, prefix: string) =>
      String(request.pathname.startsWith(prefix)),
    )
    .replace(/ends_with\(http\.request\.uri\.path, "([^"]*)"\)/g, (_match, suffix: string) =>
      String(request.pathname.endsWith(suffix)),
    );
  const tokens = parsed.match(/true|false|not|and|or|[()]/g) ?? [];
  if (tokens.join('') !== parsed.replaceAll(/\s/g, '')) {
    throw new Error(`Unexpected WAF grammar: ${parsed}`);
  }
  let cursor = 0;
  const atom = (): boolean => {
    const token = tokens[cursor++];
    if (token === 'not') {
      return !atom();
    }
    if (token === '(') {
      const result = disjunction();
      if (tokens[cursor++] !== ')') {
        throw new Error('Unbalanced WAF expression');
      }
      return result;
    }
    if (token !== 'true' && token !== 'false') {
      throw new Error('Unexpected WAF token');
    }
    return token === 'true';
  };
  const conjunction = (): boolean => {
    let result = atom();
    while (tokens[cursor] === 'and') {
      cursor++;
      const next = atom();
      result = result && next;
    }
    return result;
  };
  const disjunction = (): boolean => {
    let result = conjunction();
    while (tokens[cursor] === 'or') {
      cursor++;
      const next = conjunction();
      result = result || next;
    }
    return result;
  };
  const result = disjunction();
  if (cursor !== tokens.length) {
    throw new Error('Unconsumed WAF tokens');
  }
  return result;
}

describe('automation default-deny (allow-list model)', () => {
  const ruleByDescription = (description: string) => {
    const rule = desired.wafRules.find((candidate) => candidate.description === description);
    expect(rule, description).toBeDefined();
    return rule!;
  };
  const allowRule = ruleByDescription(CRAWLER_ALLOW_RULE_DESCRIPTION);
  const blockRule = ruleByDescription(CRAWLER_BLOCK_RULE_DESCRIPTION);
  const defaultDenyRule = ruleByDescription(AUTOMATION_DEFAULT_DENY_RULE_DESCRIPTION);
  const challengeRule = ruleByDescription(BOARD_CONTENT_CHALLENGE_RULE_DESCRIPTION);

  // Tokens read back out of the SHIPPED expressions, so the verdict below is
  // what Cloudflare will evaluate rather than a restatement of the lists.
  const tokensIn = (expression: string): string[] =>
    [...expression.matchAll(/lower\(http\.user_agent\) contains "([^"]*)"/g)].map(([, token]) => token);
  const signatureTokens = tokensIn(defaultDenyRule.expression).filter((token) => token !== 'claude-searchbot');

  /** Full shipped expressions preserve boolean/path scopes, not just UA token membership. */
  const blockedAtEdge = (userAgent: string): boolean => {
    const request = { userAgent, pathname: '/kilter', method: 'GET', host: WWW_HOSTNAME };
    if (evaluateCrawlerExpression(allowRule.expression, request)) {
      return false;
    }
    return (
      evaluateCrawlerExpression(blockRule.expression, request) ||
      evaluateCrawlerExpression(defaultDenyRule.expression, request)
    );
  };

  // Every self-identified agent seen in 6,012 Railway HTTP log entries (12
  // windows, www and ws, 2026-09-19..26), plus the app and browser strings the
  // rule must never touch. Adding a token? Run the new agent through here.
  const mustPass: [string, string][] = [
    ['iOS app (CFNetwork)', 'Boardsesh/1 CFNetwork/3860.700.2 Darwin/25.6.0'],
    ['iOS app (native)', 'Boardsesh/2.5.0 (iPhone; iOS 26.6.1; Scale/3.00)'],
    ['Android app', 'okhttp/4.12.0'],
    ['Android app (Dalvik)', 'Dalvik/2.1.0 (Linux; U; Android 17; Pixel 9 Pro Build/CP2A.260805.005.A1)'],
    ['Cubot phone', 'Dalvik/2.1.0 (Linux; U; Android 12; CUBOT P50 Build/SP1A.210812.016)'],
    [
      'Cubot phone browser',
      'Mozilla/5.0 (Linux; Android 12; CUBOT P50) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
    ],
    ['Huawei ArkWeb', 'com.huawei.hmos.browser (phone;OpenHarmony-6.1.1.120;SGT-AL00B) NetworkSDK/8.0.16.302'],
    [
      'Huawei browser',
      'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 Mobile HuaweiBrowser/5.0.4.300',
    ],
    ['Samsung Pass', 'SamsungPass (Android; Samsung Electronics)'],
    // AI search crawlers, allowed since 2026-11-24: they cite pages with a link.
    [
      'OAI-SearchBot',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot',
    ],
    ['Claude-SearchBot', 'Mozilla/5.0 (compatible; Claude-SearchBot/1.0; +searchbot@anthropic.com)'],
    [
      'PerplexityBot',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
    ],
    ['Amzn-SearchBot', 'Mozilla/5.0 (compatible; Amzn-SearchBot/0.1)'],
    // In-app and OEM browsers whose UAs carry app or device tokens a bare
    // `bot` or `python` could collide with. None of these do today.
    [
      'Facebook in-app (iOS)',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/470.0.0.40.97;FBBV/620335452;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/17.5;FBSS/3;FBID/phone;FBLC/en_US;FBOP/5;FBRV/0]',
    ],
    [
      'Instagram in-app (Android WebView)',
      'Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/125.0.6422.165 Mobile Safari/537.36 Instagram 334.0.0.42.95 Android (34/14; 480dpi; 1080x2340; samsung; SM-S918B; dm3q; qcom; en_US; 606473723)',
    ],
    [
      'TikTok in-app (iOS)',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_35.1.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/en Region/US ByteFullLocale/en isDarkMode/0 WKWebView/1 BytedanceWebview/d8a21c6 FalconTag/',
    ],
    [
      'Samsung Internet',
      'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
    ],
    [
      'MIUI browser',
      'Mozilla/5.0 (Linux; U; Android 13; en-us; 2201117TG Build/TKQ1.221114.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/112.0.5615.136 Mobile Safari/537.36 XiaoMi/MiuiBrowser/14.7.0-gn',
    ],
    [
      'Electron (Slack desktop)',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Slack/4.39.95 Chrome/126.0.6478.183 Electron/31.3.1 Safari/537.36',
    ],
    ['Firefox Android', 'Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0'],
    [
      'Safari',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
    ],
    ['Opera Presto', 'Opera/9.80 (X11; Linux i686; U; en) Presto/2.2.15 Version/10.00'],
    ['our servers (undici)', 'node'],
    ['empty UA', ''],
    ['production smoke', 'boardsesh-production-smoke/1.0'],
    ['ESP32 board controller (thumbnail fetch)', 'ESP32HTTPClient'],
    ['LZRvision laser projector (websocket upgrade)', 'lzrvision-projector/1.0 Python/3.12 websockets/13.1'],
    [
      'Snapchat unfurler',
      'Mozilla/5.0 (compatible; Snap URL Preview Service; bot; snapchat; https://developers.snap.com/robots)',
    ],
    [
      'AppleNewsBot',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15 (AppleNewsBot/0.1; +http://www.apple.com/go/applebot)',
    ],
    ['DuckDuckGo favicons', 'Mozilla/5.0 (compatible; DuckDuckGo-Favicons-Bot/1.0; +http://duckduckgo.com)'],
    ['DuckAssistBot', 'DuckAssistBot/1.2; (+http://duckduckgo.com/duckassistbot.html)'],
    ['Kagibot', 'Mozilla/5.0 (compatible; Kagibot/1.0; +https://kagi.com/bot)'],
    ['AdsBot-Google', 'AdsBot-Google (+http://www.google.com/adsbot.html)'],
    ['msnbot-media', 'msnbot-media/1.1 (+http://search.msn.com/msnbot.htm)'],
    ['Sentry uptime', 'SentryUptimeBot/1.0 (+http://docs.sentry.io/product/alerts/uptime-monitoring/)'],
    ['Apple AASA', 'AASA-Bot/1.0.0'],
    ['Android asset links', 'GoogleAssociationService'],
    [
      'Googlebot',
      'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.8010.52 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    ],
    [
      'bingbot',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0.1938.76 Safari/537.36',
    ],
    [
      'Applebot',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
    ],
    [
      'Facebook/Twitter unfurler',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0',
    ],
    [
      'ChatGPT-User',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
    ],
    ['Mastodon', 'Mastodon/4.2.1 (http.rb/5.1.1; +https://mastodon.social/) Bot'],
    ['Internet Archive', 'Mozilla/5.0 (compatible; archive.org_bot +http://www.archive.org/details/archive.org_bot)'],
    [
      'old IE (browser-shaped scraper, out of scope)',
      'Mozilla/4.0 (compatible; MSIE 6.0b; Windows NT 5.0; .NET CLR 1.1.4322)',
    ],
  ];

  const mustBlock: [string, string][] = [
    ['Lightpanda', 'Lightpanda/1.0'],
    [
      'meta-webindexer',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 (compatible; meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))',
    ],
    ['curl', 'curl/8.9.1'],
    ['python-requests', 'python-requests/2.32.3'],
    ['aiohttp', 'Python/3.12 aiohttp/3.9.5'],
    ['Go', 'Go-http-client/1.1'],
    ['Java', 'Java/17.0.2'],
    ['Apache HttpClient', 'Apache-HttpClient/4.5.14 (Java/17.0.2)'],
    ['wget', 'Wget/1.21.4'],
    ['libwww', 'libwww-perl/6.72'],
    ['Scrapy', 'Scrapy/2.11.2 (+https://scrapy.org)'],
    [
      'HeadlessChrome',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/126.0.0.0 Safari/537.36',
    ],
    ['an unnamed bot', 'Mozilla/5.0 (compatible; SomeNewBot/1.0; +https://example.com/bot)'],
    ['an unnamed spider', 'ExampleSpider/2.0'],
    ['GPTBot', 'Mozilla/5.0 (compatible; GPTBot/1.4; +https://openai.com/gptbot)'],
    ['AhrefsBot', 'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)'],
    ['YandexBot', 'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)'],
    [
      'SeznamBot',
      'Mozilla/5.0 (compatible; SeznamBot/4.0; +https://o-seznam.cz/napoveda/vyhledavani/en/seznambot-crawler/)',
    ],
  ];

  it.each(mustPass)('lets %s through at the edge and the origin', (_label, userAgent) => {
    expect(blockedAtEdge(userAgent)).toBe(false);
    expect(isBlockedCrawler(userAgent, { method: 'GET', pathname: '/kilter' })).toBe(false);
  });

  it.each(mustBlock)('blocks %s at the edge and the origin', (_label, userAgent) => {
    expect(blockedAtEdge(userAgent)).toBe(true);
    expect(isBlockedCrawler(userAgent, { method: 'GET', pathname: '/kilter' })).toBe(true);
  });

  it('only ever matches GET on www and ws', () => {
    // POST is the mobile app's GraphQL traffic; assets, snapshots and updates
    // serve the apps and OTA clients.
    expect(defaultDenyRule.action).toBe('block');
    expect(
      defaultDenyRule.expression.startsWith(
        `((http.host eq "${WWW_HOSTNAME}" or http.host eq "${WS_HOSTNAME}") and http.request.method eq "GET" and `,
      ),
    ).toBe(true);
    expect(isBlockedCrawler('curl/8.9.1', { method: 'POST', pathname: '/graphql' })).toBe(false);
  });

  it('leaves health, .well-known and the API surfaces alone', () => {
    // mobile-ota-production.yml polls ws /health with bare curl while it waits
    // for the backend; a 403 there would stall every OTA publish.
    const localeSegments = ['es', 'fr', 'de', 'it'];
    for (const path of [
      '/health',
      '/health/db',
      '/api/health',
      '/integrations/strava/webhook',
      '/robots.txt',
      '/developers',
      ...localeSegments.map((localeSegment) => `/${localeSegment}/developers`),
    ]) {
      expect(defaultDenyRule.expression).toContain(`http.request.uri.path eq "${path}"`);
      expect(isBlockedCrawler('curl/8.9.1', { method: 'GET', pathname: path })).toBe(false);
    }
    for (const prefix of [
      '/.well-known/',
      '/api/v1/',
      '/v1/',
      '/api/auth/oauth2/',
      '/oauth/',
      '/developers/',
      '/auth/login',
      ...localeSegments.flatMap((localeSegment) => [
        `/${localeSegment}/oauth/`,
        `/${localeSegment}/developers/`,
        `/${localeSegment}/auth/login`,
      ]),
    ]) {
      expect(defaultDenyRule.expression).toContain(`starts_with(http.request.uri.path, "${prefix}")`);
      expect(isBlockedCrawler('Go-http-client/1.1', { method: 'GET', pathname: `${prefix}x` })).toBe(false);
    }
    // Named crawlers stay blocked everywhere: the exemption is for the
    // default-deny only.
    expect(isBlockedCrawler('Lightpanda/1.0', { method: 'POST', pathname: '/health' })).toBe(true);
    expect(isBlockedCrawler('Lightpanda/1.0', { method: 'GET', pathname: '/robots.txt' })).toBe(true);
    expect(isBlockedCrawler('SomeNewBot/1.0', { method: 'GET', pathname: '/robots.txt' })).toBe(false);
  });

  it('runs after the allow rule and before the challenge', () => {
    // The allow rule's skip is what exempts allow-listed agents; this rule
    // has no "unless" of its own.
    const rules = desired.wafRules;
    expect(rules.indexOf(allowRule)).toBeLessThan(rules.indexOf(defaultDenyRule));
    expect(rules.indexOf(blockRule)).toBeLessThan(rules.indexOf(defaultDenyRule));
    expect(rules.indexOf(defaultDenyRule)).toBeLessThan(rules.indexOf(challengeRule));
    expect(rules.indexOf(challengeRule)).toBe(rules.length - 1);
  });

  it('stays inside the 4096-character ruleset expression limit', () => {
    expect(defaultDenyRule.expression.length).toBeLessThan(4096);
  });

  it('balances its parentheses', () => {
    const opens = defaultDenyRule.expression.split('(').length - 1;
    const closes = defaultDenyRule.expression.split(')').length - 1;
    expect(opens).toBe(closes);
  });

  it('never carries a signature token the apps or our servers send', () => {
    for (const appUserAgent of [
      'okhttp/4.12.0',
      'Boardsesh/1 CFNetwork/3860.700.2 Darwin/25.6.0',
      'Dalvik/2.1.0',
      'node',
    ]) {
      for (const token of signatureTokens) {
        expect(appUserAgent.toLowerCase()).not.toContain(token);
      }
    }
  });
});

describe('Perplexity public-guide bot exception (#8122)', () => {
  const exception = desired.wafRules.find((rule) => rule.description === PERPLEXITY_PUBLIC_GUIDES_RULE_DESCRIPTION)!;
  // Parse only the shipped expression's deliberately small grammar, rather than
  // trusting a second copy of the config's path list to decide what matches.
  const expressionParts = exception.expression.match(
    /^\(http\.request\.method eq "([^"]+)" and http\.host eq "([^"]+)" and lower\(http\.user_agent\) contains "([^"]+)" and http\.request\.uri\.path in \{((?:"[^"]+" ?)+)\}\)$/,
  );
  if (!expressionParts) {
    throw new Error('Unexpected public-guide exception grammar');
  }
  const [, allowedMethod, allowedHost, agentToken, pathSet] = expressionParts;
  const allowedPaths = [...pathSet.matchAll(/"([^"]+)"/g)].map(([, path]) => path);
  const matches = (path: string, method = 'GET', host = 'www.boardsesh.com', agent = 'PerplexityBot') =>
    method === allowedMethod &&
    host === allowedHost &&
    agent.toLowerCase().includes(agentToken) &&
    allowedPaths.includes(path);

  it.each([
    '/',
    '/boards',
    '/apps',
    '/apps/kilter',
    '/apps/aurora',
    '/apps/moonboard',
    '/apps/woods',
    '/compare/spray-wall-apps',
    '/sitemap.xml',
    '/sitemaps/app-guides.xml',
    '/robots.txt',
  ])('exempts the public rollout document %s', (path) => {
    expect(matches(path)).toBe(true);
    expect(matches(path, 'GET', 'www.boardsesh.com', 'Mozilla/5.0 (compatible; perplexitybot/1.0)')).toBe(true);
  });

  it.each([
    '/api/auth/session',
    '/auth/login',
    '/settings',
    '/apps/kilter/private',
    '/apps/other',
    '/sitemaps/climbs/1.xml.gz',
    '/b/kilter/40/view/climb-id',
  ])('retains bot protection outside the rollout document %s', (path) => {
    expect(matches(path)).toBe(false);
  });

  it('does not exempt writes, backend hosts, other crawlers or ordinary browsers', () => {
    expect(matches('/apps/kilter', 'POST')).toBe(false);
    expect(matches('/apps/kilter', 'HEAD')).toBe(false);
    expect(matches('/apps/kilter', 'GET', 'ws.boardsesh.com')).toBe(false);
    for (const agent of ['GPTBot', 'ClaudeBot', 'Amzn-SearchBot', 'Mozilla/5.0']) {
      expect(matches('/apps/kilter', 'GET', 'www.boardsesh.com', agent)).toBe(false);
    }
  });

  it('skips only bot protections before the general allow rule can bypass it', () => {
    expect(exception.action).toBe('skip');
    expect(exception.action_parameters).toEqual({ phases: ['http_request_sbfm'] });
    expect(exception.enabled).toBe(true);
    const allowIndex = desired.wafRules.findIndex((rule) => rule.description === CRAWLER_ALLOW_RULE_DESCRIPTION);
    expect(desired.wafRules.indexOf(exception)).toBeLessThan(allowIndex);
    expect(desired.wafRules.length).toBeLessThanOrEqual(5);
  });
});

describe('managed rule ordering and foreign-rule safety', () => {
  const liveRule = (description: string, extra: Partial<RulesetRule> = {}): RulesetRule => ({
    id: `${description}-id`,
    version: '2',
    description,
    expression: 'lower(http.user_agent) contains "stale"',
    action: 'block',
    enabled: true,
    ...extra,
  });

  it('puts a newly added allow rule BEFORE an already-present block rule', () => {
    // The regression this exists for. A rule-by-rule upsert would append the new
    // allow rule after the existing block rule, reversing precedence and blocking
    // Googlebot the moment the config landed.
    const existing = [liveRule(CRAWLER_BLOCK_RULE_DESCRIPTION)];
    const { rules, changed } = upsertCacheRule(existing, desired.wafRules);

    expect(changed).toBe(true);
    expect(rules.map((rule) => rule.description)).toEqual([
      PERPLEXITY_PUBLIC_GUIDES_RULE_DESCRIPTION,
      CRAWLER_ALLOW_RULE_DESCRIPTION,
      CRAWLER_BLOCK_RULE_DESCRIPTION,
      AUTOMATION_DEFAULT_DENY_RULE_DESCRIPTION,
      // Last on purpose: it is the only rule that can catch an ordinary browser
      // string, so both UA verdicts must be reached first.
      BOARD_CONTENT_CHALLENGE_RULE_DESCRIPTION,
    ]);
    // The pre-existing rule keeps its Cloudflare-assigned id rather than being
    // recreated, so its analytics and history survive.
    expect(rules[2].id).toBe(`${CRAWLER_BLOCK_RULE_DESCRIPTION}-id`);
  });

  it('reports an out-of-order group as drift even when each rule matches', () => {
    const reversed = [...desired.wafRules].reverse().map((rule) => ({ ...rule, id: `${rule.description}-id` }));
    const changes = diffManagedRules(reversed, desired.wafRules, 'waf-rule');

    expect(changes).toHaveLength(1);
    expect(changes[0].summary).toContain('out of order');
  });

  it('preserves foreign WAF rules, including the AI-crawler block', () => {
    // The rulesets API PUT replaces the whole phase. Cloudflare 403s ClaudeBot,
    // GPTBot and friends via a rule we do not own; dropping it here would quietly
    // reopen the site to every AI scraper.
    const aiBlock = liveRule('cloudflare-managed: block AI crawlers');
    const other = liveRule('some other custom rule');
    const { rules } = upsertCacheRule([aiBlock, other], desired.wafRules);

    expect(rules).toContain(aiBlock);
    expect(rules).toContain(other);
    expect(rules).toHaveLength(2 + desired.wafRules.length);
    // Foreign rules keep their position ahead of ours, so an existing block still
    // runs first.
    expect(rules.slice(0, 2)).toEqual([aiBlock, other]);
  });

  it('is a no-op when the phase already matches', () => {
    const inSync = desired.wafRules.map((rule, index) => ({ id: `id-${index}`, ...rule }));
    const { rules, changed } = upsertCacheRule(inSync, desired.wafRules);

    expect(changed).toBe(false);
    expect(rules).toBe(inSync);
    expect(diffManagedRules(inSync, desired.wafRules, 'waf-rule')).toEqual([]);
  });
});

describe('deploy-cloudflare workflow wiring', () => {
  const workflow = readFileSync('.github/workflows/production-deploy.yml', 'utf8');
  // No `deploy-web` slice: that job was Vercel's and went with the scrub.
  // `deploy-web-railway` is the web deploy now, and it is sliced in its own test
  // below. Re-adding an indexOf('  deploy-web:') slice here would silently
  // match nothing (indexOf returns -1, slice(-1) yields the last character) and
  // every assertion against it would vacuously pass.
  const cloudflareJob = workflow.slice(workflow.indexOf('  deploy-cloudflare:'), workflow.indexOf('  deploy-app-web:'));
  const applyStep = workflow.slice(
    workflow.indexOf('- name: Apply Cloudflare config'),
    workflow.indexOf('deploy-app-web:'),
  );

  it('never hard-codes --allow-zone-ssl into the apply command', () => {
    // The zone-wide SSL/TLS mode affects every hostname on boardsesh.com — ws,
    // app and www. A routine merge must not be able to change it; only a
    // deliberate manual dispatch can.
    expect(applyStep).toContain('vp run cf:apply -- --apply $ALLOW_ZONE_SSL');
    expect(applyStep).not.toMatch(/run:.*--apply\s+--allow-zone-ssl/);
  });

  it('gates the flag on a workflow_dispatch input, so a push resolves it to empty', () => {
    // `inputs` is null on a push event, so the expression falls through to ''.
    // If this were ever keyed on a repo variable or a secret instead, every
    // merge would start applying zone-wide SSL changes silently.
    expect(applyStep).toMatch(
      /ALLOW_ZONE_SSL: \$\{\{ inputs\.cloudflare_allow_zone_ssl && '--allow-zone-ssl' \|\| '' \}\}/,
    );
  });

  it('declares the input as a boolean defaulting to off', () => {
    const dispatchBlock = workflow.slice(workflow.indexOf('workflow_dispatch:'), workflow.indexOf('concurrency:'));
    expect(dispatchBlock).toContain('cloudflare_allow_zone_ssl:');
    expect(dispatchBlock).toContain('type: boolean');
    expect(dispatchBlock).toContain('default: false');
  });

  it('parses the exact argv the workflow produces, both with and without the flag', () => {
    expect(parseArgs(['--apply'])).toEqual({ apply: true, allowZoneSsl: false, help: false });
    expect(parseArgs(['--apply', '--allow-zone-ssl'])).toEqual({ apply: true, allowZoneSsl: true, help: false });
  });

  it('converges Cloudflare before publishing assets when both targets change', () => {
    const syncJobStart = workflow.indexOf('  sync-static-assets:');
    const buildWebStart = workflow.indexOf('  build-web:');
    expect(syncJobStart).toBeGreaterThan(-1);
    expect(buildWebStart).toBeGreaterThan(syncJobStart);
    const syncJob = workflow.slice(syncJobStart, buildWebStart);

    expect(syncJob).toContain('needs: [detect-changes, deploy-cloudflare]');
    expect(syncJob).toContain('always()');
    const syncJobCondition = syncJob.slice(0, syncJob.indexOf('    runs-on:'));
    expect(syncJobCondition).not.toContain('needs.deploy-cloudflare.result');
    const prerequisiteStep = syncJob.slice(
      syncJob.indexOf('      - name: Require successful Cloudflare prerequisite'),
      syncJob.indexOf('      - uses: actions/checkout@v6'),
    );
    expect(prerequisiteStep).toContain('CLOUDFLARE_DEPLOY_RESULT: ${{ needs.deploy-cloudflare.result }}');
    expect(prerequisiteStep).toContain('success|skipped)');
    expect(prerequisiteStep).toContain('exit 1');
  });

  it('applies Cloudflare independently of the backend deploy', () => {
    expect(cloudflareJob).toContain('needs: [detect-changes]');
    expect(cloudflareJob).not.toContain('needs.deploy-production-backend');
  });

  it('holds the web deploy behind both the Cloudflare apply and the backend', () => {
    // An edge config that has not converged is as wrong in front of the
    // container as it was in front of Vercel. Since the scrub this is the only
    // web deploy, so it carries the whole promotion gate: Cloudflare applied
    // AND the backend live before www moves.
    const railwayWebJob = workflow.slice(
      workflow.indexOf('  deploy-web-railway:'),
      workflow.indexOf('  deploy-cloudflare:'),
    );
    expect(railwayWebJob.length).toBeGreaterThan(200);
    expect(railwayWebJob).toContain('deploy-production-backend,');
    expect(railwayWebJob).toContain('deploy-cloudflare');
    expect(railwayWebJob).toContain("needs.deploy-cloudflare.result == 'success'");
  });
});

describe('token scope guidance', () => {
  // printTokenScopes() is the only place a maintainer sees these lists, so they
  // have to keep pace with the requests the tool makes — and with the other job
  // reading the same Production-environment CLOUDFLARE_API_TOKEN.
  it('names every zone permission the tool calls', () => {
    // One entry per request, reads included: a token missing a read scope fails
    // just as hard as one missing a write. Zone.Zone WAF Edit went missing from this
    // list once while the crawler rules depended on it, so a partially-converged
    // zone was the failure mode rather than a clean error.
    const printed = TOKEN_SCOPES.join('\n');
    expect(printed).toContain('Zone.Zone Read'); // GET /zones?name= (resolve the zone id)
    expect(printed).toContain('Zone.DNS Edit'); // PATCH ws; manage apex and DR records
    expect(printed).toContain('Zone.Cache Rules Edit'); // PUT the cache-settings phase
    expect(printed).toContain('Zone.Zone WAF Edit'); // PUT firewall-custom and http_ratelimit phases
    expect(printed).toContain('http_request_firewall_custom and http_ratelimit phases');
    expect(printed).not.toContain('Zone.Rate Limit Edit');
    expect(printed).toContain('Zone.Zone Settings Read'); // GET /settings/ssl
    expect(printed).toContain('Zone.Zone Settings Edit'); // PATCH /settings/ssl
  });

  it('keeps the Pages scope deploy-app-web needs, and marks it Account-level', () => {
    // The `Account.` prefix is the load-bearing part, not decoration. Cloudflare's
    // permission picker is grouped by resource type, and Cloudflare Pages appears
    // ONLY under Account — never under the zone/domain group where the rest of
    // this token's scopes live. Searching the domain section for it turns up
    // Custom Pages, Page Shield and Page Rules, none of which is Pages, and the
    // resulting token fails `wrangler pages deploy` with
    // Authentication error [code: 10000] while `wrangler whoami` still succeeds.
    expect(SHARED_TOKEN_SCOPES.join('\n')).toContain('Account.Cloudflare Pages Edit');
  });

  it('holds scopes, not prose, so the printed columns stay aligned', () => {
    // Guards shape rather than wording: an explanation parked in either array
    // prints ragged against the indent, and a blank spacer entry prints as
    // trailing whitespace. Reasons belong in comments above the list.
    for (const scope of [...TOKEN_SCOPES, ...SHARED_TOKEN_SCOPES]) {
      expect(scope).toMatch(/^(Zone|Account)\.\S/);
      expect(scope).toContain('—');
    }
  });
});

describe('managed ruleset phases', () => {
  // The bug this registry exists to prevent: the read, the diff and the apply
  // each named the phases independently, and the apply's if/else chain had no
  // else. A third phase wired into two of the three produced a dry-run that
  // reported drift and an apply that wrote nothing while logging "applied".

  it('registers a distinct phase and resource for every managed rule kind', () => {
    const resources = MANAGED_RULE_PHASES.map((phase) => phase.resource);
    const phases = MANAGED_RULE_PHASES.map((phase) => phase.phase);
    expect(new Set(resources).size).toBe(MANAGED_RULE_PHASES.length);
    expect(new Set(phases).size).toBe(MANAGED_RULE_PHASES.length);
    expect(phases).toContain(RATE_LIMIT_RULE_PHASE);
  });

  it('resolves every registered resource, and throws rather than skipping an unknown one', () => {
    for (const phase of MANAGED_RULE_PHASES) {
      expect(resolveRulePhase(phase.resource)).toBe(phase);
    }
    // The mutant this kills: returning undefined (or falling through) here is
    // what made the old apply loop silently skip a whole phase.
    expect(() => resolveRulePhase('nope' as (typeof MANAGED_RULE_PHASES)[number]['resource'])).toThrowError(
      /No managed ruleset phase registered/,
    );
  });

  it('plans a change for drift in EVERY registered phase, not just the first two', () => {
    // Walks the registry rather than naming phases, so a phase added later is
    // covered by this test the day it is added.
    for (const phase of MANAGED_RULE_PHASES) {
      const live = inSyncLiveState();
      // Empty this one phase; every other phase stays in sync.
      const drifted: LiveState = { ...live, rules: { ...live.rules, [phase.resource]: [] } };
      const changes = buildPlan(desired, drifted, { allowZoneSsl: false });
      expect(
        changes.some((change) => change.resource === phase.resource),
        `${phase.resource} drift produced no planned change`,
      ).toBe(true);
    }
  });

  it('preserves foreign rules in every phase, including a foreign rate-limit rule', () => {
    // The PUT replaces the whole phase, so anything not merged through is deleted.
    for (const phase of MANAGED_RULE_PHASES) {
      const foreign = foreignRule(`foreign-${phase.resource}`);
      const { rules } = upsertCacheRule([foreign], [...phase.selectDesired(desired)]);
      expect(rules).toContain(foreign);
      expect(rules).toHaveLength(1 + phase.selectDesired(desired).length);
    }
  });
});

describe('climb-view rate-limit rule', () => {
  const rateLimitRule = desired.rateLimitRules.find(
    (rule) => rule.description === CLIMB_VIEW_RATE_LIMIT_RULE_DESCRIPTION,
  );

  it('is declared, and blocks — the only action the Free plan allows', () => {
    // `log` is Enterprise-only and this zone is Free/Pro, so `managed_challenge`
    // is the gentlest action available: a real browser passes it transparently,
    // a headless crawler mostly does not. Shipping straight to `block` on a
    // guessed threshold would throttle a gym full of climbers behind one NAT.
    expect(rateLimitRule).toBeDefined();
    expect(rateLimitRule?.action).toBe('block');
    expect(rateLimitRule?.enabled).toBe(true);
  });

  it('keeps the mitigation timeout within the Free-plan ceiling', () => {
    // mitigation_timeout below Business is capped at 10s (Free) / 60s (Pro).
    // The zone is confirmed Free, so pin to the Free ceiling.
    expect(rateLimitRule?.ratelimit.mitigation_timeout).toBe(10);
  });

  it('pins the counting period to the Free plan’s only allowed value', () => {
    // Production rejected period: 60 with `not entitled to use the period 60,
    // can only use a period among [10]` — Free accepts only a 10s window. A
    // re-tune back to 60 must fail here, not with a 400 on apply.
    expect(rateLimitRule?.ratelimit.period).toBe(10);
    // 30 per 10s (~180/min) keeps headroom for the ~60/min-per-IP-per-colo
    // intent given the expression can't exclude prefetches on this plan (see
    // the expression test below), so a list-page browser's prefetch burst
    // counts too, on top of the burstier 10s window itself.
    expect(rateLimitRule?.ratelimit.requests_per_period).toBe(60);
  });

  it('keys the counter on the client IP and the required colo characteristic', () => {
    // Cloudflare rejects a non-Enterprise rate-limit rule that omits cf.colo.id.
    expect(rateLimitRule?.ratelimit.characteristics).toEqual(['ip.src', 'cf.colo.id']);
  });

  it('covers every climb-view URL shape on www, including the locale prefixes', () => {
    // A pattern per route tree would miss whichever tree is added next, so the
    // rule matches the /view/ segment that all of them share.
    const expression = rateLimitRule?.expression ?? '';
    expect(expression).toContain(`http.host eq "${WWW_HOSTNAME}"`);
    expect(expression).toContain('"/view/"');
    // Host-scoped: a future origin on ws must not inherit it.
    expect(expression).not.toContain(WS_HOSTNAME);
  });

  it('never references request headers, which the Free plan rejects', () => {
    // A prior revision added `http.request.headers.names[*] ==
    // "next-router-prefetch"` to skip Next.js prefetches, and production
    // apply rejected it: `not entitled: the use of field
    // http.request.headers.names is not allowed, an higher Advanced Rate
    // Limiting plan is required`. Guard against that regressing.
    const expression = rateLimitRule?.expression ?? '';
    expect(expression).not.toContain('http.request.headers');
  });

  it('treats a threshold change as drift', () => {
    // Without ratelimit in the comparison the rule is write-once: re-tuning
    // requests_per_period would diff clean and never reach the zone.
    const live = matchingLiveRules(desired.rateLimitRules)[0];
    expect(cacheRuleMatches(live, desired.rateLimitRules[0])).toBe(true);

    const retuned = {
      ...desired.rateLimitRules[0],
      ratelimit: { ...desired.rateLimitRules[0].ratelimit, requests_per_period: 45 },
    };
    expect(cacheRuleMatches(live, retuned)).toBe(false);
  });
});

describe('apex → www redirect (#4655)', () => {
  const redirectRule = desired.redirectRules.find((rule) => rule.description === APEX_REDIRECT_RULE_DESCRIPTION);

  it('registers the dynamic-redirect phase, so the read, diff and apply all cover it', () => {
    // The registry is the single array all three iterate. A phase declared
    // anywhere else gets planned and never written, or written and never
    // planned — the exact bug MANAGED_RULE_PHASES exists to prevent.
    const entry = MANAGED_RULE_PHASES.find((phase) => phase.resource === 'redirect-rule');
    expect(entry?.phase).toBe(DYNAMIC_REDIRECT_RULE_PHASE);
    expect(DYNAMIC_REDIRECT_RULE_PHASE).toBe('http_request_dynamic_redirect');
    expect(entry && resolveRulePhase('redirect-rule')).toBe(entry);
    expect(entry && [...entry.selectDesired(desired)]).toEqual(desired.redirectRules);
  });

  it('points the apex at Cloudflare rather than at an origin', () => {
    // Originless by design: the record exists so Cloudflare terminates the
    // request and the rule below answers it. `192.0.2.0` is one of the two
    // addresses Cloudflare documents for exactly this — RFC 5737 TEST-NET-1,
    // reserved and never routed, so a packet that escaped the proxy goes
    // nowhere real.
    expect(apexDnsRecord).toEqual({
      management: 'full',
      name: 'boardsesh.com',
      type: 'A',
      content: '192.0.2.0',
      ttl: 1,
      proxied: true,
    });
    expect(APEX_ORIGINLESS_ADDRESS).toBe('192.0.2.0');
    // Grey-clouding it would leave the apex resolving to an unroutable address
    // with nothing in front of it, i.e. the domain goes dark.
    expect(apexDnsRecord.proxied).toBe(true);
  });

  it('keeps the record TYPE the live apex already has, so the apply is in place', () => {
    // The apex is an existing DNS-only A record to Vercel. Declaring the AAAA
    // placeholder instead would make the apply change the record's type, which
    // either lands a second record beside the A — split-brain, some resolvers
    // on Vercel unproxied and some on Cloudflare — or leans on the API
    // accepting a type change in place. Neither belongs in a production apply.
    expect(apexDnsRecord.type).toBe(liveVercelApexDnsRecord().type);
  });

  it('plans the flip off Vercel as content + proxied only', () => {
    const change = diffDnsRecord(apexDnsRecord, liveVercelApexDnsRecord());

    expect(change?.dnsName).toBe(APEX_HOSTNAME);
    expect(change?.detail).toContain('content 76.76.21.21 → 192.0.2.0');
    expect(change?.detail).toContain('proxied false → true');
    // No type change: that is the whole point of the A-record placeholder.
    expect(change?.detail).not.toContain('type ');
    // No settings block on this record, so nothing to say about flattening.
    expect(change?.detail).not.toContain('flatten_cname');
  });

  it('writes the apex body without a settings block', () => {
    expect(fullyManagedDnsBody(apexDnsRecord)).toEqual({
      type: 'A',
      name: 'boardsesh.com',
      content: '192.0.2.0',
      ttl: 1,
      proxied: true,
    });
  });

  it('sends a 301 to www, rebuilding the path and preserving the query', () => {
    // Cloudflare's single-redirect shape: the payload nests under
    // action_parameters.from_value, and target_url is EITHER { value } for a
    // fixed destination or { expression } for a computed one — never both.
    expect(redirectRule).toEqual({
      description: APEX_REDIRECT_RULE_DESCRIPTION,
      expression: 'http.host eq "boardsesh.com"',
      action: 'redirect',
      action_parameters: {
        from_value: {
          status_code: 301,
          target_url: { expression: 'concat("https://www.boardsesh.com", http.request.uri.path)' },
          preserve_query_string: true,
        },
      },
      enabled: true,
    });
    // preserve_query_string is what carries `?a=1`, which is why the expression
    // only rebuilds the path. Cloudflare's rules language has no ternary
    // operator, so assembling the query inside the expression is not an option.
    expect(redirectRule?.action_parameters.from_value.target_url.expression).not.toContain('uri.query');
  });

  it('matches the apex and nothing else on the zone', () => {
    // http.host is the request Host header. Every other name on this zone —
    // www, ws, assets, app, updates — has to keep serving itself.
    const expression = redirectRule?.expression ?? '';
    for (const host of [WWW_HOSTNAME, WS_HOSTNAME, ASSETS_HOSTNAME, 'app.boardsesh.com', 'updates.boardsesh.com']) {
      expect(expression).not.toContain(`"${host}"`);
    }
    expect(expression).toContain(`"${APEX_HOSTNAME}"`);
  });

  it('keeps the marker distinct from every other managed rule', () => {
    // Identity is the description marker, across all phases: a collision would
    // make the upsert treat one rule as another and silently drop it.
    const everyDescription = MANAGED_RULE_PHASES.flatMap((phase) =>
      phase.selectDesired(desired).map((rule) => rule.description),
    );
    expect(new Set(everyDescription).size).toBe(everyDescription.length);
    expect(APEX_REDIRECT_RULE_DESCRIPTION).toContain('boardsesh:apex-to-www');
  });

  it('round-trips through the phase upsert: create, then no-op', () => {
    const created = upsertCacheRule([], [...desired.redirectRules]);
    expect(created.changed).toBe(true);
    expect(created.rules).toHaveLength(desired.redirectRules.length);
    expect(created.rules[0]).toMatchObject({
      description: APEX_REDIRECT_RULE_DESCRIPTION,
      action: 'redirect',
      action_parameters: desired.redirectRules[0].action_parameters,
    });

    const live = matchingLiveRules([...desired.redirectRules]);
    expect(cacheRuleMatches(live[0], desired.redirectRules[0])).toBe(true);
    expect(upsertCacheRule(live, [...desired.redirectRules]).changed).toBe(false);
    expect(diffManagedRules(live, desired.redirectRules, 'redirect-rule')).toEqual([]);
  });

  it('treats a changed status code as drift', () => {
    // The redirect payload lives entirely in action_parameters, so if that were
    // dropped from the comparison the rule would be write-once and a later
    // 301 → 302 edit would diff clean and never reach the zone.
    const live = matchingLiveRules([...desired.redirectRules])[0];
    const asDeclared = desired.redirectRules[0];
    const temporary = {
      ...asDeclared,
      action_parameters: {
        from_value: { ...asDeclared.action_parameters.from_value, status_code: 302 as unknown as 301 },
      },
    };
    expect(cacheRuleMatches(live, temporary)).toBe(false);
  });

  it('preserves a foreign redirect rule when it writes its own', () => {
    // The PUT replaces the WHOLE phase. Any redirect someone added by hand — a
    // vanity URL, a campaign link — is deleted unless it is merged through.
    const foreignRedirect: RulesetRule = {
      id: 'foreign-redirect-id',
      version: '1',
      description: 'hand-made vanity redirect',
      expression: '(http.request.uri.path eq "/discord")',
      action: 'redirect',
      action_parameters: { from_value: { status_code: 302, target_url: { value: 'https://discord.gg/boardsesh' } } },
      enabled: true,
    };

    const { rules } = upsertCacheRule([foreignRedirect], [...desired.redirectRules]);

    expect(rules[0]).toBe(foreignRedirect);
    expect(rules).toHaveLength(1 + desired.redirectRules.length);
    expect(rules.at(-1)?.description).toBe(APEX_REDIRECT_RULE_DESCRIPTION);
  });

  it('plans the redirect rule when the phase is empty', () => {
    const drifted: LiveState = { ...inSyncLiveState(), rules: { ...inSyncRules(), 'redirect-rule': [] } };
    const changes = buildPlan(desired, drifted, { allowZoneSsl: false });

    expect(changes.map((change) => change.resource)).toEqual(['redirect-rule']);
    expect(changes[0].summary).toContain('Redirect rule');
    expect(changes[0].summary).toContain('missing — will create');
  });

  it('names the Cloudflare permission the phase needs', () => {
    // Without it, deploy-cloudflare 403s on THIS phase only: the cache, WAF and
    // rate-limit phases apply and the zone is left half-converged.
    expect(TOKEN_SCOPES.join('\n')).toContain('Zone.Single Redirect Edit');
    expect(TOKEN_SCOPES.join('\n')).not.toContain('Zone.Dynamic Redirect Edit');
  });
});

describe('the apply loop, driven end to end against a stubbed Cloudflare API', () => {
  // Every test above this one checks a pure function. None of them can see the
  // failure that actually matters: a plan that reports drift and an apply loop
  // that never issues the write. This drives the real entry point and asserts
  // on the requests it makes.
  interface RecordedRequest {
    method: string;
    pathname: string;
    body: Record<string, unknown> | undefined;
  }

  const phaseEntrypoint = (phase: string) => `/client/v4/zones/zone-1/rulesets/phases/${phase}/entrypoint`;

  const otherApexRecord = (id: string, type: string, content: string): LiveDnsRecord => ({
    id,
    name: APEX_HOSTNAME,
    type,
    content,
    ttl: 1,
    proxied: false,
  });

  /** DNS as the zone answers today: everything converged except the apex, which is passed in. */
  function dnsResponses(apexRecord: LiveDnsRecord): Record<string, LiveDnsRecord[]> {
    return {
      [WS_HOSTNAME]: [liveDnsRecord()],
      [ASSETS_HOSTNAME]: [liveAssetsDnsRecord()],
      [WWW_HOSTNAME]: [liveWwwDnsRecord()],
      [DOCS_HOSTNAME]: [liveDocsDnsRecord()],
      [API_HOSTNAME]: [liveApiDnsRecord()],
      [API_RAILWAY_VERIFY_HOSTNAME]: [liveApiVerifyDnsRecord()],
      [DR_PRIMARY_HOSTNAME]: [liveDrPrimaryDnsRecord()],
      // The apex carries the mail and verification records every zone has.
      // Cloudflare returns them from the same by-name lookup, and they must not
      // make the address record look ambiguous and fail the whole run.
      [APEX_HOSTNAME]: [
        otherApexRecord('apex-txt-id', 'TXT', 'v=spf1 -all'),
        apexRecord,
        otherApexRecord('apex-mx-id', 'MX', '10 mx.example.com'),
        otherApexRecord('apex-caa-id', 'CAA', '0 issue "letsencrypt.org"'),
      ],
    };
  }

  /** Stub the API with every managed phase EMPTY, so all of them are drift. */
  function stubCloudflareApi(
    dnsByName: Record<string, LiveDnsRecord[]>,
    readLifecycleRules: (bucketName: string) => unknown = () => [],
    readCustomDomains: (bucketName: string) => { domain: string; enabled: boolean }[] = () => [],
    phaseResponses: Readonly<Record<string, Response>> = {},
    /** The plan Cloudflare reports for the zone; the declared one unless a test says otherwise. */
    zonePlanId: string = CLOUDFLARE_ZONE_PLAN,
  ): RecordedRequest[] {
    const requests: RecordedRequest[] = [];
    const envelope = (result: unknown) =>
      new Response(JSON.stringify({ success: true, errors: [], messages: [], result }), { status: 200 });

    vi.stubGlobal('fetch', (input: string, init?: { method?: string; body?: string }) => {
      const url = new URL(input);
      const method = init?.method ?? 'GET';
      requests.push({
        method,
        pathname: url.pathname,
        body: init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined,
      });

      if (url.pathname === '/client/v4/zones') {
        return envelope([{ id: 'zone-1', name: desired.zoneName }]);
      }
      if (url.pathname === '/client/v4/zones/zone-1') {
        return (
          phaseResponses[`${method} ${url.pathname}`] ??
          envelope({ id: 'zone-1', name: desired.zoneName, plan: { legacy_id: zonePlanId } })
        );
      }
      if (url.pathname === '/client/v4/zones/zone-1/dns_records') {
        return envelope(dnsByName[url.searchParams.get('name') ?? ''] ?? []);
      }
      if (url.pathname.startsWith('/client/v4/zones/zone-1/dns_records/')) {
        return envelope({});
      }
      if (url.pathname === '/client/v4/zones/zone-1/settings/ssl') {
        return envelope({ id: 'ssl', value: 'strict' });
      }
      if (url.pathname === '/client/v4/zones/zone-1/dns_settings') {
        return envelope({ flatten_all_cnames: false });
      }
      if (url.pathname.includes('/rulesets/phases/')) {
        const response = phaseResponses[`${method} ${url.pathname}`];
        if (response) {
          return response;
        }
        return envelope({ id: 'ruleset-id', rules: [] });
      }
      // R2 is only fetched when CLOUDFLARE_ACCOUNT_ID is set.
      if (url.pathname.endsWith('/r2/buckets')) {
        return envelope({ buckets: desiredR2Buckets.map((bucket) => ({ name: bucket.name })) });
      }
      if (url.pathname.endsWith('/domains/custom')) {
        const bucketName = decodeURIComponent(url.pathname.split('/').at(-3)!);
        return envelope({ domains: method === 'GET' ? readCustomDomains(bucketName) : [] });
      }
      if (url.pathname.endsWith('/domains/managed')) {
        if (method === 'GET') {
          return envelope({ bucketId: 'bucket-id', domain: 'example.r2.dev', enabled: true });
        }
        return envelope({ bucketId: 'bucket-id', domain: 'example.r2.dev', enabled: false });
      }
      if (url.pathname.endsWith('/cors')) {
        // GET returns 404 before a CORS policy exists; PUT creates it.
        if (method === 'GET') {
          return new Response(JSON.stringify({ success: false, errors: [{ code: 10_006, message: 'not found' }] }), {
            status: 404,
          });
        }
        return envelope({});
      }
      if (url.pathname.endsWith('/lifecycle')) {
        const bucketName = decodeURIComponent(url.pathname.split('/').at(-2)!);
        return envelope({ rules: method === 'GET' ? readLifecycleRules(bucketName) : [] });
      }
      throw new Error(`Unstubbed Cloudflare request: ${method} ${url.pathname}`);
    });

    vi.stubEnv('CLOUDFLARE_API_TOKEN', 'test-token');
    // Empty, so the run exercises the resolve-zone-id-by-name path too.
    vi.stubEnv('CLOUDFLARE_ZONE_ID', '');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    return requests;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('writes EVERY registered rule phase, so a phase can never be planned but not applied', async () => {
    const requests = stubCloudflareApi(dnsResponses(liveApexDnsRecord()));

    expect(await runCloudflareApply(['--apply'])).toBe(0);

    const written = requests.filter((request) => request.method === 'PUT').map((request) => request.pathname);
    for (const phase of MANAGED_RULE_PHASES) {
      expect(written, `${phase.phase} was planned but never written`).toContain(phaseEntrypoint(phase.phase));
    }
    // One PUT per phase, not one per drifted rule — the rulesets API only offers
    // a whole-phase write.
    expect(written).toHaveLength(MANAGED_RULE_PHASES.length);
  });

  it.each([
    ['the compression phase', COMPRESSION_RULE_PHASE],
    ['a long-standing phase', CACHE_RULE_PHASE],
  ])('fails the run when %s refuses its write', async (_label, refusedPhase) => {
    stubCloudflareApi(dnsResponses(liveApexDnsRecord()), undefined, undefined, {
      [`PUT ${phaseEntrypoint(refusedPhase)}`]: refusedPhaseResponse(403),
    });

    await expect(runCloudflareApply(['--apply'])).rejects.toThrow();
  });

  it('converges each R2 bucket once, however many attributes drifted', async () => {
    const requests = stubCloudflareApi(dnsResponses(liveApexDnsRecord()));
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'account-1');

    expect(await runCloudflareApply(['--apply'])).toBe(0);

    const attaches = requests.filter(
      (request) => request.method === 'POST' && request.pathname.endsWith('/domains/custom'),
    );
    const assetsAttaches = attaches.filter((request) => request.pathname.includes('/boardsesh-static-assets/'));
    expect(assetsAttaches).toHaveLength(1);
    expect(assetsAttaches[0].body).toMatchObject({ domain: ASSETS_HOSTNAME });
    const publicBuckets = desiredR2Buckets.filter((bucket) => bucket.customDomain !== null);
    expect(attaches).toHaveLength(publicBuckets.length);

    const managedDomainPuts = requests.filter(
      (request) => request.method === 'PUT' && request.pathname.endsWith('/domains/managed'),
    );
    expect(managedDomainPuts).toHaveLength(desiredR2Buckets.length);
    expect(managedDomainPuts.every((request) => request.body?.enabled === false)).toBe(true);

    const corsPuts = requests.filter((request) => request.method === 'PUT' && request.pathname.endsWith('/cors'));
    expect(corsPuts).toHaveLength(desiredR2Buckets.filter((bucket) => bucket.cors).length);

    const assetChangeLogs = vi
      .mocked(console.log)
      .mock.calls.map(([message]) => message)
      .filter((message) => typeof message === 'string' && message.includes('R2 boardsesh-static-assets:'));
    expect(assetChangeLogs.filter((message) => message.startsWith('[cf-apply] applied:'))).toHaveLength(1);
    expect(assetChangeLogs.filter((message) => message.startsWith('[cf-apply] skipped:'))).toHaveLength(2);
  });

  it('attaches live assets while retaining the existing staging custom domain', async () => {
    const requests = stubCloudflareApi(
      dnsResponses(liveApexDnsRecord()),
      () => [],
      (bucketName) =>
        bucketName === 'boardsesh-static-assets' ? [{ domain: ASSETS_STAGING_HOSTNAME, enabled: true }] : [],
    );
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'account-1');

    expect(await runCloudflareApply(['--apply'])).toBe(0);

    const assetsCustomDomainPath = '/client/v4/accounts/account-1/r2/buckets/boardsesh-static-assets/domains/custom';
    const domainMutations = requests.filter(
      (request) => request.pathname.startsWith(assetsCustomDomainPath) && request.method !== 'GET',
    );
    expect(domainMutations).toEqual([
      {
        method: 'POST',
        pathname: assetsCustomDomainPath,
        body: { domain: ASSETS_HOSTNAME, zoneId: 'zone-1', enabled: true },
      },
    ]);
  });

  it.each([
    { ...USER_EXPORT_LIFECYCLE_RULE, conditions: { prefix: 'spray-walls/' } },
    {
      id: 'foreign-export-expiry',
      enabled: true,
      conditions: { prefix: '' },
      deleteObjectsTransition: { condition: { type: 'Age', maxAge: 86_400 } },
    },
  ] satisfies R2LifecycleRule[])(
    'keeps applying security changes while lifecycle ownership is blocked by $id',
    async (conflictingRule) => {
      const requests = stubCloudflareApi(dnsResponses(liveApexDnsRecord()), (bucketName) =>
        bucketName === 'boardsesh-user-private' ? [conflictingRule] : [],
      );
      vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'account-1');

      expect(await runCloudflareApply(['--apply'])).toBe(1);

      const privateBucketPath = '/client/v4/accounts/account-1/r2/buckets/boardsesh-user-private';
      expect(requests).toContainEqual({
        method: 'PUT',
        pathname: `${privateBucketPath}/domains/managed`,
        body: { enabled: false },
      });
      // Only the blocked bucket is held back: another bucket's own rule still converges.
      const lifecyclePuts = requests
        .filter((request) => request.method === 'PUT' && request.pathname.endsWith('/lifecycle'))
        .map((request) => request.pathname.split('/').at(-2));
      expect(lifecyclePuts).toEqual(['boardsesh-ota-backups', 'boardsesh-store-creatives', 'boardsesh-ota-sourcemaps']);
      expect(
        requests.some((request) => request.method === 'POST' && request.pathname.endsWith('/domains/custom')),
      ).toBe(true);
      expect(requests.some((request) => request.method === 'PUT' && request.pathname.endsWith('/cors'))).toBe(true);
    },
  );

  it.each(['overlap', 'unreadable'])(
    'continues security changes and exits nonzero when a fresh lifecycle read becomes %s',
    async (freshRead) => {
      let privateReads = 0;
      const requests = stubCloudflareApi(dnsResponses(liveApexDnsRecord()), (bucketName) => {
        if (bucketName !== 'boardsesh-user-private') {
          return [];
        }
        privateReads += 1;
        if (privateReads === 1) {
          return [USER_EXPORT_LIFECYCLE_RULE];
        }
        return freshRead === 'unreadable'
          ? null
          : [
              USER_EXPORT_LIFECYCLE_RULE,
              {
                id: 'added-during-apply',
                enabled: true,
                conditions: { prefix: 'user-data-exports/climber/' },
                deleteObjectsTransition: { condition: { type: 'Age', maxAge: 86_400 } },
              },
            ];
      });
      vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'account-1');

      expect(await runCloudflareApply(['--apply'])).toBe(1);

      expect(privateReads).toBe(2);
      expect(requests).toContainEqual({
        method: 'PUT',
        pathname: '/client/v4/accounts/account-1/r2/buckets/boardsesh-user-private/domains/managed',
        body: { enabled: false },
      });
      // Only the blocked bucket is held back: another bucket's own rule still converges.
      const lifecyclePuts = requests
        .filter((request) => request.method === 'PUT' && request.pathname.endsWith('/lifecycle'))
        .map((request) => request.pathname.split('/').at(-2));
      expect(lifecyclePuts).toEqual(['boardsesh-ota-backups', 'boardsesh-store-creatives', 'boardsesh-ota-sourcemaps']);
    },
  );

  it('preserves existing configuration rules when disabling email obfuscation for the two marketing pages', async () => {
    const pathname = phaseEntrypoint('http_config_settings');
    const foreign = {
      id: 'operator-managed-id',
      ref: 'operator-managed',
      description: 'Disable Rocket Loader for the app',
      expression: '(http.host eq "app.boardsesh.com")',
      action: 'set_config',
      action_parameters: { rocket_loader: false },
      enabled: true,
    };
    const requests = stubCloudflareApi(dnsResponses(liveApexDnsRecord()), undefined, undefined, {
      [`GET ${pathname}`]: Response.json({ success: true, result: { id: 'configuration-id', rules: [foreign] } }),
    });

    expect(await runCloudflareApply(['--apply'])).toBe(0);
    expect(requests.filter((request) => request.pathname === pathname)).toEqual([
      { method: 'GET', pathname, body: undefined },
      {
        method: 'PUT',
        pathname,
        body: {
          rules: [
            foreign,
            {
              description: MARKETING_EMAIL_RULE_DESCRIPTION,
              expression:
                '(http.host eq "www.boardsesh.com" and http.request.method in {"GET" "HEAD"} and http.request.uri.path in {"/" "/apps/kilter"})',
              action: 'set_config',
              action_parameters: { email_obfuscation: false },
              enabled: true,
            },
          ],
        },
      },
    ]);
  });

  function refusedPhaseResponse(status: number): Response {
    // The production 403 on http_config_settings had a message and no numeric error code.
    const resolveMessage = () => {
      if (status === 400) {
        return 'invalid expression' as const;
      }
      if (status === 500) {
        return 'internal error' as const;
      }
      return 'request is not authorized' as const;
    };
    const message = resolveMessage();
    return Response.json({ success: false, errors: [{ message }] }, { status });
  }

  function stubUnreadableConfig(apex: LiveDnsRecord): RecordedRequest[] {
    const phaseRules = inSyncRules();
    const phaseResponses = Object.fromEntries(
      MANAGED_RULE_PHASES.map(({ phase, resource }) => [
        `GET ${phaseEntrypoint(phase)}`,
        phase === CONFIGURATION_RULE_PHASE
          ? refusedPhaseResponse(403)
          : Response.json({ success: true, result: { rules: phaseRules[resource] } }),
      ]),
    );
    return stubCloudflareApi(dnsResponses(apex), undefined, undefined, phaseResponses);
  }

  it('applies outstanding apex DNS drift and reports the unreadable configuration rule as unapplied', async () => {
    const requests = stubUnreadableConfig(liveVercelApexDnsRecord());

    expect(await runCloudflareApply(['--apply'])).toBe(0);

    expect(requests).toContainEqual({
      method: 'GET',
      pathname: phaseEntrypoint(CONFIGURATION_RULE_PHASE),
      body: undefined,
    });
    expect(requests.filter(({ method }) => method !== 'GET')).toEqual([
      {
        method: 'PATCH',
        pathname: '/client/v4/zones/zone-1/dns_records/apex-dns-record-id',
        body: { type: 'A', name: APEX_HOSTNAME, content: APEX_ORIGINLESS_ADDRESS, ttl: 1, proxied: true },
      },
    ]);
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/unapplied.*http_config_settings/i));
    expect(console.log).not.toHaveBeenCalledWith(expect.stringMatching(/zone converged/i));
  });

  it.each([
    { args: [], status: 1 },
    { args: ['--apply'], status: 0 },
  ])('reports an unreadable configuration phase when everything else is in sync ($args)', async ({ args, status }) => {
    const requests = stubUnreadableConfig(liveApexDnsRecord());

    expect(await runCloudflareApply(args)).toBe(status);

    expect(requests.filter(({ method }) => method !== 'GET')).toEqual([]);
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/unreadable and unapplied.*http_config_settings/i));
    expect(console.warn).not.toHaveBeenCalledWith(expect.stringMatching(/(?:was|were) still applied/i));
    expect(console.log).not.toHaveBeenCalledWith(expect.stringMatching(/In sync — nothing to do|zone converged/i));
  });

  it.each([401, 403])('reports a configuration write refusal (HTTP %i) as partial convergence', async (status) => {
    const pathname = phaseEntrypoint(CONFIGURATION_RULE_PHASE);
    const requests = stubCloudflareApi(dnsResponses(liveVercelApexDnsRecord()), undefined, undefined, {
      [`PUT ${pathname}`]: refusedPhaseResponse(status),
    });

    expect(await runCloudflareApply(['--apply'])).toBe(0);

    expect(requests.filter((request) => request.pathname === pathname).map(({ method }) => method)).toEqual([
      'GET',
      'PUT',
    ]);
    expect(requests).toContainEqual(
      expect.objectContaining({ method: 'PATCH', pathname: '/client/v4/zones/zone-1/dns_records/apex-dns-record-id' }),
    );
    expect(console.warn).not.toHaveBeenCalledWith(expect.stringMatching(/(?:was|were) still applied/i));
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/unapplied.*http_config_settings/i));
    expect(console.log).not.toHaveBeenCalledWith(expect.stringMatching(/zone converged/i));
  });

  it.each([400, 500])('fails the run when the configuration write returns HTTP %i', async (status) => {
    stubCloudflareApi(dnsResponses(liveApexDnsRecord()), undefined, undefined, {
      [`PUT ${phaseEntrypoint(CONFIGURATION_RULE_PHASE)}`]: refusedPhaseResponse(status),
    });

    await expect(runCloudflareApply(['--apply'])).rejects.toThrow(
      new RegExp(`PUT .*http_config_settings.*HTTP ${status}`),
    );
    expect(console.log).not.toHaveBeenCalledWith(expect.stringMatching(/zone converged/i));
  });

  it.each(MANAGED_RULE_PHASES.filter(({ phase }) => phase !== CONFIGURATION_RULE_PHASE))(
    'stops before every write when the existing $phase phase refuses its read',
    async ({ phase }) => {
      const requests = stubCloudflareApi(dnsResponses(liveVercelApexDnsRecord()), undefined, undefined, {
        [`GET ${phaseEntrypoint(phase)}`]: refusedPhaseResponse(403),
      });

      await expect(runCloudflareApply(['--apply'])).rejects.toThrow(new RegExp(`GET .*${phase}.*HTTP 403`));
      expect(requests.filter(({ method }) => method !== 'GET')).toEqual([]);
    },
  );

  it('sends the apex redirect rule verbatim in the dynamic-redirect PUT', async () => {
    const requests = stubCloudflareApi(dnsResponses(liveApexDnsRecord()));

    await runCloudflareApply(['--apply']);

    const redirectPut = requests.find(
      (request) => request.method === 'PUT' && request.pathname === phaseEntrypoint(DYNAMIC_REDIRECT_RULE_PHASE),
    );
    expect(redirectPut?.body).toEqual({ rules: desired.redirectRules });
  });

  it('converges the apex off Vercel without tripping over its TXT, MX and CAA siblings', async () => {
    const requests = stubCloudflareApi(dnsResponses(liveVercelApexDnsRecord()));

    expect(await runCloudflareApply(['--apply'])).toBe(0);

    const apexPatch = requests.find(
      (request) => request.method === 'PATCH' && request.pathname.endsWith('/dns_records/apex-dns-record-id'),
    );
    // PATCH, not POST: the apex record already exists and keeps its id, so the
    // Vercel A record is updated in place rather than joined by a second one.
    expect(apexPatch?.body).toEqual({
      type: 'A',
      name: APEX_HOSTNAME,
      content: APEX_ORIGINLESS_ADDRESS,
      ttl: 1,
      proxied: true,
    });
    // www and ws are already converged, so nothing else on the zone is touched,
    // and nothing is CREATED anywhere.
    expect(requests.filter((request) => request.method === 'PATCH' || request.method === 'POST')).toHaveLength(1);
    expect(requests.some((request) => request.method === 'POST')).toBe(false);
  });

  it('aborts before any write when the apex holds two address records', async () => {
    // With the address-type filter in place, TXT/MX/CAA siblings are ignored —
    // but an A AND an AAAA at the apex is a real conflict. Picking one would
    // silently converge half the zone's resolvers onto a black hole, so the
    // read fails closed, and it runs before every mutation.
    const both = dnsResponses(liveVercelApexDnsRecord());
    both[APEX_HOSTNAME] = [
      ...both[APEX_HOSTNAME],
      liveApexDnsRecord({ id: 'apex-aaaa-id', type: 'AAAA', content: '100::' }),
    ];
    const requests = stubCloudflareApi(both);
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(runCloudflareApply(['--apply'])).rejects.toThrow('ambiguous');

    expect(requests.every((request) => request.method === 'GET')).toBe(true);
  });

  it('mutates nothing on a dry-run, and still reports the drift with a non-zero exit', async () => {
    const requests = stubCloudflareApi(dnsResponses(liveVercelApexDnsRecord()));

    expect(await runCloudflareApply([])).toBe(1);

    expect(requests.every((request) => request.method === 'GET')).toBe(true);
  });

  /** Every rule description sent in the PUT to one phase. */
  function writtenDescriptions(requests: RecordedRequest[], phase: string): string[] {
    const write = requests.find((request) => request.method === 'PUT' && request.pathname === phaseEntrypoint(phase));
    const rules = (write?.body?.rules ?? []) as RulesetRule[];
    return rules.map((rule) => rule.description ?? '');
  }

  // Every expectation below is derived from CLOUDFLARE_ZONE_PLAN, so moving the
  // zone to another plan is a one-line change to that constant.
  const descriptionsOf = (rules: readonly { description: string }[]) => rules.map((rule) => rule.description);

  it('reads the plan first, lists every withheld rule, and writes only what the plan holds', async () => {
    const requests = stubCloudflareApi(dnsResponses(liveApexDnsRecord()));
    const logged = vi.mocked(console.log);

    expect(await runCloudflareApply(['--apply'])).toBe(0);

    // The plan read comes before any phase read, so a plan mismatch stops the
    // run before it has looked at, let alone written, anything else.
    const planRead = requests.findIndex((request) => request.pathname === '/client/v4/zones/zone-1');
    const firstPhaseRead = requests.findIndex((request) => request.pathname.includes('/rulesets/phases/'));
    expect(planRead).toBeGreaterThan(-1);
    expect(planRead).toBeLessThan(firstPhaseRead);

    const printed = logged.mock.calls.map((call) => String(call[0])).join('\n');
    expect(printed).toContain(`[cf-apply] Plan: ${CLOUDFLARE_ZONE_PLAN}`);
    for (const rule of withheldCloudflareRules) {
      expect(printed).toContain(`"${rule.description}" needs the ${rule.minimumPlan} plan`);
    }

    // A rule over the plan's quota is a 400 for the whole phase.
    const writtenRateLimits = writtenDescriptions(requests, RATE_LIMIT_RULE_PHASE);
    const writtenWafRules = writtenDescriptions(requests, WAF_RULE_PHASE);
    expect(writtenRateLimits).toEqual(descriptionsOf(desiredCloudflareState.rateLimitRules));
    expect(writtenWafRules).toEqual(descriptionsOf(desiredCloudflareState.wafRules));
    expect(writtenRateLimits.length).toBeLessThanOrEqual(ZONE_PLAN_RULE_QUOTAS[CLOUDFLARE_ZONE_PLAN].rateLimitRules);
    expect(writtenWafRules.length).toBeLessThanOrEqual(ZONE_PLAN_RULE_QUOTAS[CLOUDFLARE_ZONE_PLAN].customRules);
    for (const rule of withheldCloudflareRules) {
      expect([...writtenRateLimits, ...writtenWafRules]).not.toContain(rule.description);
    }
  });

  it('writes only what the declared plan holds when the zone was upgraded but the config was not', async () => {
    const livePlan = 'enterprise';
    const requests = stubCloudflareApi(dnsResponses(liveApexDnsRecord()), undefined, undefined, {}, livePlan);

    expect(await runCloudflareApply(['--apply'])).toBe(0);

    const allowedByLivePlan = withheldCloudflareRules.filter((rule) => zonePlanAllows(livePlan, rule.minimumPlan));
    if (allowedByLivePlan.length > 0) {
      const warned = vi
        .mocked(console.warn)
        .mock.calls.map((call) => String(call[0]))
        .join('\n');
      expect(warned).toContain(
        `The zone is on the ${livePlan} plan, which has room for ${allowedByLivePlan.length} withheld rule(s)`,
      );
      expect(warned).toContain(`to '${livePlan}' to apply them`);
    }
    expect(writtenDescriptions(requests, RATE_LIMIT_RULE_PHASE)).toEqual(
      descriptionsOf(desiredCloudflareState.rateLimitRules),
    );
    expect(writtenDescriptions(requests, WAF_RULE_PHASE)).toEqual(descriptionsOf(desiredCloudflareState.wafRules));
  });

  it('carries on with the declared plan when Cloudflare will not say which plan the zone is on', async () => {
    stubCloudflareApi(dnsResponses(liveApexDnsRecord()), undefined, undefined, {
      'GET /client/v4/zones/zone-1': refusedPhaseResponse(403),
    });
    const warned = vi.mocked(console.warn);

    expect(await runCloudflareApply(['--apply'])).toBe(0);
    expect(warned.mock.calls.map((call) => String(call[0])).join('\n')).toContain(
      `Could not read the zone's plan (got nothing); using CLOUDFLARE_ZONE_PLAN = '${CLOUDFLARE_ZONE_PLAN}'.`,
    );
  });

  it('makes no write, and reads no phase, when the declared plan is dearer than the zone', async () => {
    const requests = stubCloudflareApi(dnsResponses(liveVercelApexDnsRecord()), undefined, undefined, {}, 'free');

    await expect(runCloudflareApply(['--apply'], 'enterprise')).rejects.toThrowError(
      /The zone is on the free plan, but CLOUDFLARE_ZONE_PLAN .* says 'enterprise'/,
    );
    expect(requests.every((request) => request.method === 'GET')).toBe(true);
    expect(requests.some((request) => request.pathname.includes('/rulesets/phases/'))).toBe(false);
  });

  it('makes no write when dashboard rules would push a phase past the plan quota', async () => {
    // The live custom-rule phase already holds every declared rule plus enough
    // hand-made ones that the PUT would exceed the quota by one.
    const quota = ZONE_PLAN_RULE_QUOTAS[CLOUDFLARE_ZONE_PLAN].customRules;
    const handMade = Array.from({ length: quota - desiredCloudflareState.wafRules.length + 1 }, (_, index) => ({
      ...foreignRule(`dashboard-${index}`),
      action: 'block',
      action_parameters: undefined,
    }));
    const liveWafPhase = Response.json({
      success: true,
      errors: [],
      messages: [],
      result: { id: 'waf-ruleset', rules: [...matchingLiveRules(desiredCloudflareState.wafRules), ...handMade] },
    });
    const requests = stubCloudflareApi(dnsResponses(liveVercelApexDnsRecord()), undefined, undefined, {
      [`GET ${phaseEntrypoint(WAF_RULE_PHASE)}`]: liveWafPhase,
    });

    await expect(runCloudflareApply(['--apply'])).rejects.toThrowError(
      new RegExp(
        `${WAF_RULE_PHASE} would hold ${quota + 1} WAF custom rules \\(${handMade.length} not managed here, ` +
          `${desiredCloudflareState.wafRules.length} declared\\), but the ${CLOUDFLARE_ZONE_PLAN} plan allows ${quota}`,
      ),
    );
    // The apex record drifts in this fixture, so a run that got past the
    // check would have written it.
    expect(requests.every((request) => request.method === 'GET')).toBe(true);
  });

  it('makes no write when a cache update would exceed the live plan quota', async () => {
    const plan = CLOUDFLARE_ZONE_PLAN;
    const limit = ZONE_PLAN_RULE_QUOTAS[plan].cacheRules;
    const otherRules = Array.from({ length: limit - desired.cacheRules.length + 1 }, (_, index) =>
      foreignRule(`dashboard-cache-${index}`),
    );
    const liveCachePhase = Response.json({
      success: true,
      result: { id: 'cache-ruleset', rules: [...matchingLiveRules(desired.cacheRules.slice(1)), ...otherRules] },
    });
    const requests = stubCloudflareApi(dnsResponses(liveVercelApexDnsRecord()), undefined, undefined, {
      [`GET ${phaseEntrypoint(CACHE_RULE_PHASE)}`]: liveCachePhase,
    });

    await expect(runCloudflareApply(['--apply'])).rejects.toThrowError(
      `${CACHE_RULE_PHASE} would hold ${limit + 1} cache rules (${otherRules.length} not managed here, ` +
        `${desired.cacheRules.length} declared), but the ${plan} plan allows ${limit}. Nothing was written.`,
    );
    expect(requests.every((request) => request.method === 'GET')).toBe(true);
  });

  it('replaces an already-deployed standalone image rule in the same cache phase write on a paid zone', async () => {
    const cacheRules = matchingLiveRules(desired.cacheRules);
    const shareCard = { ...cacheRules[0], expression: OG_CACHE_EXPRESSION };
    const standalone = {
      ...shareCard,
      id: 'legacy-partner-image',
      description: LEGACY_PARTNER_IMAGES_CACHE_RULE_DESCRIPTION,
      expression: PARTNER_IMAGES_CACHE_EXPRESSION,
    };
    const dashboardRule = foreignRule('dashboard-cache');
    const entrypoint = phaseEntrypoint(CACHE_RULE_PHASE);
    const requests = stubCloudflareApi(
      dnsResponses(liveApexDnsRecord()),
      undefined,
      undefined,
      {
        [`GET ${entrypoint}`]: Response.json({
          success: true,
          result: { id: 'cache-ruleset', rules: [shareCard, ...cacheRules.slice(1), standalone, dashboardRule] },
        }),
      },
      'pro',
    );

    expect(await runCloudflareApply(['--apply'])).toBe(0);
    const writes = requests.filter((request) => request.method === 'PUT' && request.pathname === entrypoint);
    expect(writes).toHaveLength(1);
    const writtenRules = writes[0].body?.rules;
    expect(writtenRules).toHaveLength(cacheRules.length + 1);
    expect(writtenRules).toContainEqual(
      expect.objectContaining({ id: shareCard.id, expression: ogCacheRule.expression }),
    );
    expect(writtenRules).toContainEqual(
      expect.objectContaining({ id: dashboardRule.id, expression: dashboardRule.expression }),
    );
    expect(writtenRules).not.toContainEqual(expect.objectContaining({ id: standalone.id }));
  });
});

describe('www list + climb-view HTML cache rule (#4652)', () => {
  const htmlCacheRule = desired.cacheRules.find((rule) => rule.description === WWW_HTML_CACHE_RULE_DESCRIPTION);
  const expression = htmlCacheRule?.expression ?? '';

  /** Pull a `['a', 'b']`-shaped literal out of a repo source file, so a drift guard reads the real list. */
  function stringArrayLiteral(source: string, declaration: string): string[] {
    const match = source.match(new RegExp(`${declaration} = \\[([\\s\\S]*?)\\]`));
    if (!match) {
      throw new Error(`Could not find "${declaration}" — the drift guard is reading the wrong file`);
    }
    return [...match[1].matchAll(/'([^']+)'/g)].map((quoted) => quoted[1]);
  }

  it('is declared, eligible for cache, and leaves both TTLs to the origin', () => {
    // bypass_by_default is the whole safety model: Next overwrites Cache-Control
    // with `private, no-cache, no-store` on these routes and the middleware adds
    // CDN-Cache-Control alongside, which Cloudflare ranks higher — so a response
    // the origin did NOT decorate (a user-specific filter, the sticky-locale
    // 307) arrives with no cacheable directive and bypasses on its own.
    // override_origin would be actively dangerous: it ignores the origin and
    // strips Set-Cookie in order to cache.
    expect(htmlCacheRule).toBeDefined();
    expect(htmlCacheRule?.action).toBe('set_cache_settings');
    expect(htmlCacheRule?.action_parameters.cache).toBe(true);
    expect(htmlCacheRule?.action_parameters.edge_ttl.mode).toBe('bypass_by_default');
    expect(htmlCacheRule?.action_parameters.browser_ttl.mode).toBe('respect_origin');
    expect(htmlCacheRule?.enabled).toBe(true);
  });

  it('is scoped to www and to the two page shapes the middleware decorates', () => {
    expect(expression).toContain(`http.host eq "${WWW_HOSTNAME}"`);
    expect(expression).toContain(`ends_with(http.request.uri.path, "${LIST_PAGE_PATH_SUFFIX}")`);
    expect(expression).toContain(`http.request.uri.path contains "${CLIMB_VIEW_PATH_SEGMENT}"`);
    // Host-scoped, like every other rule here: ws serves /graphql, WebSocket
    // upgrades and the og cards, none of which may become cache-eligible HTML.
    expect(expression).not.toContain(WS_HOSTNAME);
    expect(expression).not.toContain(ASSETS_HOSTNAME);
  });

  it('admits the real board page URLs and nothing else on www', () => {
    const pathPrefixes = buildWwwHtmlCachePathPrefixes();
    const admitted = (pathname: string) => pathPrefixes.some((pathPrefix) => pathname.startsWith(pathPrefix));

    // Both trees, plus locale twins. Lists opt in with origin TTL headers;
    // climb documents opt out with no-store despite matching this URL rule.
    expect(admitted('/kilter/homewall/7x10-full-ride/main_aux/40/list')).toBe(true);
    expect(admitted('/b/some-gym-kilter/40/list')).toBe(true);
    expect(admitted('/de/tension/8/25/15,17/40/view/abc-uuid')).toBe(true);
    expect(admitted('/fr/b/some-gym-kilter/40/view/abc-uuid')).toBe(true);
    // Everything else on www stays out of the rule even before the origin gets
    // a say: a future route ending in /list must not inherit a 24h edge TTL
    // just because it shares a suffix.
    expect(admitted('/gyms/kilter/list')).toBe(false);
    expect(admitted('/setter/marco')).toBe(false);
    expect(admitted('/playlists/abc/list')).toBe(false);
    expect(admitted('/api/v1/kilter/list')).toBe(false);
  });

  it('carries a prefix for every board tree root, in every locale prefix', () => {
    // The middleware tests the first segment of the LOCALE-STRIPPED path against
    // SUPPORTED_BOARDS; Cloudflare cannot strip a prefix, so the rule enumerates
    // the cross product. A board or locale added upstream and not here costs the
    // cache SILENTLY, which is exactly the failure this reads the real lists to
    // catch.
    const schemaBoards = stringArrayLiteral(
      readFileSync('packages/shared-schema/src/types/board-config.ts', 'utf8'),
      'export const SUPPORTED_BOARDS',
    );
    const i18nConfig = readFileSync('packages/shared/i18n/src/config.ts', 'utf8');
    const supportedLocales = stringArrayLiteral(i18nConfig, 'export const SUPPORTED_LOCALES');
    const defaultLocale = i18nConfig.match(/export const DEFAULT_LOCALE: Locale = '([^']+)'/)?.[1];

    expect(schemaBoards.length).toBeGreaterThan(1);
    expect(defaultLocale).toBeDefined();
    // The default locale is served unprefixed, so it is the empty-string entry.
    expect([...WWW_HTML_CACHE_LOCALE_PREFIXES]).toEqual([
      '',
      ...supportedLocales.filter((locale) => locale !== defaultLocale).map((locale) => `/${locale}`),
    ]);
    // `b` is the slug tree's root and has no board of its own. A board www never
    // serves on the numeric path (a spray wall, private by default) is excluded
    // on purpose: edge-caching it would leak one visitor's wall page to the next.
    const excluded: readonly string[] = WWW_HTML_CACHE_EXCLUDED_BOARDS;
    const servedBoards = schemaBoards.filter((board) => !excluded.includes(board));
    expect(servedBoards.length).toBeLessThan(schemaBoards.length);
    expect([...WWW_HTML_CACHE_ROOT_SEGMENTS]).toEqual(['b', ...servedBoards]);

    for (const localePrefix of WWW_HTML_CACHE_LOCALE_PREFIXES) {
      for (const rootSegment of ['b', ...servedBoards]) {
        expect(expression).toContain(`starts_with(http.request.uri.path, "${localePrefix}/${rootSegment}/")`);
      }
      for (const board of excluded) {
        expect(expression).not.toContain(`starts_with(http.request.uri.path, "${localePrefix}/${board}/")`);
      }
    }
  });

  it('bypasses a signed-in request on every session-cookie name variant', () => {
    // The origin does NOT help here: a request carrying a session cookie was
    // measured still getting `CDN-Cache-Control: s-maxage=86400`, so without
    // this clause a signed-in response could populate the shared anonymous
    // entry. Vary is no substitute — Cloudflare ignores it below Enterprise for
    // everything except Accept-Encoding.
    expect(expression).toContain(`not (http.cookie contains "${SESSION_COOKIE_NAME_SUBSTRING}")`);
    // Spelled out as well as interpolated: a constant renamed to something that
    // matches no real cookie would satisfy the interpolated form on its own.
    expect(expression).toContain('not (http.cookie contains "next-auth.session-token")');

    const secureCookies = readFileSync('packages/web/app/lib/auth/secure-cookies.ts', 'utf8');
    const cookieNames = [
      secureCookies.match(/export const SECURE_SESSION_COOKIE_NAME = '([^']+)'/)?.[1],
      secureCookies.match(/export const PLAIN_SESSION_COOKIE_NAME = '([^']+)'/)?.[1],
    ];
    expect(cookieNames).toEqual(['__Secure-next-auth.session-token', 'next-auth.session-token']);
    // One substring has to cover both names — the read path honours either
    // (sessionCookieNameCandidates) — and the `<name>.0`, `<name>.1` chunks
    // next-auth splits an oversized session into.
    for (const cookieName of cookieNames) {
      expect(cookieName).toContain(SESSION_COOKIE_NAME_SUBSTRING);
      expect(`${cookieName}.0`).toContain(SESSION_COOKIE_NAME_SUBSTRING);
    }
  });

  it('bypasses a signed-in request on both first-party session cookie names, secure and plain (#7596)', () => {
    // Under better-auth the legacy cookie stops sliding and ends 30 days after
    // its last write, while the first-party cookie lives on: without these
    // clauses a signed-in response could fill the shared anonymous entry.
    expect(expression).toContain('not (http.cookie contains "boardsesh.session_token")');
    expect(expression).toContain('not (http.cookie contains "boardsesh.bridged_session_token")');
    const codec = readFileSync('packages/shared/auth-protocol/src/browser-session-cookie.ts', 'utf8');
    const baseNames = [codec.match(/login: '([^']+)'/)?.[1], codec.match(/bridged: '([^']+)'/)?.[1]];
    expect(baseNames).toEqual(['boardsesh.session_token', 'boardsesh.bridged_session_token']);
    for (const baseName of baseNames) {
      for (const cookieName of [`__Secure-${baseName}`, `${baseName}`]) {
        expect(FIRST_PARTY_SESSION_COOKIE_NAME_SUBSTRINGS.some((substring) => cookieName.includes(substring))).toBe(
          true,
        );
      }
    }
    // Each name is matched by its own substring: neither covers the other.
    expect('__Secure-boardsesh.bridged_session_token').not.toContain('boardsesh.session_token');
  });

  it('never caches the www auth and token endpoints, whatever they answer (#7596)', () => {
    expect(WWW_API_PATH_PREFIX).toBe('/api/');
    expect(expression).toContain('not starts_with(http.request.uri.path, "/api/")');
    for (const path of ['/api/auth/session', '/api/auth/csrf', '/api/internal/ws-auth']) {
      expect(path.startsWith(WWW_API_PATH_PREFIX)).toBe(true);
    }
    // The only other www cache rule is the board render's own prefix.
    expect(BOARD_RENDER_CACHE_EXPRESSION).toBe(
      '(http.host eq "www.boardsesh.com" and starts_with(http.request.uri.path, "/api/internal/board-render"))',
    );
  });

  it('bypasses RSC requests on BOTH the header and the ?_rsc query', () => {
    // The trap. `RSC: 1` on a list page returns a 307 to `?_rsc` carrying
    // `CDN-Cache-Control: s-maxage=86400` and no Cache-Control, and Cloudflare
    // ignores the response's `Vary: rsc, …` — so that redirect and the HTML
    // document share one cache key. Cached, it bounces every browser off the
    // canonical URL for a day.
    expect(expression).toContain(`not (any(http.request.headers["${RSC_REQUEST_HEADER_NAME}"][*] != ""))`);
    expect(expression).toContain(`not (http.request.uri.query contains "${RSC_QUERY_PARAM}")`);
    // Same reason as the cookie clause: assert the literals, so a constant
    // pointed at the wrong header or param cannot satisfy the interpolated form.
    expect(expression).toContain('not (any(http.request.headers["rsc"][*] != ""))');
    expect(expression).toContain('not (http.request.uri.query contains "_rsc")');
    // Presence, not equality: `RSC: 1` is the only value Next acts on today
    // (measured 2026-09-02 — `RSC: 2` and an empty `RSC:` both return the
    // ordinary 200), and pinning to "1" would let a Next.js change reopen this.
    expect(expression).not.toContain(`http.request.headers["${RSC_REQUEST_HEADER_NAME}"][*] == "1"`);
  });

  it("bypasses a spray wall's ?wall= share link, whatever the origin header says", () => {
    // An unlisted wall's page stops answering 200 the moment it is hidden or made
    // private; an edge copy would keep serving it for a day plus SWR.
    expect(expression).toContain(`not (http.request.uri.query contains "${SPRAY_WALL_CAPABILITY_QUERY}")`);
    expect(expression).toContain('not (http.request.uri.query contains "wall=")');
  });

  it("bypasses a home board's ?invite= share link, whatever the origin header says", () => {
    // The token lets whoever holds it join; a reset must bite on the next
    // request, and no edge entry may be keyed on one.
    expect(expression).toContain(`not (http.request.uri.query contains "${BOARD_INVITE_QUERY}")`);
    expect(expression).toContain('not (http.request.uri.query contains "invite=")');
  });

  it('reads the RSC header through the map accessor, not the field the plan rejects', () => {
    // `http.request.headers.names` is the field production rejected in the
    // http_ratelimit phase: `not entitled: the use of field
    // http.request.headers.names is not allowed, an higher Advanced Rate
    // Limiting plan is required`. That entitlement is rate-limiting-specific
    // (Advanced Rate Limiting), and Cloudflare lists Request Headers among the
    // fields a CACHE rule may use — but there is no reason to reach for the one
    // field with a known rejection when the documented map accessor does the job.
    expect(expression).not.toContain('http.request.headers.names');
    expect(expression).not.toContain('http.request.headers.values');
  });

  it('stays well inside the 4096-character ruleset expression limit', () => {
    // Cloudflare caps a rule expression at 4096 characters and the locale ×
    // board prefix set is a cross product, so it grows multiplicatively. Failing
    // The six-locale prefix set is 3323 characters. Reserve at least 512
    // characters below the real limit, while keeping exact starts_with paths
    // rather than broadening the rule to nested occurrences of board names.
    // Another locale will require deliberate compaction before production apply.
    expect(expression.length).toBeGreaterThan(0);
    expect(expression.length).toBeLessThan(3584);
  });

  it('is planned as a create against a zone that only has the three older rules', () => {
    const olderRules = matchingLiveRules(
      desired.cacheRules.filter((rule) => rule.description !== WWW_HTML_CACHE_RULE_DESCRIPTION),
    );

    const changes = diffManagedRules(olderRules, desired.cacheRules, 'cache-rule');

    expect(changes).toHaveLength(1);
    expect(changes[0].summary).toContain(WWW_HTML_CACHE_RULE_DESCRIPTION);
    expect(changes[0].summary).toContain('missing — will create');
    expect(upsertCacheRule(olderRules, desired.cacheRules).changed).toBe(true);
  });

  it('keeps the og rule first, so the older fixtures still address it by index', () => {
    expect(desired.cacheRules[0].description).toBe(CACHE_RULE_DESCRIPTION);
    // Both rules are present; neither position is load-bearing beyond index 0,
    // which the fixtures above depend on. A new rule goes on the end.
    expect(desired.cacheRules.map((rule) => rule.description)).toContain(WWW_HTML_CACHE_RULE_DESCRIPTION);
  });

  it('still has an origin that sets the header this rule exists to honour', () => {
    // The rule is a no-op the moment the middleware stops emitting
    // CDN-Cache-Control, and a no-op cache rule looks exactly like a working
    // one from the outside.
    const middleware = readFileSync('packages/web/middleware.ts', 'utf8');
    expect(middleware).toContain("response.headers.set('CDN-Cache-Control', cdnCacheValue)");
    expect(middleware).toContain('getListPageCacheTTL');
    // Climb documents carry revocable SSR content; only lists retain this TTL.
    expect(middleware).not.toContain('getClimbViewPageCacheTTL');
    expect(middleware).toContain('isClimbViewRequest');
  });
});

describe('a rule phase this token cannot read', () => {
  it('is skipped rather than planned as empty', () => {
    // The failure this prevents: a 403 read as "phase has no rules" makes the
    // diff say "will create", the apply then PUTs into the same phase and 403s
    // again — and `cf:apply --apply` runs on EVERY production deploy, so a
    // missing scope would take www off the deploy train rather than print a
    // warning. Same concession the R2 read already makes, for the same reason.
    const live: LiveState = {
      dnsRecords: inSyncDnsRecords(),
      rules: emptyRules(),
      sslMode: 'strict',
      flattenAllCnames: false,
      unavailableRulePhases: new Set(['response-header-rule' as const]),
    };

    const changes = buildPlan(desired, live, { allowZoneSsl: false });
    expect(changes.some((change) => change.resource === 'response-header-rule')).toBe(false);
    // Every other phase still plans normally — this is a per-phase concession,
    // not a global one.
    expect(changes.some((change) => change.resource === 'cache-rule')).toBe(true);
  });

  it('keeps all seven established phases mandatory during the configuration-rule permission rollout', () => {
    const optional = MANAGED_RULE_PHASES.filter((phase) => phase.optional).map((phase) => phase.resource);
    expect(optional).toEqual(['configuration-rule']);
    expect(MANAGED_RULE_PHASES.filter((phase) => !phase.optional)).toHaveLength(7);
  });
});

describe('diffR2Bucket', () => {
  const MEDIA = {
    name: 'boardsesh-user-media',
    customDomain: 'media.boardsesh.com',
    r2DevDomainEnabled: false,
  } as const;
  const PRIVATE = { name: 'boardsesh-user-private', customDomain: null, r2DevDomainEnabled: false } as const;

  function live(
    name: string,
    customDomains: string[] = [],
    cors: R2Cors | null = null,
    corsRuleCount = cors ? 1 : 0,
    r2DevDomainEnabled = false,
  ) {
    return {
      name,
      exists: true,
      customDomains: customDomains.map((domain) => ({ domain, enabled: true })),
      r2DevDomainEnabled,
      cors,
      corsRuleCount,
    };
  }

  it('plans a create when the bucket is absent', () => {
    const changes = diffR2Bucket(MEDIA, null);
    expect(changes).toHaveLength(1);
    expect(changes[0].summary).toContain('missing — will create');
    expect(changes[0].r2BucketName).toBe('boardsesh-user-media');
    expect(changes[0].blocked).toBeUndefined();
  });

  it('does not plan the domain in the same pass as the create', () => {
    // The domain call needs the bucket to exist; the next run attaches it.
    expect(
      diffR2Bucket(MEDIA, {
        name: MEDIA.name,
        exists: false,
        customDomains: [],
        r2DevDomainEnabled: false,
        cors: null,
      }),
    ).toHaveLength(1);
  });

  it('attaches a missing custom domain to a public bucket', () => {
    const changes = diffR2Bucket(MEDIA, live(MEDIA.name));
    expect(changes).toHaveLength(1);
    expect(changes[0].summary).toContain('will attach media.boardsesh.com');
  });

  it('is a no-op once the public bucket serves its domain', () => {
    expect(diffR2Bucket(MEDIA, live(MEDIA.name, ['media.boardsesh.com']))).toEqual([]);
  });

  it('enables a declared custom domain that is attached but disabled', () => {
    const disabledDomain = {
      ...live(MEDIA.name),
      customDomains: [{ domain: 'media.boardsesh.com', enabled: false }],
    };
    const changes = diffR2Bucket(MEDIA, disabledDomain);
    expect(changes).toHaveLength(1);
    expect(changes[0].summary).toContain('will enable media.boardsesh.com');
  });

  it('disables the independent r2.dev URL on every declared bucket', () => {
    for (const desiredBucket of [MEDIA, PRIVATE]) {
      const changes = diffR2Bucket(desiredBucket, live(desiredBucket.name, [], null, 0, true));
      expect(changes.some((change) => change.summary.includes('will disable public r2.dev URL'))).toBe(true);
      expect(changes.find((change) => change.summary.includes('r2.dev'))?.blocked).toBeUndefined();
    }
  });

  it('is a no-op for a private bucket with no domain', () => {
    expect(diffR2Bucket(PRIVATE, live(PRIVATE.name))).toEqual([]);
  });

  it('BLOCKS when a bucket declared private has grown a custom domain', () => {
    // R2 has no object ACLs and no bucket policies, so a custom domain
    // publishes every object — and this bucket holds user data exports. The
    // tool refuses to auto-detach: it shouts and leaves the decision to a human.
    const changes = diffR2Bucket(PRIVATE, live(PRIVATE.name, ['oops.boardsesh.com']));
    expect(changes).toHaveLength(1);
    expect(changes[0].blocked).toBe(true);
    expect(changes[0].summary).toContain('declared PRIVATE but serves oops.boardsesh.com');
    expect(changes[0].detail).toContain('custom domain publishes every object');
  });

  it('reports only the private-domain block when r2.dev is also enabled', () => {
    const changes = diffR2Bucket(PRIVATE, live(PRIVATE.name, ['oops.boardsesh.com'], null, 0, true));
    expect(changes).toHaveLength(1);
    expect(changes[0].blocked).toBe(true);
    expect(changes[0].summary).not.toContain('r2.dev');
  });

  const ASSETS = {
    name: 'boardsesh-static-assets',
    customDomain: 'assets-r2.boardsesh.com',
    r2DevDomainEnabled: false,
    cors: { allowedOrigins: ['*'], allowedMethods: ['GET', 'HEAD'], maxAgeSeconds: 86_400 },
  } as const satisfies R2BucketDesired;

  it('plans CORS when the bucket has none', () => {
    // The state a freshly created bucket is in. Without this the catalogue would
    // move to a host that answers board-background fetches with no ACAO header.
    const changes = diffR2Bucket(ASSETS, live(ASSETS.name, [ASSETS.customDomain]));
    expect(changes).toHaveLength(1);
    expect(changes[0].summary).toContain('will set CORS');
    expect(changes[0].detail).toContain('no CORS policy');
  });

  it('is a no-op once CORS matches, regardless of list order', () => {
    const reordered = { allowedOrigins: ['*'], allowedMethods: ['HEAD', 'GET'], maxAgeSeconds: 86_400 } as const;
    expect(diffR2Bucket(ASSETS, live(ASSETS.name, [ASSETS.customDomain], reordered))).toEqual([]);
  });

  it('plans CORS again when the live policy has drifted', () => {
    const drifted = {
      allowedOrigins: ['https://www.boardsesh.com'],
      allowedMethods: ['GET', 'HEAD'],
      maxAgeSeconds: 86_400,
    } as const;
    const changes = diffR2Bucket(ASSETS, live(ASSETS.name, [ASSETS.customDomain], drifted));
    expect(changes).toHaveLength(1);
    expect(changes[0].detail).toContain('https://www.boardsesh.com');
  });

  it('BLOCKS rather than collapsing a multi-rule CORS policy', () => {
    // The write is a whole-policy PUT. Comparing rules[0] and then writing one
    // rule would delete every other rule the bucket carried, silently, on the
    // first converge that saw a mismatch.
    const first = { allowedOrigins: ['*'], allowedMethods: ['GET', 'HEAD'], maxAgeSeconds: 86_400 } as const;
    const changes = diffR2Bucket(ASSETS, live(ASSETS.name, [ASSETS.customDomain], first, 3));
    expect(changes).toHaveLength(1);
    expect(changes[0].blocked).toBe(true);
    expect(changes[0].summary).toContain('has 3 CORS rules');
  });

  it('reports unmanaged CORS rules through one predicate the apply shares', () => {
    // The apply re-derives what to do from (desired, live) rather than walking
    // the plan, so a blocked CORS change alone does not stop the write: a
    // NON-blocked change on the same bucket (an unattached custom domain) still
    // routes through applyR2Bucket. Both callers ask this, so they cannot drift.
    const policy = { allowedOrigins: ['*'], allowedMethods: ['GET', 'HEAD'], maxAgeSeconds: 86_400 } as const;
    expect(r2CorsHasUnmanagedRules(ASSETS, live(ASSETS.name, [], policy, 3))).toBe(true);
    expect(r2CorsHasUnmanagedRules(ASSETS, live(ASSETS.name, [], policy, 1))).toBe(false);
    // Undeclared CORS is never "unmanaged rules" — there is nothing to overwrite.
    expect(r2CorsHasUnmanagedRules(MEDIA, live(MEDIA.name, [], policy, 3))).toBe(false);
  });

  it('leaves an undeclared CORS policy alone', () => {
    // `cors` omitted means "not managed here", not "no CORS". This tool must not
    // be able to clear a policy something else set deliberately.
    const someoneElses = {
      allowedOrigins: ['https://example.com'],
      allowedMethods: ['GET'],
      maxAgeSeconds: 10,
    } as const;
    expect(diffR2Bucket(MEDIA, live(MEDIA.name, ['media.boardsesh.com'], someoneElses))).toEqual([]);
  });

  it('never plans a delete, whatever the live state', () => {
    const everyState = [
      diffR2Bucket(MEDIA, null),
      diffR2Bucket(MEDIA, live(MEDIA.name, ['stale.boardsesh.com'])),
      diffR2Bucket(PRIVATE, live(PRIVATE.name, ['oops.boardsesh.com'])),
    ].flat();
    for (const change of everyState) {
      expect(change.summary.toLowerCase()).not.toContain('delete');
      expect(change.summary.toLowerCase()).not.toContain('remove');
    }
  });
});

describe('desiredR2Buckets', () => {
  it('keeps the exports bucket domain-less', () => {
    const exportsBucket = desiredR2Buckets.find((bucket) => bucket.name === 'boardsesh-user-private');
    expect(exportsBucket?.customDomain).toBeNull();
  });

  it('never gives the private bucket a public domain', () => {
    // The assertion that matters is about `boardsesh-user-private`, not about a
    // count: R2 has no object ACLs, so a custom domain on that bucket would
    // publish every user data export in it. Public buckets are expected to grow.
    const byName = new Map(desiredR2Buckets.map((bucket) => [bucket.name, bucket]));
    expect(byName.get('boardsesh-user-private')?.customDomain).toBeNull();
    expect(byName.get('boardsesh-user-media')?.customDomain).toBe('media.boardsesh.com');
  });

  it('attaches the verified static-assets bucket to the unchanged public hostname', () => {
    const assets = desiredR2Buckets.find((bucket) => bucket.name === 'boardsesh-static-assets');
    expect(assets?.customDomain).toBe(ASSETS_HOSTNAME);
    expect(assets?.customDomain).not.toBe(ASSETS_STAGING_HOSTNAME);
  });

  it('declares CORS on the bucket the board workers fetch from', () => {
    // Measured 2026-09-15: Tigris returns `access-control-allow-origin: *` on
    // every response; R2 returns no ACAO at all without a policy. Moving the
    // catalogue without this would break every board background fetch.
    const assets = desiredR2Buckets.find((bucket) => bucket.name === 'boardsesh-static-assets');
    expect(assets?.cors?.allowedMethods).toEqual(['GET', 'HEAD']);
    // '*' rather than an origin list, deliberately — Cloudflare does not key its
    // cache on Vary below Enterprise, so a per-origin answer would be served to
    // whichever origin lost the race. See PUBLIC_READ_CORS.
    expect(assets?.cors?.allowedOrigins).toEqual(['*']);
  });

  it('prepares public snapshots and serves OTA objects from their own host', () => {
    const snapshots = desiredR2Buckets.find((bucket) => bucket.name === 'boardsesh-board-snapshots');
    const ota = desiredR2Buckets.find((bucket) => bucket.name === 'boardsesh-ota-v3');

    expect(snapshots?.customDomain).toBe(SNAPSHOTS_HOSTNAME);
    expect(snapshots?.cors).toEqual({
      allowedOrigins: ['*'],
      allowedMethods: ['GET', 'HEAD'],
      maxAgeSeconds: 86_400,
    });
    expect(ota?.customDomain).toBe(OTA_ASSETS_HOSTNAME);
    // r2.dev stays off: the custom domain is the only public path, so the
    // cache and compression rules below apply to every public read.
    expect(ota?.r2DevDomainEnabled).toBe(false);
  });

  it('edge-caches and compresses the whole OTA assets host', () => {
    // `cas/<sha256>` keys have no file extension and are stored as
    // application/octet-stream, so neither Cloudflare default applies: without
    // these two rules every bundle is an uncached, uncompressed 20.9 MB read.
    const cacheRule = desired.cacheRules.find((rule) => rule.description === OTA_ASSETS_CACHE_RULE_DESCRIPTION);
    const compressionRule = desired.compressionRules.find(
      (rule) => rule.description === OTA_ASSETS_COMPRESSION_RULE_DESCRIPTION,
    );

    expect(cacheRule?.expression).toBe(`http.host eq "${OTA_ASSETS_HOSTNAME}"`);
    expect(cacheRule?.action_parameters).toEqual({
      cache: true,
      edge_ttl: { mode: 'bypass_by_default' },
      browser_ttl: { mode: 'respect_origin' },
    });
    expect(compressionRule).toEqual({
      description: OTA_ASSETS_COMPRESSION_RULE_DESCRIPTION,
      expression: `http.host eq "${OTA_ASSETS_HOSTNAME}"`,
      action: 'compress_response',
      action_parameters: { algorithms: [{ name: 'brotli' }, { name: 'gzip' }] },
      enabled: true,
    });
  });

  it('prefers Brotli only for public Next scripts and styles with both transport fallbacks', () => {
    const compressionRule = desired.compressionRules.find(
      (rule) => rule.description === NEXT_STATIC_COMPRESSION_RULE_DESCRIPTION,
    );
    expect(NEXT_STATIC_COMPRESSION_EXPRESSION).toBe(
      '(http.host in {"www.boardsesh.com" "assets.boardsesh.com" "assets-r2.boardsesh.com"}' +
        ' and http.request.method in {"GET" "HEAD"}' +
        ' and starts_with(http.request.uri.path, "/_next/static/")' +
        ' and (ends_with(http.request.uri.path, ".js")' +
        ' or ends_with(http.request.uri.path, ".mjs")' +
        ' or ends_with(http.request.uri.path, ".css")))',
    );
    expect(compressionRule).toEqual({
      description: NEXT_STATIC_COMPRESSION_RULE_DESCRIPTION,
      expression: NEXT_STATIC_COMPRESSION_EXPRESSION,
      action: 'compress_response',
      action_parameters: { algorithms: [{ name: 'brotli' }, { name: 'zstd' }, { name: 'gzip' }] },
      enabled: true,
    });
  });

  it('reconciles Next compression preference without changing the OTA policy', () => {
    const existing = matchingLiveRules(desired.compressionRules);
    const otaBefore = existing.find((rule) => rule.description === OTA_ASSETS_COMPRESSION_RULE_DESCRIPTION);
    const drifted = existing.map((rule) =>
      rule.description === NEXT_STATIC_COMPRESSION_RULE_DESCRIPTION
        ? { ...rule, action_parameters: { algorithms: [{ name: 'zstd' }, { name: 'brotli' }, { name: 'gzip' }] } }
        : rule,
    );
    const differences = diffManagedRules(drifted, desired.compressionRules, 'compression-rule');
    expect(differences).toHaveLength(1);
    expect(differences[0].summary).toContain(NEXT_STATIC_COMPRESSION_RULE_DESCRIPTION);
    const reconciled = upsertCacheRule(drifted, desired.compressionRules);
    expect(reconciled.rules.find((rule) => rule.description === OTA_ASSETS_COMPRESSION_RULE_DESCRIPTION)).toMatchObject(
      {
        id: otaBefore?.id,
        ...desired.compressionRules.find((rule) => rule.description === OTA_ASSETS_COMPRESSION_RULE_DESCRIPTION),
      },
    );
    expect(diffManagedRules(reconciled.rules, desired.compressionRules, 'compression-rule')).toEqual([]);
  });

  it('plans the compression rule in its own phase and re-plans a changed algorithm list', () => {
    expect(MANAGED_RULE_PHASES.find((phase) => phase.resource === 'compression-rule')?.phase).toBe(
      COMPRESSION_RULE_PHASE,
    );

    const missing = diffManagedRules([], desired.compressionRules, 'compression-rule');
    expect(missing).toHaveLength(2);
    expect(missing[0].summary).toContain('missing — will create');

    const gzipOnly = matchingLiveRules(desired.compressionRules).map((rule) => ({
      ...rule,
      action_parameters: { algorithms: [{ name: 'gzip' }] },
    }));
    expect(diffManagedRules(gzipOnly, desired.compressionRules, 'compression-rule')).toHaveLength(2);
    expect(
      diffManagedRules(matchingLiveRules(desired.compressionRules), desired.compressionRules, 'compression-rule'),
    ).toEqual([]);
  });

  it('caches snapshot paths and sets CORS independently of request headers', () => {
    const cacheRule = desired.cacheRules.find((rule) => rule.expression.includes(SNAPSHOTS_HOSTNAME));
    const corsRule = desired.responseHeaderRules.find((rule) => rule.expression.includes(SNAPSHOTS_HOSTNAME));

    expect(cacheRule?.expression).toContain('starts_with(http.request.uri.path, "/board-snapshots/")');
    expect(cacheRule?.action_parameters.edge_ttl?.mode).toBe('bypass_by_default');
    expect(corsRule?.action_parameters.headers['access-control-allow-origin']).toEqual({
      operation: 'set',
      value: '*',
    });
  });
});

describe('isAuthorizationError', () => {
  class FakeCfError extends Error {
    constructor(readonly status: number) {
      super('cf');
      this.name = 'CloudflareApiRequestError';
    }
  }

  it.each([401, 403])('treats HTTP %d as a missing scope', (status) => {
    // A token that has not been granted Account.Workers R2 Storage must skip
    // R2 and leave the zone converge alone, not fail the production deploy.
    expect(isAuthorizationError(new CloudflareApiRequestError('nope', status, []))).toBe(true);
  });

  it.each([404, 429, 500, 502])('treats HTTP %d as a real fault', (status) => {
    expect(isAuthorizationError(new CloudflareApiRequestError('boom', status, []))).toBe(false);
  });

  it('does not match a look-alike error from elsewhere', () => {
    // Name-based matching would let an unrelated 403 silently disable the guard.
    expect(isAuthorizationError(new FakeCfError(403))).toBe(false);
    expect(isAuthorizationError(new Error('403'))).toBe(false);
    expect(isAuthorizationError(null)).toBe(false);
  });
});

describe('share-card and partner climb image cache rule', () => {
  it('caches share cards and bearer-free climb image URLs according to their origin headers', () => {
    expect(PARTNER_IMAGES_CACHE_EXPRESSION).toBe(
      `(http.host eq "${BACKEND_API_HOSTNAME}" and starts_with(http.request.uri.path, "/v1/images/"))`,
    );
    expect(OG_CACHE_EXPRESSION).toBe(`(http.host eq "${WS_HOSTNAME}" and starts_with(http.request.uri.path, "/og/"))`);
    expect(ogCacheRule.expression).toBe(`(${OG_CACHE_EXPRESSION} or ${PARTNER_IMAGES_CACHE_EXPRESSION})`);
    expect(ogCacheRule.enabled).toBe(true);
    // The origin sends `public, max-age=N, s-maxage=N` on an image and
    // `no-store` on every error, so honouring it caches the first only.
    expect(ogCacheRule.action_parameters).toEqual({
      cache: true,
      edge_ttl: { mode: 'bypass_by_default' },
      browser_ttl: { mode: 'respect_origin' },
    });
  });

  it('updates the existing share-card rule and keeps the dashboard rule within the Free plan quota', () => {
    const dashboardRule = foreignRule('dashboard-cache');
    const live = inSyncLiveState();
    const cacheRules = live.rules['cache-rule'].map((rule) =>
      rule.description === CACHE_RULE_DESCRIPTION ? { ...rule, expression: OG_CACHE_EXPRESSION } : rule,
    );
    const liveRules = [...cacheRules, dashboardRule];
    const production = { ...live, rules: { ...live.rules, 'cache-rule': liveRules } };
    expect(ruleQuotaProblems(desired, production, 'free')).toEqual([]);

    const { rules, changed } = upsertCacheRule(liveRules, desired.cacheRules);
    expect(changed).toBe(true);
    expect(rules).toHaveLength(liveRules.length);
    expect(rules[0]).toMatchObject({ id: cacheRules[0].id, expression: ogCacheRule.expression });
    expect(rules.at(-1)).toBe(dashboardRule);
  });

  it('plans retirement alone when the combined rule is already live', () => {
    const liveRules = matchingLiveRules(desired.cacheRules);
    const standalone = {
      ...liveRules[0],
      id: 'legacy-partner-image',
      description: LEGACY_PARTNER_IMAGES_CACHE_RULE_DESCRIPTION,
      expression: PARTNER_IMAGES_CACHE_EXPRESSION,
    };
    const duplicateRules = [...liveRules, standalone];
    expect(diffManagedRules(duplicateRules, desired.cacheRules, 'cache-rule')).toEqual([
      expect.objectContaining({ summary: expect.stringContaining('will remove standalone rule') }),
    ]);
    const merged = upsertCacheRule(duplicateRules, desired.cacheRules);
    expect(diffManagedRules(merged.rules, desired.cacheRules, 'cache-rule')).toEqual([]);
    expect(upsertCacheRule(duplicateRules, desired.cacheRules.slice(1)).rules).toContain(standalone);
  });
});

describe('anonymous marketing HTML cache rule (#8140)', () => {
  const rule = desired.cacheRules.find(
    (candidate) => candidate.description === WWW_MARKETING_HTML_CACHE_RULE_DESCRIPTION,
  );
  const expression = WWW_MARKETING_HTML_CACHE_EXPRESSION;

  it('uses a separate bounded rule and honors origin cache headers', () => {
    expect(rule?.enabled).toBe(true);
    expect(rule?.expression).toBe(expression);
    expect(rule?.action_parameters).toEqual({
      cache: true,
      edge_ttl: { mode: 'bypass_by_default' },
      browser_ttl: { mode: 'respect_origin' },
    });
    expect(expression.length).toBeLessThan(3584);
    expect(desired.cacheRules.length).toBeLessThanOrEqual(10);
  });
  it('admits only the exact published unprefixed documents', () => {
    const paths = [...expression.matchAll(/http.request.uri.path in \{([^}]+)\}/g)].flatMap((match) =>
      [...match[1].matchAll(/"([^"]+)"/g)].map((quoted) => quoted[1]),
    );
    expect(paths).toEqual([
      '/',
      '/apps',
      '/apps/kilter',
      '/apps/aurora',
      '/apps/moonboard',
      '/apps/woods',
      '/compare/spray-wall-apps',
    ]);
    expect(expression).toContain('http.host eq "www.boardsesh.com"');
    expect(expression).toContain('http.request.method in {"GET" "HEAD"}');
    expect(expression).toContain('http.request.uri.query eq ""');
    expect(expression).not.toContain('starts_with');
  });
  it('bypasses credentials and router variants before looking up the document cache', () => {
    for (const cookie of [SESSION_COOKIE_NAME_SUBSTRING, ...FIRST_PARTY_SESSION_COOKIE_NAME_SUBSTRINGS]) {
      expect(expression).toContain(`not (http.cookie contains "${cookie}")`);
    }
    for (const header of [
      'authorization',
      'rsc',
      'next-router-state-tree',
      'next-router-prefetch',
      'next-router-segment-prefetch',
    ]) {
      expect(expression).toContain(`not (any(http.request.headers["${header}"][*] != ""))`);
    }
    expect(expression).toContain('not (http.request.uri.path eq "/" and http.cookie contains "boardsesh-locale")');
  });
});

describe('Claude search path scope at the edge (#8122)', () => {
  const userAgent = 'Mozilla/5.0 (compatible; Claude-SearchBot/1.0)';
  const rules = desired.wafRules.filter((rule) => rule.description !== PERPLEXITY_PUBLIC_GUIDES_RULE_DESCRIPTION);
  const verdict = (pathname: string, agent = userAgent, method = 'GET', host = WWW_HOSTNAME): string => {
    for (const rule of rules) {
      if (evaluateCrawlerExpression(rule.expression, { pathname, userAgent: agent, method, host })) {
        return rule.action === 'skip' ? 'allow' : rule.action;
      }
    }
    return 'allow';
  };

  it.each(['', '/es', '/fr', '/de', '/it', '/zh-CN'])(
    'blocks only the requested entity surfaces under %s',
    (locale) => {
      for (const path of [
        '/b/board/40/view/climb',
        '/b/board/40/list',
        '/b/board/40/list/',
        '/kilter/original/12x12/sets/40/view/climb',
        '/spray/layout/size/sets/40/view/climb',
        '/setter',
        '/setter/jimmy/',
      ]) {
        expect(verdict(`${locale}${path}`)).toBe('block');
        expect(isBlockedCrawler(userAgent, { method: 'GET', pathname: `${locale}${path}` })).toBe(true);
      }
    },
  );
  it.each([
    '/',
    '/apps',
    '/apps/kilter',
    '/apps/aurora',
    '/apps/moonboard',
    '/apps/woods',
    '/compare/spray-wall-apps',
    '/boards',
    '/sitemap.xml',
    '/sitemaps/app-guides.xml',
    '/robots.txt',
    '/gyms',
    '/api/v1/b/board/40/view/climb',
    '/api/og/setter/jimmy',
    '/developers/kilter/list',
    '/gyms/kilter/list',
    '/playlists/abc/list',
    '/setterish/jimmy',
    '/boulder/40/view/climb',
    '/b/board/40/listing',
    '/es/api/v1/kilter/list',
    '/zh-CN/developers/setter/example',
  ])('preserves allowed access to %s through the final rule', (pathname) => {
    expect(verdict(pathname)).toBe('allow');
    expect(isBlockedCrawler(userAgent, { method: 'GET', pathname })).toBe(false);
  });
  it('does not let another allow token override the scoped Claude restriction', () => {
    const mixedAgent = `${userAgent} OAI-SearchBot Googlebot`;
    expect(verdict('/b/board/40/view/climb', mixedAgent)).toBe('block');
    expect(isBlockedCrawler(mixedAgent, { method: 'GET', pathname: '/b/board/40/view/climb' })).toBe(true);
  });
  it('retains other bots and human-triggered fetchers on entity surfaces', () => {
    for (const agent of ['OAI-SearchBot', 'Claude-User', 'Googlebot', 'PerplexityBot', 'Amzn-SearchBot', 'Slackbot']) {
      expect(verdict('/b/board/40/view/climb', agent)).toBe('allow');
      expect(verdict('/setter/jimmy', agent)).toBe('allow');
    }
    expect(verdict('/b/board/40/view/climb', 'GPTBot')).toBe('block');
  });
  it('leaves HEAD, writes and other hostnames outside the new scope', () => {
    for (const method of ['HEAD', 'POST', 'PUT', 'OPTIONS']) {
      expect(
        evaluateCrawlerExpression(CLAUDE_SEARCH_RESTRICTED_EXPRESSION, {
          pathname: '/b/board/40/view/climb',
          userAgent,
          method,
          host: WWW_HOSTNAME,
        }),
      ).toBe(false);
    }
    for (const host of [WS_HOSTNAME, 'app.boardsesh.com', 'assets.boardsesh.com']) {
      expect(verdict('/b/board/40/view/climb', userAgent, 'GET', host)).toBe('allow');
      expect(verdict('/setter/jimmy', userAgent, 'GET', host)).toBe('allow');
    }
  });
  it('preserves the five-rule quota and Free-plan expression limits', () => {
    expect(desired.wafRules).toHaveLength(5);
    for (const rule of desired.wafRules) {
      expect(rule.expression.length).toBeLessThan(4096);
    }
  });
});

/** A numeric `const NAME = 123;` from a backend source file, read as text so no backend module loads here. */
function backendConstant(path: string, name: string): number {
  const match = new RegExp(`const ${name} = ([\\d_]+);`).exec(readFileSync(path, 'utf8'));
  if (!match) {
    throw new Error(`${name} is no longer a numeric constant in ${path}`);
  }
  return Number(match[1].replaceAll('_', ''));
}

const PARTNER_AUTH_HANDLER = 'packages/backend/src/handlers/partner-auth.ts';
const PUBLIC_API_ROUTER = 'packages/backend/src/handlers/public-api/router.ts';

/** True when the declared config holds an exemption rule today (it does once either exempt list has an entry). */
const exemptionDeclared = declaredCloudflareState.wafRules.some(
  (rule) => rule.description === PARTNER_API_FLOOD_EXEMPT_RULE_DESCRIPTION,
);

/** The declared state with an example exemption in its real place, for tests that need one to exist. */
function declaredWithExampleExemption(): CloudflareDesiredState {
  const exemption = partnerApiFloodExemptRules(['203.0.113.7'], ['partner.example']);
  return {
    ...declaredCloudflareState,
    wafRules: [
      ...exemption,
      ...declaredCloudflareState.wafRules.filter(
        (rule) => rule.description !== PARTNER_API_FLOOD_EXEMPT_RULE_DESCRIPTION,
      ),
    ],
  };
}

describe('partner API flood rule (api.boardsesh.com)', () => {
  const floodRule = declaredCloudflareState.rateLimitRules.find(
    (rule) => rule.description === PARTNER_API_FLOOD_RATE_LIMIT_RULE_DESCRIPTION,
  );

  it('counts the whole API host, and reads no field a rate limit below Business may not', () => {
    // The host is the backend service that also serves ws.boardsesh.com, so a
    // flood of made-up paths costs it as much as a flood of real routes.
    expect(API_HOSTNAME).toBe(BACKEND_API_HOSTNAME);
    expect(floodRule?.expression).toBe(`http.host eq "${API_HOSTNAME}"`);
    for (const field of ['http.request.headers', 'ip.src', 'http.request.method', 'http.user_agent']) {
      expect(floodRule?.expression).not.toContain(field);
    }
  });

  it('blocks with a 429 rather than challenging, because an API client cannot run a challenge', () => {
    expect(floodRule?.action).toBe('block');
    expect(floodRule?.enabled).toBe(true);
  });

  it('counts per address and data centre over the same one-minute window as the backend', () => {
    expect(floodRule?.ratelimit.characteristics).toEqual(['ip.src', 'cf.colo.id']);
    const backendWindowMs = backendConstant(
      'packages/backend/src/handlers/partner-rate-limits.ts',
      'PARTNER_LIMIT_WINDOW_MS',
    );
    expect((floodRule?.ratelimit.period ?? 0) * 1000).toBe(backendWindowMs);
    // Pro accepts a 10 or 60 second period and a mitigation of up to an hour.
    expect(floodRule?.ratelimit.period).toBe(60);
    expect(floodRule?.ratelimit.mitigation_timeout).toBe(60);
  });

  it('refuses only an address carrying more than two apps at full budget', () => {
    // Read from the backend source, so raising a backend limit past the edge
    // threshold fails here instead of in production.
    const fullApp =
      backendConstant(PUBLIC_API_ROUTER, 'API_PER_APP') +
      backendConstant(PARTNER_AUTH_HANDLER, 'REFRESH_PER_APP_AND_IP') +
      backendConstant(PARTNER_AUTH_HANDLER, 'TOKEN_PER_APP_AND_IP');
    expect(fullApp).toBe(6660);
    expect(PARTNER_API_FLOOD_REQUESTS_PER_MINUTE).toBeGreaterThan(2 * fullApp);
    // Not a ceiling the backend shares: three full apps behind one address
    // are within every backend limit and over this one.
    expect(PARTNER_API_FLOOD_REQUESTS_PER_MINUTE).toBeLessThan(3 * fullApp);

    const perAddressLimits = [
      backendConstant(PARTNER_AUTH_HANDLER, 'AUTHORIZE_PER_IP'),
      backendConstant(PARTNER_AUTH_HANDLER, 'CONSENT_PER_IP'),
      backendConstant(PARTNER_AUTH_HANDLER, 'BODY_READS_PER_IP'),
      backendConstant(PUBLIC_API_ROUTER, 'INVALID_TOKENS_PER_IP'),
    ];
    expect(Math.max(...perAddressLimits)).toBe(1200);
    expect(PARTNER_API_FLOOD_REQUESTS_PER_MINUTE).toBeGreaterThanOrEqual(10 * Math.max(...perAddressLimits));
    expect(floodRule?.ratelimit.requests_per_period).toBe(PARTNER_API_FLOOD_REQUESTS_PER_MINUTE);
    expect(PARTNER_API_FLOOD_REQUESTS_PER_MINUTE).toBe(15_000);
  });

  it('stays inside the 4096-character expression limit', () => {
    expect(floodRule?.expression.length).toBeLessThan(4096);
    const example = buildPartnerApiFloodExemptExpression(['203.0.113.7'], ['partner.example']);
    expect(example?.length).toBeLessThan(4096);
  });
});

describe('partner API flood exemption', () => {
  it('declares no rule while both exempt lists are empty, so it takes no custom-rule slot', () => {
    expect(partnerApiFloodExemptRules([], [])).toEqual([]);
    expect(buildPartnerApiFloodExemptExpression([], [])).toBeNull();
    expect(exemptionDeclared).toBe(
      PARTNER_API_FLOOD_EXEMPT_ADDRESSES.length + PARTNER_API_FLOOD_EXEMPT_WORKER_ZONES.length > 0,
    );
  });

  it('never exempts the Worker address alone: a Worker must also belong to a listed zone', () => {
    // Every Worker on every Cloudflare account arrives from this address, so
    // exempting it would let any Worker skip the rule.
    const workerEgress = /CLOUDFLARE_WORKER_EGRESS_ADDRESS = '([^']+)'/.exec(
      readFileSync('packages/backend/src/utils/client-ip.ts', 'utf8'),
    )?.[1];
    expect(CLOUDFLARE_WORKER_EGRESS_ADDRESS).toBe(workerEgress);
    expect(PARTNER_API_FLOOD_EXEMPT_ADDRESSES).not.toContain(CLOUDFLARE_WORKER_EGRESS_ADDRESS);
    expect(buildPartnerApiFloodExemptExpression([], ['partner.example'])).toBe(
      `(http.host eq "${API_HOSTNAME}" and ((ip.src eq ${CLOUDFLARE_WORKER_EGRESS_ADDRESS}` +
        ' and cf.worker.upstream_zone in {"partner.example"})))',
    );
  });

  it('matches the Worker zone through the field Cloudflare sets, not the CF-Worker header', () => {
    // Cloudflare adds CF-Worker after custom rules have run, so a rule on the
    // header never matches (developers.cloudflare.com/fundamentals/reference/http-headers/).
    const expression = buildPartnerApiFloodExemptExpression([], ['partner.example']) ?? '';
    expect(expression).toContain('cf.worker.upstream_zone');
    expect(expression).not.toContain('http.request.headers');
    expect(expression.toLowerCase()).not.toContain('cf-worker');
  });

  it('exempts a listed partner server by address or prefix', () => {
    expect(buildPartnerApiFloodExemptExpression(['203.0.113.7', '2001:db8:1234::/48'], [])).toBe(
      `(http.host eq "${API_HOSTNAME}" and (ip.src in {203.0.113.7 2001:db8:1234::/48}))`,
    );
  });

  it('keeps every listed address and zone well formed', () => {
    for (const entry of PARTNER_API_FLOOD_EXEMPT_ADDRESSES) {
      const [address, prefix] = entry.split('/');
      expect(isIP(address ?? ''), entry).not.toBe(0);
      if (prefix !== undefined) {
        expect(prefix, entry).toMatch(/^\d{1,3}$/);
      }
    }
    for (const zone of PARTNER_API_FLOOD_EXEMPT_WORKER_ZONES) {
      expect(zone).toMatch(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/);
    }
  });

  it('skips the rate-limit phase and nothing else, on the API host only', () => {
    const [exemption] = partnerApiFloodExemptRules(['203.0.113.7'], ['partner.example']);
    expect(exemption?.action).toBe('skip');
    expect(exemption?.action_parameters).toEqual({ phases: ['http_ratelimit'] });
    expect(exemption?.expression.startsWith(`(http.host eq "${API_HOSTNAME}" and `)).toBe(true);
    for (const host of [WWW_HOSTNAME, WS_HOSTNAME]) {
      expect(exemption?.expression).not.toContain(host);
    }
  });

  it('lists every API-host rate-limit rule the exemption would also skip', () => {
    // A skip of http_ratelimit skips EVERY rate-limit rule for the requests it
    // matches, including one added to the API host later. Adding one means
    // deciding that exempt partners skip it too, then updating this list.
    const apiHostRateLimits = declaredCloudflareState.rateLimitRules
      .filter((rule) => rule.expression.includes(`"${API_HOSTNAME}"`))
      .map((rule) => rule.description);
    expect(apiHostRateLimits).toEqual([PARTNER_API_FLOOD_RATE_LIMIT_RULE_DESCRIPTION]);
  });

  it('runs before the allow rule, whose skip of the remaining custom rules would jump over it', () => {
    const order = declaredWithExampleExemption().wafRules.map((rule) => rule.description);
    expect(order[0]).toBe(PARTNER_API_FLOOD_EXEMPT_RULE_DESCRIPTION);
    // The example puts it first; this pins that the real config does too.
    const config = readFileSync('infra/cloudflare/config.ts', 'utf8');
    const wafRules = config.indexOf('  wafRules: [');
    const spread = config.indexOf('...declaredPartnerApiFloodExemptRules,', wafRules);
    expect(spread).toBeGreaterThan(wafRules);
    expect(spread).toBeLessThan(config.indexOf('description: PERPLEXITY_PUBLIC_GUIDES_RULE_DESCRIPTION', wafRules));
  });

  it('is gated on the same plan as the flood rule whenever it is declared', () => {
    expect(MINIMUM_PLAN_BY_RULE[PARTNER_API_FLOOD_EXEMPT_RULE_DESCRIPTION]).toBe(
      exemptionDeclared ? MINIMUM_PLAN_BY_RULE[PARTNER_API_FLOOD_RATE_LIMIT_RULE_DESCRIPTION] : undefined,
    );
  });
});

describe('zone plan gate', () => {
  /** What the gate must withhold on `plan`, worked out from the declarations rather than pinned. */
  function expectedWithheld(plan: ZonePlan): WithheldCloudflareRule[] {
    const gated = (phase: WithheldCloudflareRule['phase'], rules: readonly { description: string }[]) =>
      rules.flatMap(({ description }) => {
        const minimumPlan = MINIMUM_PLAN_BY_RULE[description as PlanGatedRuleDescription];
        return minimumPlan && !zonePlanAllows(plan, minimumPlan) ? [{ phase, description, minimumPlan }] : [];
      });
    return [
      ...gated(WAF_RULE_PHASE, declaredCloudflareState.wafRules),
      ...gated(RATE_LIMIT_RULE_PHASE, declaredCloudflareState.rateLimitRules),
    ];
  }

  it('withholds exactly the gated rules the declared plan has no room for', () => {
    expect(withheldCloudflareRules).toEqual(expectedWithheld(CLOUDFLARE_ZONE_PLAN));
    const converged = MANAGED_RULE_PHASES.flatMap((phase) =>
      phase.selectDesired(desiredCloudflareState).map((rule) => rule.description),
    );
    for (const rule of withheldCloudflareRules) {
      expect(converged).not.toContain(rule.description);
    }
    const withheldDescriptions = new Set(withheldCloudflareRules.map((rule) => rule.description));
    expect(desiredCloudflareState.wafRules).toEqual(
      declaredCloudflareState.wafRules.filter((rule) => !withheldDescriptions.has(rule.description)),
    );
    expect(desiredCloudflareState.rateLimitRules).toEqual(
      declaredCloudflareState.rateLimitRules.filter((rule) => !withheldDescriptions.has(rule.description)),
    );
    // The flood rule is live exactly when the plan is Pro or dearer.
    expect(withheldDescriptions.has(PARTNER_API_FLOOD_RATE_LIMIT_RULE_DESCRIPTION)).toBe(
      !zonePlanAllows(CLOUDFLARE_ZONE_PLAN, 'pro'),
    );
  });

  it('turns the flood rule on from Pro up, and an exemption with it', () => {
    for (const plan of ZONE_PLANS) {
      const { desired: planState } = resolveCloudflareStateForPlan(declaredWithExampleExemption(), plan, {
        ...MINIMUM_PLAN_BY_RULE,
        [PARTNER_API_FLOOD_EXEMPT_RULE_DESCRIPTION]: 'pro',
      });
      const hasExemption = planState.wafRules.some(
        (rule) => rule.description === PARTNER_API_FLOOD_EXEMPT_RULE_DESCRIPTION,
      );
      const hasFloodRule = planState.rateLimitRules.some(
        (rule) => rule.description === PARTNER_API_FLOOD_RATE_LIMIT_RULE_DESCRIPTION,
      );
      expect(hasExemption, plan).toBe(hasFloodRule);
      expect(hasFloodRule, plan).toBe(zonePlanAllows(plan, 'pro'));
    }
  });

  it('fits every plan’s rule quotas', () => {
    for (const plan of ZONE_PLANS) {
      const { desired: planState } = resolveCloudflareStateForPlan(declaredCloudflareState, plan, MINIMUM_PLAN_BY_RULE);
      expect(planState.cacheRules.length).toBeLessThanOrEqual(ZONE_PLAN_RULE_QUOTAS[plan].cacheRules);
      expect(planState.wafRules.length).toBeLessThanOrEqual(ZONE_PLAN_RULE_QUOTAS[plan].customRules);
      expect(planState.rateLimitRules.length).toBeLessThanOrEqual(ZONE_PLAN_RULE_QUOTAS[plan].rateLimitRules);
    }
  });

  it('refuses more declared cache rules than the zone plan allows', () => {
    const cacheRules = Array.from({ length: 11 }, (_, index) => ({ ...ogCacheRule, description: `cache-${index}` }));
    expect(() =>
      resolveCloudflareStateForPlan({ ...declaredCloudflareState, cacheRules }, 'free', MINIMUM_PLAN_BY_RULE),
    ).toThrowError(/11 cache rules declared for the free plan, which allows 10/);
  });

  it('refuses a declared state the plan has no room for, before any API call', () => {
    // The mistake this catches: a sixth custom rule or a second rate limit
    // added without a gate. Cloudflare would refuse the whole phase write.
    const withoutExemption: CloudflareDesiredState = {
      ...declaredCloudflareState,
      wafRules: declaredCloudflareState.wafRules.filter(
        (rule) => rule.description !== PARTNER_API_FLOOD_EXEMPT_RULE_DESCRIPTION,
      ),
    };
    expect(() => resolveCloudflareStateForPlan(withoutExemption, 'free', {})).toThrowError(
      /2 rate-limit rules declared for the free plan, which allows 1/,
    );
    expect(() =>
      resolveCloudflareStateForPlan(declaredWithExampleExemption(), 'free', {
        [PARTNER_API_FLOOD_RATE_LIMIT_RULE_DESCRIPTION]: 'pro',
      }),
    ).toThrowError(/6 WAF custom rules declared for the free plan, which allows 5/);
    expect(() => resolveCloudflareStateForPlan(declaredWithExampleExemption(), 'pro', {})).not.toThrow();
  });

  it('refuses a gate that names no declared rule, which would otherwise apply on every plan', () => {
    expect(() =>
      resolveCloudflareStateForPlan(declaredCloudflareState, CLOUDFLARE_ZONE_PLAN, {
        ...MINIMUM_PLAN_BY_RULE,
        'boardsesh:partner-api-flod (managed by scripts/cloudflare-apply.ts)': 'pro',
      }),
    ).toThrowError(/not a declared WAF or rate-limit rule/);
    if (!exemptionDeclared) {
      expect(() =>
        resolveCloudflareStateForPlan(declaredCloudflareState, CLOUDFLARE_ZONE_PLAN, {
          [PARTNER_API_FLOOD_EXEMPT_RULE_DESCRIPTION]: 'pro',
        }),
      ).toThrowError(/not a declared WAF or rate-limit rule/);
    }
  });

  it('sends Cloudflare nothing but rule fields: the gate is not a property of the rule', () => {
    const { desired: proState } = resolveCloudflareStateForPlan(declaredWithExampleExemption(), 'pro', {});
    const ruleFields = new Set(['description', 'expression', 'action', 'action_parameters', 'ratelimit', 'enabled']);
    for (const rule of [...proState.wafRules, ...proState.rateLimitRules]) {
      for (const key of Object.keys(rule)) {
        expect(ruleFields, `${rule.description}: ${key}`).toContain(key);
      }
    }
  });

  it('adds only the gated rules to a zone moving up from Free, and leaves the Free rules in place', () => {
    const freeState = resolveCloudflareStateForPlan(declaredCloudflareState, 'free', MINIMUM_PLAN_BY_RULE).desired;
    const proState = resolveCloudflareStateForPlan(declaredCloudflareState, 'pro', MINIMUM_PLAN_BY_RULE).desired;
    const liveOnFree: LiveState = {
      ...inSyncLiveState(),
      rules: rulesForEveryPhase((phase) => matchingLiveRules([...phase.selectDesired(freeState)])),
    };

    const changes = buildPlan(proState, liveOnFree, { allowZoneSsl: false });
    expect(changes.map((change) => change.resource)).toEqual(
      exemptionDeclared ? ['waf-rule', 'rate-limit-rule'] : ['rate-limit-rule'],
    );
    expect(changes.at(-1)?.summary).toContain(PARTNER_API_FLOOD_RATE_LIMIT_RULE_DESCRIPTION);
    const rateLimit = upsertCacheRule(liveOnFree.rules['rate-limit-rule'], [...proState.rateLimitRules]);
    expect(rateLimit.rules.map((rule) => rule.description)).toEqual([
      CLIMB_VIEW_RATE_LIMIT_RULE_DESCRIPTION,
      PARTNER_API_FLOOD_RATE_LIMIT_RULE_DESCRIPTION,
    ]);
  });
});

describe('checkZonePlan', () => {
  const withheld: WithheldCloudflareRule[] = [
    { phase: RATE_LIMIT_RULE_PHASE, description: 'boardsesh:example', minimumPlan: 'pro' },
  ];

  it('lists the withheld rules when the zone is on the declared plan', () => {
    expect(checkZonePlan('free', 'free', withheld)).toEqual({
      level: 'info',
      lines: ['[cf-apply] Plan: free', '  withheld: Rate-limit rule "boardsesh:example" needs the pro plan'],
      effectivePlan: 'free',
    });
  });

  it('stops the run when the zone is on a cheaper plan than declared', () => {
    const check = checkZonePlan('pro', 'free', []);
    expect(check.level).toBe('error');
    expect(check.lines.join('\n')).toContain('The zone is on the free plan, but CLOUDFLARE_ZONE_PLAN');
    expect(check.lines.join('\n')).toContain("Set it to 'free'");
  });

  it('warns when the zone was upgraded and has room for withheld rules, and holds rules to the live quota', () => {
    const check = checkZonePlan('free', 'pro', withheld);
    expect(check.level).toBe('warn');
    expect(check.lines[0]).toContain('has room for 1 withheld rule(s)');
    expect(check.effectivePlan).toBe('pro');
  });

  it('stays quiet about an upgrade that changes nothing withheld', () => {
    expect(checkZonePlan('free', 'business', []).level).toBe('info');
  });

  it('warns and uses the declared plan when the live one is unreadable or unknown', () => {
    for (const livePlanId of [null, 'partners']) {
      const check = checkZonePlan('free', livePlanId, withheld);
      expect(check.level).toBe('warn');
      expect(check.lines[0]).toContain("using CLOUDFLARE_ZONE_PLAN = 'free'");
      expect(check.effectivePlan).toBe('free');
    }
  });
});

describe('ruleQuotaProblems (live phases against the plan)', () => {
  const quota = ZONE_PLAN_RULE_QUOTAS[CLOUDFLARE_ZONE_PLAN];

  it('passes a zone holding exactly the desired rules', () => {
    expect(ruleQuotaProblems(desiredCloudflareState, inSyncLiveState(), CLOUDFLARE_ZONE_PLAN)).toEqual([]);
  });

  it('counts rules this tool does not own, which the declared-state check cannot see', () => {
    const live = inSyncLiveState();
    const spare = quota.rateLimitRules - desiredCloudflareState.rateLimitRules.length;
    const handMade = Array.from({ length: spare + 1 }, (_, index) => foreignRule(`dashboard-rate-limit-${index}`));
    const crowded: LiveState = {
      ...live,
      rules: { ...live.rules, 'rate-limit-rule': [...live.rules['rate-limit-rule'], ...handMade] },
    };
    expect(ruleQuotaProblems(desiredCloudflareState, crowded, CLOUDFLARE_ZONE_PLAN)).toEqual([
      `${RATE_LIMIT_RULE_PHASE} would hold ${quota.rateLimitRules + 1} rate-limit rules (${handMade.length} not ` +
        `managed here, ${desiredCloudflareState.rateLimitRules.length} declared), but the ${CLOUDFLARE_ZONE_PLAN} ` +
        `plan allows ${quota.rateLimitRules}. Nothing was written. Remove a rule in the dashboard, fold one into ` +
        'another, or gate one in MINIMUM_PLAN_BY_RULE.',
    ]);
    // A phase this token cannot read is skipped, as everywhere else.
    expect(
      ruleQuotaProblems(
        desiredCloudflareState,
        { ...crowded, unavailableRulePhases: new Set(['rate-limit-rule' as const]) },
        CLOUDFLARE_ZONE_PLAN,
      ),
    ).toEqual([]);
  });
});
