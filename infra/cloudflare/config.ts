/// <reference types="node" />

import {
  MARKETING_CACHE_PATHS,
  MARKETING_LOCALE_COOKIE,
  MARKETING_ROUTER_HEADERS,
  MARKETING_SESSION_COOKIE_SUBSTRINGS,
} from '../../packages/web/app/lib/marketing-page-cache';

import { OTA_HOSTING_PROVIDER, type OtaHostingProvider } from '../ota/server';

import { CONSENT_REGION_EDGE_HEADER_NAME } from '../../packages/shared/consent/src/consent-region';

import {
  AUTOMATION_DEFAULT_DENY_EXEMPT_PATH_PREFIXES,
  AUTOMATION_DEFAULT_DENY_EXEMPT_PATHS,
  AUTOMATION_SIGNATURE_TOKENS,
  BLOCKED_CRAWLER_TOKENS,
  CRAWLER_ALLOW_TOKENS,
  CLAUDE_SEARCH_CRAWLER_TOKEN,
  CLAUDE_SEARCH_BOARD_PATH_PREFIXES,
  CLAUDE_SEARCH_SETTER_PATHS,
  CLAUDE_SEARCH_SETTER_PATH_PREFIXES,
  CLAUDE_SEARCH_RESTRICTED_PATH_SEGMENTS,
  CLAUDE_SEARCH_RESTRICTED_PATH_SUFFIXES,
} from '../../packages/web/app/lib/crawler-policy';

// Declarative desired-state for the Cloudflare-managed boardsesh.com zone. This
// is plain typed data — no side effects, no API calls. scripts/cloudflare-apply.ts
// reads it, diffs it against the live zone, and (only with --apply) converges the
// delta.
//
// Why this exists, in three parts:
//
// 1. ws.boardsesh.com (a single-region Railway origin) sits behind the Cloudflare
//    proxy so /og/* share cards and /render/board images edge-cache globally.
//    Everything else on that host (/graphql, other REST, WebSocket upgrades)
//    must bypass the cache.
//    The manual runbook this replaces lives in docs/web/og-climb.md.
//
// 2. www.boardsesh.com is the marketing/SEO surface. It moved from Vercel to the
//    Railway web service in #4655 (epic #4648); the two rules below are cost
//    controls dating from the Vercel era (#4650) and still apply now that
//    Railway sits behind the same proxy. Measured 2026-08-25 against Vercel:
//    ~442,600 function invocations/day, of which /api/internal/board-render was
//    ~215,600 and the climb-view page ~203,900, against a published sitemap of
//    only ~60k URLs and ~2,000 homepage hits. See docs/operations/cloudflare.md.
//    Its DNS record is fully managed here — type, content, TTL and the proxy
//    flag — so a future origin change is a reviewable diff rather than a
//    dashboard click.
//
// 3. assets.boardsesh.com is the public R2 static-assets custom domain.
//    R2 owns its DNS record; never recreate the legacy Tigris CNAME here.

/** The Cloudflare zone this config manages. Resolved to a zone id by name when CLOUDFLARE_ZONE_ID is unset. */
export const ZONE_NAME = 'boardsesh.com';

/** The Railway-backed host we put behind the Cloudflare proxy. */
export const WS_HOSTNAME = 'ws.boardsesh.com';

/**
 * The partner API host (#6981). The backend's host filter
 * (packages/backend/src/handlers/api-host.ts) guards the same name, and
 * scripts/cloudflare-apply.test.ts fails if the two ever differ.
 *
 * A fully managed proxied CNAME in `dnsRecords` since the owner registered the
 * custom domain on `boardsesh-backend` (2026-11-17). See "api.boardsesh.com" in
 * docs/operations/cloudflare.md.
 */
export const API_HOSTNAME = 'api.boardsesh.com';

/**
 * Railway's required CNAME target for the `api.boardsesh.com` custom domain on
 * the `boardsesh-backend` service (domain id
 * `26e644c0-64dc-4c9d-8eab-f4d9f1c23546`). Railway printed it when the domain
 * was added; it is not derivable from the service name.
 */
export const API_RAILWAY_CNAME_TARGET = 'eas9szb6.up.railway.app';

/** Where Railway looks for proof that we own API_HOSTNAME. */
export const API_RAILWAY_VERIFY_HOSTNAME = `_railway-verify.${API_HOSTNAME}`;

/**
 * The ownership proof Railway printed with the CNAME target. Not a secret: it
 * is published in DNS. Railway serves the host only once it has read this.
 */
export const API_RAILWAY_VERIFY_VALUE =
  'railway-verify=ac3ca8cf7b95bfc99345da28df8f5e44483418ce23d064ce705f370cd66357b7';

/** Public custom domain for the content-addressed static-assets bucket. */
export const ASSETS_HOSTNAME = 'assets.boardsesh.com';

/** Cloudflare Pages owns the certificate after this custom domain is attached. */
export const DOCS_HOSTNAME = 'docs.boardsesh.com';
export const DOCS_PAGES_CNAME_TARGET = 'boardsesh-docs.pages.dev';

/** Retained Tigris DNS target for rollback; absent from the desired DNS records. */
export const ASSETS_CNAME_TARGET = 'boardsesh-static-assets.t3.tigrisbucket.io';

/**
 * Partner climb image URLs on the API host (`GET /v1/images/{token}.{ext}`,
 * docs/integrations/partner-api.md "Climb images"). Served with no bearer and
 * `Cache-Control: public, max-age=N, s-maxage=N`, N at most a day and never
 * past the URL's expiry; every error is `no-store`. The path is repeated in
 * packages/backend/src/handlers/public-api/http.ts (no workspace imports here).
 */
export const PARTNER_IMAGES_PATH_PREFIX = '/v1/images/';

/** Path prefix whose responses are immutable (`Cache-Control: … immutable`, 1y) and safe to edge-cache. */
export const OG_PATH_PREFIX = '/og/';

/**
 * The name the homelab DR standby uses to reach the production PostgreSQL
 * primary, fronting Railway's TCP proxy for that service.
 *
 * It exists so the standby can verify a certificate against a hostname we
 * control. Railway only ever allocates a random high port for a TCP proxy and
 * can reassign the proxy hostname, so a certificate issued for
 * `*.proxy.rlwy.net` would be an identity claim over a name someone else
 * administers, and would need reissuing whenever Railway moved it. With this
 * record in front, that becomes a DNS edit instead.
 *
 * See docs/BOARDSESH_POSTGRES_DR.md in blackheathdc-ansible for the standby side.
 */
export const DR_PRIMARY_HOSTNAME = 'pgdr.boardsesh.com';

/**
 * Railway's TCP proxy host for the `PostGIS - PG18` service. The proxy routes by
 * PORT rather than by hostname, so any name resolving to this address reaches
 * the same database; the port lives in the standby's `primary_conninfo`, because
 * DNS cannot carry one.
 */
export const DR_PRIMARY_CNAME_TARGET = 'iriguchi.proxy.rlwy.net';

/** The marketing/SEO www origin whose crawl cost the rules below exist to cap. */
export const WWW_HOSTNAME = 'www.boardsesh.com';

/**
 * Railway's required CNAME target for the `www.boardsesh.com` custom domain,
 * registered on the `boardsesh-web` service
 * (id `c60e7c36-9080-4968-8370-381ec8804b9c`), origin
 * `https://boardsesh-web-production.up.railway.app`. This is the value Railway
 * printed when the custom domain was added — it is not derivable from the
 * service name — and is the only source of truth for it. Changing it here
 * without first re-registering the domain in Railway breaks TLS termination
 * for www (the zone's SSL mode is Full (strict); Railway serves a cert for
 * this host only once DNS resolves to it).
 */
export const WWW_RAILWAY_CNAME_TARGET = 'nefrfe3c.up.railway.app';

/** The zone apex. Everything on it redirects to WWW_HOSTNAME. */
export const APEX_HOSTNAME = ZONE_NAME;

/**
 * Cloudflare's documented originless placeholder address, in its A-record form.
 *
 * The apex has no origin of its own: it exists only so Cloudflare terminates the
 * request and the redirect rule below can answer it. Cloudflare documents two
 * reserved addresses for this — `192.0.2.0` (A) and `100::` (AAAA). The A form
 * is the one used here for a reason that has nothing to do with IP version: the
 * apex ALREADY EXISTS as a DNS-only A record to Vercel, so declaring an A keeps
 * the apply an in-place update of that record — content and proxied flag, and
 * nothing else. An AAAA would make the apply change the record's TYPE, which
 * either lands a second record beside the A (split-brain: some resolvers reach
 * Vercel unproxied while others reach Cloudflare) or leans on the API accepting
 * a type change in place. Neither is something to find out during a production
 * apply.
 *
 * `192.0.2.0` is RFC 5737 TEST-NET-1, reserved for documentation and guaranteed
 * never to be routed, so a packet that somehow escaped the proxy goes nowhere
 * real. `192.0.2.1` is in the same block but is NOT the address Cloudflare
 * names, so it is not used here.
 *
 * The record MUST stay proxied. Grey-cloud it and the apex resolves to an
 * unroutable address with nothing in front of it, and the domain goes dark.
 */
export const APEX_ORIGINLESS_ADDRESS = '192.0.2.0';

/**
 * The legacy board-image URL on www, now externally rewritten to Railway. Its responses carry
 * `cache-control: public, max-age=31536000, immutable` and a matching
 * `CDN-Cache-Control`, but Cloudflare caches by FILE EXTENSION by default and this
 * path has none — so it was measured at `cf-cache-status: DYNAMIC` on 2026-08-25
 * while `/_next/static/*.js` on the same zone was a HIT. Every image byte was
 * therefore transiting Cloudflare to Vercel (~54 GB/day). Keep this rule for
 * released clients and rollback deployments that still request the old shape.
 */
export const BOARD_RENDER_PATH_PREFIX = '/api/internal/board-render';

/** Canonical Railway board-render path emitted by current web clients. */
export const BACKEND_BOARD_RENDER_PATH = '/render/board';

/**
 * Stable marker identifying the one cache rule this tool owns. The apply script
 * finds our rule by this exact description and upserts only it, leaving every other
 * rule in the cache phase untouched. Never change it without a migration — a new
 * value orphans the old rule (the tool would create a second rule and leave the
 * first behind).
 */
export const CACHE_RULE_DESCRIPTION = 'boardsesh:og-edge-cache (managed by scripts/cloudflare-apply.ts)';

/** Marker for the www board-render cache rule. Same never-rename contract as above. */
export const BOARD_RENDER_CACHE_RULE_DESCRIPTION =
  'boardsesh:board-render-edge-cache (managed by scripts/cloudflare-apply.ts)';

/** Marker for the Railway board-render cache rule. Never rename without migrating the live rule. */
export const BACKEND_BOARD_RENDER_CACHE_RULE_DESCRIPTION =
  'boardsesh:backend-board-render-edge-cache (managed by scripts/cloudflare-apply.ts)';

/** Marker for the www list/climb-view HTML cache rule. Never rename without migrating the live rule. */
export const WWW_HTML_CACHE_RULE_DESCRIPTION = 'boardsesh:www-html-edge-cache (managed by scripts/cloudflare-apply.ts)';

/** Marker for the partner climb image cache rule on the API host. Never rename without migrating the live rule. */
export const PARTNER_IMAGES_CACHE_RULE_DESCRIPTION =
  'boardsesh:partner-images-edge-cache (managed by scripts/cloudflare-apply.ts)';

/** Marketing has a separate rule so the board prefix expression stays below 4096 bytes. Never rename. */
export const WWW_MARKETING_HTML_CACHE_RULE_DESCRIPTION =
  'boardsesh:www-marketing-html-edge-cache (managed by scripts/cloudflare-apply.ts)';

/** Markers for the allow and block WAF custom rules. Same never-rename contract as above. */
export const CRAWLER_ALLOW_RULE_DESCRIPTION =
  'boardsesh:allow-search-crawlers (managed by scripts/cloudflare-apply.ts)';
/** Marker for the narrow Perplexity public-guide bot exception. Never rename without migrating the live rule. */
export const PERPLEXITY_PUBLIC_GUIDES_RULE_DESCRIPTION =
  'boardsesh:perplexity-public-guides (managed by scripts/cloudflare-apply.ts)';
export const CRAWLER_BLOCK_RULE_DESCRIPTION = 'boardsesh:block-seo-scrapers (managed by scripts/cloudflare-apply.ts)';
/** Marker for the automation default-deny WAF rule. Same never-rename contract as above. */
export const AUTOMATION_DEFAULT_DENY_RULE_DESCRIPTION =
  'boardsesh:automation-default-deny (managed by scripts/cloudflare-apply.ts)';

/**
 * Marker for the board-content managed-challenge rule. Same never-rename
 * contract as above — the STRING still says `climb-view` because renaming it
 * would orphan the live rule and create a second one beside it, even though the
 * rule now also covers `/list` and `/setter/`.
 */
export const BOARD_CONTENT_CHALLENGE_RULE_DESCRIPTION =
  'boardsesh:climb-view-challenge (managed by scripts/cloudflare-apply.ts)';

/** Marker for the climb-view rate-limit rule. Same never-rename contract as above. */
export const CLIMB_VIEW_RATE_LIMIT_RULE_DESCRIPTION =
  'boardsesh:climb-view-rate-limit (managed by scripts/cloudflare-apply.ts)';

/** Marker for the partner API flood rate limit on api.boardsesh.com. Same never-rename contract as above. */
export const PARTNER_API_FLOOD_RATE_LIMIT_RULE_DESCRIPTION =
  'boardsesh:partner-api-flood (managed by scripts/cloudflare-apply.ts)';

/** Marker for the WAF rule that exempts named addresses from that rate limit. Same never-rename contract. */
export const PARTNER_API_FLOOD_EXEMPT_RULE_DESCRIPTION =
  'boardsesh:partner-api-flood-exempt (managed by scripts/cloudflare-apply.ts)';

/** Marker for the apex → www redirect rule. Same never-rename contract as above. */
export const APEX_REDIRECT_RULE_DESCRIPTION = 'boardsesh:apex-to-www (managed by scripts/cloudflare-apply.ts)';

/** The rulesets phase that holds cache-eligibility rules. */
export const CACHE_RULE_PHASE = 'http_request_cache_settings';

/** The rulesets phase that holds WAF custom rules. */
export const WAF_RULE_PHASE = 'http_request_firewall_custom';

/**
 * The rulesets phase that holds rate-limiting rules.
 *
 * Unlike the cache and WAF phases, a zone that has never carried a rate-limit
 * rule has no entrypoint ruleset here at all. `fetchPhaseRules` already reads a
 * 404 as an empty phase, so the first apply creates it rather than failing.
 */
export const RATE_LIMIT_RULE_PHASE = 'http_ratelimit';

/**
 * The rulesets phase that holds Single Redirects (Cloudflare's "Redirect Rules").
 *
 * Like the rate-limit phase, a zone that has never carried a redirect rule has
 * no entrypoint ruleset here at all; `fetchPhaseRules` reads that 404 as an
 * empty phase and the first apply creates it.
 */
export const DYNAMIC_REDIRECT_RULE_PHASE = 'http_request_dynamic_redirect';

/**
 * The rulesets phase that holds Response Header Transform Rules.
 *
 * Needed because R2 and Tigris disagree about CORS in a way Cloudflare's cache
 * turns into a bug. Measured 2026-09-15:
 *
 *   assets.boardsesh.com (Tigris)  → `Access-Control-Allow-Origin: *` on EVERY
 *                                    response, whether or not the request carried
 *                                    an `Origin` header.
 *   media.boardsesh.com  (R2)      → no ACAO header at all, on any request.
 *
 * R2 emits CORS headers only in response to a request that carries `Origin`
 * (Cloudflare's R2 CORS docs are explicit about this). The same objects are
 * loaded both ways: `<img src>` sends no `Origin`, while
 * the Expo browser worker in packages/mobile/public/wasm/board-render.worker.js
 * does a real `fetch()` for every board background. One cache key, two possible
 * bodies-with-different-headers, and the `<img>` one wins the race as often as
 * not — after which the `fetch()` fails CORS against a response with no ACAO.
 *
 * That failure is swallowed (`console.warn('Failed to preload background image')`),
 * so the symptom is boards quietly rendering without backgrounds, per-colo,
 * pinned for a year by `Cache-Control: immutable`, with no purge tooling and no
 * `Zone.Cache Purge` scope on this token.
 *
 * Setting the header unconditionally at the edge removes the variance entirely:
 * every cached copy carries ACAO, so it does not matter which request shape
 * populated it.
 */
export const RESPONSE_HEADER_RULE_PHASE = 'http_response_headers_transform';

/**
 * Compression Rules phase.
 *
 * Cloudflare compresses by content type, and `application/octet-stream` is not
 * on its default list. R2 stores every OTA object under that type, so without a
 * rule here the 20.9 MB Hermes bundle goes out byte for byte (measured
 * 2026-10-05: the same size for identity, gzip, br and zstd requests). Brotli
 * takes it to roughly 6 to 7 MB.
 */
export const COMPRESSION_RULE_PHASE = 'http_response_compression';

/** Page-scoped feature settings; this does not change the zone-wide defaults. */
export const CONFIGURATION_RULE_PHASE = 'http_config_settings';

/** Request-header rewrites sent from Cloudflare to origins. */
export const REQUEST_HEADER_RULE_PHASE = 'http_request_late_transform';

/** The proxied xprem endpoint that receives Observe telemetry and OTA traffic. */
export const UPDATES_HOSTNAME = 'updates.boardsesh.com';

/** Filled from Cloudflare's created tunnel before the controlled ownership switch. */
export const OTA_TUNNEL_ID: string | null = null;

/** Preparation leaves the serving Railway record untouched; an unconfigured cutover fails closed. */
export function otaDnsRecords(
  provider: OtaHostingProvider,
  tunnelId: string | null = OTA_TUNNEL_ID,
): DnsRecordDesired[] {
  if (provider === 'railway') return [];
  if (provider !== 'homelab' || !tunnelId || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(tunnelId)) {
    throw new Error('Homelab OTA DNS requires the created Cloudflare tunnel UUID before cutover');
  }
  return [
    {
      management: 'full',
      name: UPDATES_HOSTNAME,
      type: 'CNAME',
      content: `${tunnelId}.cfargotunnel.com`,
      ttl: 1,
      proxied: true,
    },
  ];
}

/** Cloudflare SSL/TLS modes ordered weakest → strongest, for the "is the live mode weaker?" check. */
export const SSL_MODE_STRENGTH = ['off', 'flexible', 'full', 'strict'] as const;
export type SslMode = (typeof SSL_MODE_STRENGTH)[number];

/** SSL/TLS mode we require for the zone. `strict` = Full (strict); Flexible causes redirect loops with Railway. */
export const REQUIRED_SSL_MODE: SslMode = 'strict';

interface DnsRecordDesiredBase {
  name: string;
  proxied: boolean;
}

/** A pre-existing record for which this tool owns only Cloudflare's proxy flag. */
export interface ProxyOnlyDnsRecordDesired extends DnsRecordDesiredBase {
  management: 'proxied-only';
}

/** A record whose complete writable DNS shape is owned by this repo. */
export interface FullyManagedDnsRecordDesired extends DnsRecordDesiredBase {
  management: 'full';
  /**
   * `A`/`AAAA` are here for the originless apex, which points at a reserved
   * placeholder address rather than a hostname — see APEX_ORIGINLESS_ADDRESS.
   * `AAAA` stays in the union because Cloudflare documents both placeholder
   * forms; nothing declares one today. `TXT` is for Railway's
   * `_railway-verify.<host>` ownership proofs: `content` is the bare value
   * (the tool adds the quotes Cloudflare stores), and `proxied` must be false.
   */
  type: 'A' | 'AAAA' | 'CNAME' | 'TXT';
  content: string;
  /** Cloudflare API value 1 means automatic TTL. */
  ttl: number;
  /**
   * Keep the literal CNAME visible so the third-party provider can verify it.
   *
   * Optional, and omitted rather than set to `true` on a PROXIED record:
   * Cloudflare always flattens a proxied CNAME — the public answer is its own
   * anycast address — so `flatten_cname` is not a field we get to own there,
   * and sending it risks a 400 on the record. Leaving it out is also how
   * `diffDnsRecord` is told the field is unmanaged for that record.
   */
  settings?: {
    flatten_cname: false;
  };
}

export type DnsRecordDesired = ProxyOnlyDnsRecordDesired | FullyManagedDnsRecordDesired;

export interface CacheRuleActionParameters {
  /** true = eligible for cache. */
  cache: boolean;
  edge_ttl: {
    /**
     * bypass_by_default = honour Cache-Control when present (og 200s are
     * immutable, 1y) and BYPASS when absent — error responses (400/429/503)
     * send no Cache-Control and must never be edge-cached.
     */
    mode: 'bypass_by_default';
    status_code_ttl?: { status_code_range: { from: number; to: number }; value: number }[];
  };
  browser_ttl: {
    /** Honour the origin max-age so a zone-level Browser Cache TTL can't override it. */
    mode: 'respect_origin';
  };
}

export interface CacheRuleDesired {
  description: string;
  expression: string;
  action: 'set_cache_settings';
  action_parameters: CacheRuleActionParameters;
  enabled: boolean;
}

export interface SslDesired {
  mode: SslMode;
}

/**
 * A WAF custom rule. The crawler allow rule skips the remaining custom rules;
 * the public-guide exception skips only the bot phase, and the partner API
 * exemption skips only the rate-limit phase. `block` needs no action parameters.
 */
export interface WafRuleDesired {
  description: string;
  expression: string;
  /**
   * `managed_challenge` is the softest of the three and the only one that can
   * separate a headless fetcher from a person: passing it requires executing
   * JavaScript, which a real browser does transparently. Unlike the rate-limit
   * phase — where the Free plan refused it outright (see the note on
   * RateLimitRuleDesired) — custom rules accept it on every plan.
   */
  action: 'block' | 'skip' | 'managed_challenge';
  action_parameters?: { ruleset: 'current' } | { phases: ['http_request_sbfm'] } | { phases: ['http_ratelimit'] };
  enabled: boolean;
}

/**
 * A Cloudflare rate-limiting rule (the `http_ratelimit` phase).
 *
 * `action` is deliberately a union rather than a constant because the softest
 * option is plan-gated: `log` observes without mitigating anything, which is
 * what you want while sizing a threshold against real traffic, but Cloudflare
 * restricts it to Enterprise. On lower plans the gentlest available action is
 * `managed_challenge` — a real browser passes it transparently, a headless
 * farm mostly does not — and `block` is the blunt instrument. Changing the
 * mitigation is a one-word edit to the declared rule below.
 *
 * `characteristics` is what the counter is keyed on. `cf.colo.id` is required
 * by Cloudflare on non-Enterprise plans and makes the budget per-datacentre
 * rather than global, so the effective allowance is somewhat higher than
 * `requests_per_period` suggests.
 */
export interface RateLimitRuleDesired {
  description: string;
  expression: string;
  action: 'log' | 'managed_challenge' | 'block';
  ratelimit: {
    characteristics: string[];
    /** Counting window in seconds. */
    period: number;
    /** Requests allowed per key per `period` before the action fires. */
    requests_per_period: number;
    /** How long the action keeps firing for a key that went over, in seconds. */
    mitigation_timeout: number;
  };
  enabled: boolean;
}

/**
 * A Cloudflare Single Redirect (the `http_request_dynamic_redirect` phase).
 *
 * The nesting is Cloudflare's, not ours: the redirect payload sits under
 * `action_parameters.from_value`, and `target_url` is a one-key object that is
 * EITHER `{ value }` for a fixed destination or `{ expression }` for one built
 * from the request. A rule carrying both is rejected.
 *
 * `preserve_query_string` is what keeps the query string, so the expression only
 * has to rebuild the path. Cloudflare's rules language has no ternary operator,
 * so hand-assembling `?…` inside the expression is not an option anyway.
 */
export interface RedirectRuleDesired {
  description: string;
  expression: string;
  action: 'redirect';
  action_parameters: {
    from_value: {
      /** 301 = permanent. Search engines fold the apex into www rather than treating both as live. */
      status_code: 301;
      target_url: { expression: string };
      preserve_query_string: boolean;
    };
  };
  enabled: boolean;
}

/**
 * A Response Header Transform rule. `set` overwrites whatever the origin sent
 * (or did not send), which is the point — see RESPONSE_HEADER_RULE_PHASE.
 */
export interface ResponseHeaderRuleDesired {
  description: string;
  expression: string;
  action: 'rewrite';
  action_parameters: {
    headers: Record<string, { operation: 'set'; value: string }>;
  };
  enabled: boolean;
}

/**
 * A Compression rule. Cloudflare picks the first listed algorithm the client's
 * `Accept-Encoding` allows, and sends the body uncompressed when none match.
 */
export interface CompressionRuleDesired {
  description: string;
  expression: string;
  action: 'compress_response';
  action_parameters: {
    algorithms: readonly { name: 'zstd' | 'brotli' | 'gzip' }[];
  };
  enabled: boolean;
}

/** Only the email transform is managed; other page settings remain foreign. */
export interface ConfigurationRuleDesired {
  description: string;
  expression: string;
  action: 'set_config';
  action_parameters: {
    email_obfuscation: boolean;
  };
  enabled: boolean;
}

/**
 * A Request Header Transform rule can remove an incoming header or replace it
 * with an expression evaluated at the edge before forwarding to the origin.
 */
export interface RequestHeaderRuleDesired {
  description: string;
  expression: string;
  action: 'rewrite';
  action_parameters: {
    headers: Record<string, { operation: 'set'; expression: string } | { operation: 'remove' }>;
  };
  enabled: boolean;
}

export interface CloudflareDesiredState {
  zoneName: string;
  dnsRecords: DnsRecordDesired[];
  /** Place more specific overrides after rules that can match the same request. */
  cacheRules: CacheRuleDesired[];
  /**
   * Order IS significant and is preserved on apply: the partner API rate-limit
   * exemption and the bot-phase exception must precede the allow rule, whose
   * current-ruleset skip would bypass them. The allow rule must precede the
   * block rule. See upsertManagedRules in ./plan.
   */
  wafRules: WafRuleDesired[];
  /**
   * Order is not significant: each rate-limit rule counts independently, and
   * Cloudflare evaluates every matching rule rather than stopping at the first.
   */
  rateLimitRules: RateLimitRuleDesired[];
  /** Order is not significant: Cloudflare stops at the first matching redirect and there is only one. */
  redirectRules: RedirectRuleDesired[];
  /** Order is not significant: the rule is host-scoped and identified by description. */
  requestHeaderRules: RequestHeaderRuleDesired[];
  /** The current response-header rules match distinct hosts. */
  responseHeaderRules: ResponseHeaderRuleDesired[];
  /** Order is not significant: each rule is scoped to its own host. */
  compressionRules: CompressionRuleDesired[];
  /** Keep overrides scoped to the public pages that need them. */
  configurationRules: ConfigurationRuleDesired[];
  ssl: SslDesired;
}

/** Cloudflare zone plans, cheapest first. The values are the API's `plan.legacy_id`. */
export const ZONE_PLANS = ['free', 'pro', 'business', 'enterprise'] as const;
export type ZonePlan = (typeof ZONE_PLANS)[number];

/**
 * How many rules each plan lets a zone hold in the two phases where we can run
 * out. Our rules and any added in the dashboard count together: the declared
 * rules are checked at load time, and `cf:apply` checks the live phases
 * (`ruleQuotaProblems` in ./plan) before its first write. From
 * Cloudflare's availability tables, read 2026-12-02:
 * https://developers.cloudflare.com/waf/custom-rules/ ("Number of rules") and
 * https://developers.cloudflare.com/waf/rate-limiting-rules/ ("Availability").
 */
export const ZONE_PLAN_RULE_QUOTAS: Readonly<Record<ZonePlan, { customRules: number; rateLimitRules: number }>> = {
  free: { customRules: 5, rateLimitRules: 1 },
  pro: { customRules: 20, rateLimitRules: 2 },
  business: { customRules: 100, rateLimitRules: 5 },
  enterprise: { customRules: 1000, rateLimitRules: 100 },
};

/**
 * The plan boardsesh.com is on. `cf:apply` reads the live plan on every run and
 * stops before writing anything if the zone is on a cheaper plan than this, and
 * warns if it is on a dearer one.
 *
 * Evidence for Free: production refused `period: 60` on the climb-view rate
 * limit with `not entitled to use the period 60, can only use a period among
 * [10]`. Pro accepts 60, so only Free gives that answer. All 5 custom rule
 * slots and the 1 rate-limit slot are in use.
 *
 * Moving the zone to Pro: buy it in the dashboard, then change this line to
 * 'pro' in a PR; nothing else has to change, and the tests derive their
 * expectations from it. The merge applies every rule in MINIMUM_PLAN_BY_RULE
 * that Pro allows. See "Partner API flood rule" in docs/operations/cloudflare.md.
 */
export const CLOUDFLARE_ZONE_PLAN: ZonePlan = 'free';

/** True when `plan` is `minimumPlan` or dearer. */
export function zonePlanAllows(plan: ZonePlan, minimumPlan: ZonePlan): boolean {
  return ZONE_PLANS.indexOf(plan) >= ZONE_PLANS.indexOf(minimumPlan);
}

/** A declared rule held back because the zone's plan has no room for it. */
export interface WithheldCloudflareRule {
  phase: typeof WAF_RULE_PHASE | typeof RATE_LIMIT_RULE_PHASE;
  description: string;
  minimumPlan: ZonePlan;
}

export interface ResolvedCloudflareState {
  /** What `cf:apply` converges: every declared rule this plan has room for. */
  desired: CloudflareDesiredState;
  /** Declared rules left out, in declared order. Printed on every run. */
  withheld: WithheldCloudflareRule[];
}

/**
 * The declared state with every rule the plan cannot hold left out, checked
 * against the plan's quotas.
 *
 * The gate is a lookup by description rather than a field on the rule, so a
 * rule object is still exactly the body Cloudflare receives: nothing has to be
 * stripped before the PUT, and nothing can leak into it.
 *
 * Throws, so the tests and every `cf:apply` run fail before any API call, when
 * a gate names a rule that is not declared (a typo would otherwise apply the
 * rule on every plan), or when what is left still exceeds the plan's quota
 * (Cloudflare would refuse the whole phase write).
 */
export function resolveCloudflareStateForPlan(
  declared: CloudflareDesiredState,
  plan: ZonePlan,
  minimumPlanByRule: Readonly<Partial<Record<string, ZonePlan>>>,
): ResolvedCloudflareState {
  const gatedPhases = [
    { phase: WAF_RULE_PHASE, rules: declared.wafRules },
    { phase: RATE_LIMIT_RULE_PHASE, rules: declared.rateLimitRules },
  ] as const;
  const declaredDescriptions = new Set(gatedPhases.flatMap(({ rules }) => rules.map((rule) => rule.description)));
  for (const description of Object.keys(minimumPlanByRule)) {
    if (!declaredDescriptions.has(description)) {
      throw new Error(`MINIMUM_PLAN_BY_RULE names "${description}", which is not a declared WAF or rate-limit rule.`);
    }
  }

  const withheld: WithheldCloudflareRule[] = [];
  const allowed = <TRule extends { description: string }>(
    phase: WithheldCloudflareRule['phase'],
    rules: readonly TRule[],
  ): TRule[] =>
    rules.filter((rule) => {
      const minimumPlan = minimumPlanByRule[rule.description];
      if (minimumPlan === undefined || zonePlanAllows(plan, minimumPlan)) return true;
      withheld.push({ phase, description: rule.description, minimumPlan });
      return false;
    });

  const desired: CloudflareDesiredState = {
    ...declared,
    wafRules: allowed(WAF_RULE_PHASE, declared.wafRules),
    rateLimitRules: allowed(RATE_LIMIT_RULE_PHASE, declared.rateLimitRules),
  };

  const quota = ZONE_PLAN_RULE_QUOTAS[plan];
  if (desired.wafRules.length > quota.customRules) {
    throw new Error(
      `${desired.wafRules.length} WAF custom rules declared for the ${plan} plan, which allows ${quota.customRules}. ` +
        'Gate the new one in MINIMUM_PLAN_BY_RULE or fold it into an existing rule.',
    );
  }
  if (desired.rateLimitRules.length > quota.rateLimitRules) {
    throw new Error(
      `${desired.rateLimitRules.length} rate-limit rules declared for the ${plan} plan, which allows ` +
        `${quota.rateLimitRules}. Gate the new one in MINIMUM_PLAN_BY_RULE.`,
    );
  }
  return { desired, withheld };
}

/** The Cloudflare Rules-language expression matching og share-card requests on the ws host. */
export const OG_CACHE_EXPRESSION = `(http.host eq "${WS_HOSTNAME}" and starts_with(http.request.uri.path, "${OG_PATH_PREFIX}"))`;

/** Board-image renders on www. Host-scoped so a future origin on another hostname can't inherit it silently. */
export const BOARD_RENDER_CACHE_EXPRESSION = `(http.host eq "${WWW_HOSTNAME}" and starts_with(http.request.uri.path, "${BOARD_RENDER_PATH_PREFIX}"))`;

/** Canonical and released Live Activity Railway renders; adjacent REST and GraphQL routes stay dynamic. */
/**
 * Only the image URLs: everything else on the API host carries a bearer token
 * and answers `no-store`, and must never be cached at the edge.
 */
export const PARTNER_IMAGES_CACHE_EXPRESSION = `(http.host eq "${API_HOSTNAME}" and starts_with(http.request.uri.path, "${PARTNER_IMAGES_PATH_PREFIX}"))`;

export const BACKEND_BOARD_RENDER_CACHE_EXPRESSION = `(http.host eq "${WS_HOSTNAME}" and (http.request.uri.path eq "${BACKEND_BOARD_RENDER_PATH}" or http.request.uri.path eq "${BOARD_RENDER_PATH_PREFIX}"))`;

/**
 * Locale path prefixes on www, in the shape a Cloudflare expression sees them.
 *
 * The empty string is en-US, which is served UNPREFIXED (see `detectLocale` in
 * packages/web/app/lib/i18n/detect-locale.ts — it skips DEFAULT_LOCALE). The
 * others are real path prefixes, and the middleware strips them before it
 * decides whether to decorate the response, so `/es/kilter/…/list` gets the
 * same CDN-Cache-Control as `/kilter/…/list`. Cloudflare has no way to strip a
 * prefix, so the prefixes are enumerated here instead.
 */
export const WWW_HTML_CACHE_LOCALE_PREFIXES = ['', '/es', '/fr', '/de', '/it', '/zh-CN'] as const;

/**
 * The first path segment of every page tree that renders a board list or climb
 * view: `b` for the slug tree (`/b/{board_slug}/{angle}/…`) plus one segment per
 * board for the legacy numeric tree (`/{board}/{layout}/{size}/{sets}/{angle}/…`).
 *
 * Mirrors SUPPORTED_BOARDS in packages/shared-schema/src/types/board-config.ts,
 * which is what `getListPageCacheTTL` / `getClimbViewPageCacheTTL` test the first
 * segment against. It is duplicated rather than imported because
 * infra/cloudflare is declarative data with no workspace dependencies, and
 * because the web list is feature-flag-gated at runtime (MoonBoard) while a
 * desired-state file has to be deterministic. A test reads the schema file and
 * fails if a board is added there and not here — a missed board only costs the
 * cache, but it costs it silently.
 */
/**
 * Boards the schema knows but www never serves under `/{board}/…`, so they must
 * NOT be edge-cached: a spray wall is a climber's own wall, private or unlisted
 * by default, reached at `/b/{slug}` and 404ed on the numeric path (SW-03,
 * #5453). Caching its HTML at the edge would serve one visitor's wall page —
 * presigned photo URL included — to the next anonymous visitor. Quantum also
 * has no www board tree: its signed runtime geometry is rendered in the app.
 * The test below expects every schema board here EXCEPT these.
 */
export const WWW_HTML_CACHE_EXCLUDED_BOARDS = ['spray', 'quantum'] as const;

export const WWW_HTML_CACHE_ROOT_SEGMENTS = [
  'b',
  'kilter',
  'tension',
  'moonboard',
  'decoy',
  'touchstone',
  'grasshopper',
  'soill',
  'woods',
] as const;

/** Path suffix of every list page (`getListPageCacheTTL` fast-paths on exactly this). */
export const LIST_PAGE_PATH_SUFFIX = '/list';

/** Path segment every climb-view URL shape shares, in both trees and all four locales. */
export const CLIMB_VIEW_PATH_SEGMENT = '/view/';

/**
 * Setter front doors. A `contains` rather than a `starts_with` so the `/de`,
 * `/es` and `/fr` twins are covered by the same clause — Cloudflare cannot
 * strip a locale prefix, and enumerating the cross product here would drift
 * from the locale list.
 */
export const SETTER_PATH_SEGMENT = '/setter/';

/**
 * The substring shared by every name the NextAuth session cookie can carry.
 *
 * Production writes `__Secure-next-auth.session-token`; a non-HTTPS context
 * writes the bare `next-auth.session-token`, which the read paths still honour
 * (see sessionCookieNameCandidates in packages/web/app/lib/auth/secure-cookies.ts);
 * an oversized session is split into `<name>.0`, `<name>.1`, … Every one of
 * those contains this substring, so one `http.cookie contains` clause covers the
 * lot — including a chunked cookie, which an equality test would miss.
 */
export const SESSION_COOKIE_NAME_SUBSTRING = 'next-auth.session-token';

/**
 * The www auth and token endpoints: `/api/auth/*` (session read, csrf, login,
 * sign-out) and `/api/internal/ws-auth` (the 15-minute browser token, #7596).
 * Every answer is per browser (200 with a session or a token, 401, 503), so
 * none may ever enter a shared cache. No cache rule's path list reaches them
 * today; the www HTML rule also excludes all of `/api/` by name, so a later
 * path prefix cannot bring them in by accident.
 */
export const WWW_API_PATH_PREFIX = '/api/';

/**
 * The substrings of the first-party session cookies a signed-in browser holds
 * under `AUTH_BROWSER_SESSION_MODE=better-auth` (#7596): the login cookie and
 * the bridged cookie, each written as `__Secure-<name>` in production and as
 * the bare name outside a secure context
 * (`packages/shared/auth-protocol/src/browser-session-cookie.ts`). Neither is
 * a substring of the other, so both are listed. A browser keeps one of these
 * for 400 days while its legacy cookie ends 30 days after its last write, so
 * without them a signed-in browser would read as anonymous here. No browser
 * sends either name before the first cutover, so until then the clauses
 * change nothing.
 */
export const FIRST_PARTY_SESSION_COOKIE_NAME_SUBSTRINGS = Object.freeze([
  'boardsesh.session_token',
  'boardsesh.bridged_session_token',
] as const);

/**
 * Next's React Server Component request header, lowercased (Cloudflare
 * lowercases the keys of `http.request.headers`).
 *
 * Measured against production on 2026-09-02: `RSC: 1` on a list page returns a
 * **307 to `?_rsc`** that carries `CDN-Cache-Control: s-maxage=86400,
 * stale-while-revalidate=604800` and NO `Cache-Control` — i.e. a redirect the
 * edge would happily store for a day. `RSC: 2` and an empty `RSC:` both return
 * the ordinary 200 HTML, so `1` is today's only trigger; the rule bypasses on
 * ANY non-empty value so a Next.js change cannot quietly reopen it.
 *
 * The response's `Vary: rsc, next-router-state-tree, next-router-prefetch,
 * next-router-segment-prefetch, Accept-Encoding` does NOT save us: Cloudflare
 * honours Vary for Accept-Encoding only below Enterprise and ignores the rest,
 * so the 307 and the HTML document share one cache key. That is the failure
 * this clause exists to prevent, and `list-page-cache.ts` already carries the
 * matching warning from #4592 — a cacheable redirect loop at this TTL pins for
 * a full day.
 *
 * The other three Vary'd headers need no clause of their own: sent WITHOUT
 * `RSC`, each was measured returning the byte-identical anonymous HTML, and
 * Next's router never sends them without `RSC: 1`.
 */
export const RSC_REQUEST_HEADER_NAME = 'rsc';

/** The query parameter Next appends to RSC fetches, and the target of that 307. */
export const RSC_QUERY_PARAM = '_rsc';

/**
 * A spray wall's share-link capability, as it appears in a query string
 * (`/b/{slug}/…?wall=<uuid>`). The origin already answers such a request with
 * `CDN-Cache-Control: no-store` (packages/web/middleware.ts), and gate 5 below
 * would defer to that. The edge bypasses it by expression as well, so a later
 * origin change cannot put an unlisted wall's page, or the 404 it answers after
 * a hide or a switch to private, into the edge for a day. `contains` can also
 * match an unrelated param ending in `wall`; bypassing that is harmless.
 */
export const SPRAY_WALL_CAPABILITY_QUERY = 'wall=';

/**
 * A home board's share link (`/b/{slug}?invite=<token>`, and the list page that
 * hands it to that hop). The token lets whoever holds it join, so no edge
 * may hold a response keyed on one, and a reset has to take effect on the next
 * request. The origin already answers with `no-store`; this is the same second
 * lock the wall link has. `contains` also matches `uninvite=` and friends;
 * bypassing those is harmless.
 */
export const BOARD_INVITE_QUERY = 'invite=';

/** Every `{locale}{root}` path prefix the middleware decorates, as Cloudflare sees it. */
export function buildWwwHtmlCachePathPrefixes(): string[] {
  return WWW_HTML_CACHE_LOCALE_PREFIXES.flatMap((localePrefix) =>
    WWW_HTML_CACHE_ROOT_SEGMENTS.map((rootSegment) => `${localePrefix}/${rootSegment}/`),
  );
}

/**
 * List and climb-view HTML on www — the surface `packages/web/middleware.ts`
 * decorates with `CDN-Cache-Control: s-maxage=86400, stale-while-revalidate=604800`
 * (TTLs from app/lib/list-page-cache.ts).
 *
 * Those headers have been inert since www moved behind this proxy: measured
 * 2026-09-02, a logged-out list page returns the header and
 * `cf-cache-status: DYNAMIC`, because Cloudflare caches by file extension by
 * default and an HTML page route has none. Every crawler hit re-renders at the
 * single us-west2 Railway replica against Postgres. This rule is what makes the
 * origin's own declared TTL take effect.
 *
 * Read as five ANDed gates:
 *
 * 1. `http.host` — www only. ws, assets, app and updates keep serving themselves.
 * 2. Shape — a `/list` suffix or a `/view/` segment, the two things
 *    `getListPageCacheTTL` and `getClimbViewPageCacheTTL` key on. Cloudflare
 *    cannot count path segments without `matches`, which needs a Business plan,
 *    so the segment-count half of those functions is not reproduced; the origin
 *    still applies it, and gate 5 defers to the origin.
 * 3. Prefix — the full {locale} × {board tree root} cross product, because the
 *    middleware tests the first segment of the LOCALE-STRIPPED path and
 *    Cloudflare cannot strip. Enumerated rather than loosened so a future www
 *    route that happens to end in `/list` and sets its own public max-age
 *    cannot inherit this rule.
 * 4. Bypasses — session cookie, RSC header, `?_rsc`, a spray wall's `?wall=`,
 *    a home board's `?invite=`. See the constants above.
 *    `Vary` is not a substitute for any of them: Cloudflare ignores it except
 *    for Accept-Encoding.
 * 5. `edge_ttl: bypass_by_default` on the rule itself, which is the real
 *    guarantee: a response with no cacheable directive never enters the edge.
 *    A list page carrying a user-specific filter (`?onlyDrafts=true`,
 *    `?minUserRating=4`) was measured returning `Cache-Control: private,
 *    no-cache, no-store` and NO `CDN-Cache-Control`, so it bypasses without the
 *    expression having to enumerate USER_SPECIFIC_SEARCH_PARAMS.
 *
 * Not bypassed on purpose: the legacy numeric `/view/` URLs that 308 to their
 * slug form. Caching that deterministic redirect is the point — see the comment
 * on CLIMB_VIEW_PAGE_CACHE_TTL_SECONDS in list-page-cache.ts.
 */
export const WWW_HTML_CACHE_EXPRESSION =
  `(http.host eq "${WWW_HOSTNAME}"` +
  ` and (http.request.uri.path contains "${CLIMB_VIEW_PATH_SEGMENT}"` +
  ` or ends_with(http.request.uri.path, "${LIST_PAGE_PATH_SUFFIX}")` +
  ` or http.request.uri.path contains "${CLIMB_VIEW_PATH_SEGMENT}")` +
  ` and (${buildWwwHtmlCachePathPrefixes()
    .map((pathPrefix) => `starts_with(http.request.uri.path, "${pathPrefix}")`)
    .join(' or ')})` +
  ` and not starts_with(http.request.uri.path, "${WWW_API_PATH_PREFIX}")` +
  ` and not (http.cookie contains "${SESSION_COOKIE_NAME_SUBSTRING}")` +
  FIRST_PARTY_SESSION_COOKIE_NAME_SUBSTRINGS.map((name) => ` and not (http.cookie contains "${name}")`).join('') +
  ` and not (any(http.request.headers["${RSC_REQUEST_HEADER_NAME}"][*] != ""))` +
  ` and not (http.request.uri.query contains "${RSC_QUERY_PARAM}")` +
  ` and not (http.request.uri.query contains "${SPRAY_WALL_CAPABILITY_QUERY}")` +
  ` and not (http.request.uri.query contains "${BOARD_INVITE_QUERY}"))`;

/** Exact public documents; no locale aliases, queries, credentials or router requests. */
export const WWW_MARKETING_HTML_CACHE_EXPRESSION =
  `(http.host eq "${WWW_HOSTNAME}"` +
  ` and http.request.method in {"GET" "HEAD"}` +
  ` and http.request.uri.path in {${MARKETING_CACHE_PATHS.map((pathname) => `"${pathname}"`).join(' ')}}` +
  ` and http.request.uri.query eq ""` +
  ` and not (any(http.request.headers["authorization"][*] != ""))` +
  MARKETING_ROUTER_HEADERS.map((header) => ` and not (any(http.request.headers["${header}"][*] != ""))`).join('') +
  MARKETING_SESSION_COOKIE_SUBSTRINGS.map((name) => ` and not (http.cookie contains "${name}")`).join('') +
  ` and not (http.request.uri.path eq "/" and http.cookie contains "${MARKETING_LOCALE_COOKIE}"))`;

/**
 * The allow list lives in crawler-policy.ts beside the block list, so the
 * origin's default-deny and this edge rule read the same tokens. Its full
 * rationale (search engines, unfurlers, the 2026-09-11 challenge fallout, the
 * operational agents) is on the definition there. Re-exported for the tests.
 */
export { CRAWLER_ALLOW_TOKENS };

/**
 * Commercial SEO/backlink crawlers. Each was verified reaching our origin on
 * 2026-08-24 by the #4716 probe. They sell backlink data and send Boardsesh no
 * traffic, so they are pure cost: page render, DB reads, and (before #4650's warm
 * gate) a 3 GB board-render invocation each.
 *
 * `dotbot/` keeps its slash because the bare token is short enough to collide with
 * an unrelated UA; the rest are distinctive on their own.
 *
 * Yandex is here rather than in the allow list: 2026-09-10 origin logs put it at
 * 36% of www requests against 3.6% for real browsers, on the most expensive SSR
 * path we have. See COST_BLOCKED_CRAWLER_TOKENS in crawler-policy.ts.
 *
 * The SEO half is now mostly redundant: each of these agents' real UA also
 * carries a generic signature (`bot`, `spider`, a `/crawler` or `/robot/` URL),
 * so the automation default-deny rule would block it on GET anyway. They stay
 * for one release as a record of what was measured and as a belt for the
 * non-GET methods the default-deny ignores; prune the SEO half once the
 * default-deny has run cleanly for a release.
 *
 * AI training/search crawlers are explicit too: September 7 origin logs showed
 * Claude-SearchBot on www and GPTBot bypassing Cloudflare via the Railway domain,
 * despite synthetic probes receiving 403. The shared list also drives robots.txt
 * and the web origin's early rejection. Do not rely on the unmanaged AI rule.
 *
 * NOT listed, on purpose:
 * - `archive.org_bot` — it reaches us and it loops, but it is the Internet Archive,
 *   it is low volume, and excluding it is a values call rather than a cost one.
 *   Since the automation default-deny it is on CRAWLER_ALLOW_TOKENS, because
 *   passing by default no longer happens for anything that says it is a bot.
 */
export const CRAWLER_BLOCK_TOKENS = [
  ...BLOCKED_CRAWLER_TOKENS,
  'ahrefsbot',
  'ahrefssiteaudit',
  'semrushbot',
  'dataforseobot',
  'mj12bot',
  'dotbot/',
  'blexbot',
  'barkrowler',
  'serpstatbot',
  'seznambot',
  'zoominfobot',
  'screaming frog',
] as const;

/**
 * Build a user-agent alternation. `lower()` is load-bearing: Cloudflare's `contains`
 * is CASE-SENSITIVE, so a bare `contains "AhrefsBot"` silently misses `ahrefsbot`
 * and the rule looks installed while matching nothing.
 */
export function buildUserAgentExpression(tokens: readonly string[]): string {
  return tokens.map((token) => `lower(http.user_agent) contains "${token}"`).join(' or ');
}

/**
 * Group exact prefixes by length to stay under the Free-plan 4096-character
 * expression cap. substring(..., 0, length) is exactly starts_with(prefix),
 * while one set per length avoids repeating a function for every locale/root.
 */
function buildExactPathPrefixesExpression(prefixes: readonly string[]): string {
  const prefixesByLength = new Map<number, string[]>();
  for (const prefix of prefixes) {
    const sameLength = prefixesByLength.get(prefix.length) ?? [];
    sameLength.push(prefix);
    prefixesByLength.set(prefix.length, sameLength);
  }
  return [...prefixesByLength]
    .map(
      ([length, matchingPrefixes]) =>
        `substring(http.request.uri.path, 0, ${length}) in {${matchingPrefixes.map((prefix) => `"${prefix}"`).join(' ')}}`,
    )
    .join(' or ');
}

const claudeSearchTokenExpression = `lower(http.user_agent) contains "${CLAUDE_SEARCH_CRAWLER_TOKEN}"`;
export const CLAUDE_SEARCH_RESTRICTED_PATH_EXPRESSION =
  `((http.request.uri.path in {${CLAUDE_SEARCH_SETTER_PATHS.map((path) => `"${path}"`).join(' ')}})` +
  ` or (${buildExactPathPrefixesExpression(CLAUDE_SEARCH_SETTER_PATH_PREFIXES)})` +
  ` or ((${buildExactPathPrefixesExpression(CLAUDE_SEARCH_BOARD_PATH_PREFIXES)}) and (` +
  [
    ...CLAUDE_SEARCH_RESTRICTED_PATH_SEGMENTS.map((segment) => `http.request.uri.path contains "${segment}"`),
    ...CLAUDE_SEARCH_RESTRICTED_PATH_SUFFIXES.map((suffix) => `ends_with(http.request.uri.path, "${suffix}")`),
  ].join(' or ') +
  ')))';
export const CLAUDE_SEARCH_RESTRICTED_EXPRESSION =
  `(http.host eq "${WWW_HOSTNAME}" and http.request.method eq "GET" and ${claudeSearchTokenExpression}` +
  ` and ${CLAUDE_SEARCH_RESTRICTED_PATH_EXPRESSION})`;

/**
 * Scoped to GET on purpose.
 *
 * The allow rule's action is `skip` with `ruleset: 'current'`, so an agent that
 * matches it walks past every later rule in the WAF custom ruleset. That is the
 * intent for reads — a search engine must never be caught by a rule aimed at
 * scrapers — but it also meant an allow-listed agent could never be constrained
 * on a write, and no rule added after this one would apply to it.
 *
 * A crawler has no legitimate POST. Applebot has one: it executes our
 * JavaScript, and a 2026-09-10 sample of boardsesh-web caught it sending 190 of
 * its 253 requests as `POST /monitoring` (the Sentry tunnel from
 * next.config.mjs). The origin-side fix for that ships in
 * instrumentation-client.ts; this gate is what keeps the ruleset composable, so
 * the next rule aimed at bot writes is actually reachable.
 *
 * HEAD is not included: crawlers that HEAD a URL before fetching it are doing a
 * read, but nothing in this ruleset blocks them today, so widening the skip
 * would buy nothing.
 */
// Claude reaches the scoped block instead of skipping it. Permitted Claude
// paths fall through; its token is exempted from automation default-deny below.
export const CRAWLER_ALLOW_EXPRESSION = `(http.request.method eq "GET" and (${buildUserAgentExpression(
  CRAWLER_ALLOW_TOKENS,
)}) and not (${claudeSearchTokenExpression}))`;
export const CRAWLER_BLOCK_EXPRESSION = `(${buildUserAgentExpression(CRAWLER_BLOCK_TOKENS)}) or ${CLAUDE_SEARCH_RESTRICTED_EXPRESSION}`;

/**
 * Bot Preference Sync's training rule catches PerplexityBot even while Search
 * is allowed. Exempt only these public rollout documents from the bot phase;
 * API, auth, climb-view and write traffic retain every existing protection.
 * This must run before the general crawler allow rule skips the custom phase.
 */
export const PERPLEXITY_PUBLIC_GUIDE_PATHS = [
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
] as const;
export const PERPLEXITY_PUBLIC_GUIDES_EXPRESSION = `(http.request.method eq "GET" and http.host eq "${WWW_HOSTNAME}" and lower(http.user_agent) contains "perplexitybot" and http.request.uri.path in {${PERPLEXITY_PUBLIC_GUIDE_PATHS.map((path) => `"${path}"`).join(' ')}})`;

/**
 * Default-deny for self-identified automation: a GET whose UA carries a
 * generic signature (`bot`, `crawler`, `curl/` … see AUTOMATION_SIGNATURE_TOKENS
 * in crawler-policy.ts) is blocked unless the agent is on CRAWLER_ALLOW_TOKENS.
 *
 * Claude search is explicitly exempt here: its path-scoped block runs first.
 * The other agents' "unless" is rule order: the allow rule runs
 * first and its action is `skip` over the current ruleset, so an allow-listed
 * agent never reaches this rule. Both are GET-only, so the exemption covers
 * exactly what this rule can block. Repeating the allow tokens here as
 * `and not (...)` would be a second copy to keep in step.
 *
 * Why an allow list at all: on 2026-09-26 `Lightpanda/1.0`, an AI-agent
 * headless browser on no block list, was 96% of a www log sample and 43% of a
 * ws one. A deny list only ever names the last crawler that hurt; this one
 * makes the next one ask to be let in.
 *
 * Scope:
 * - www and ws only. assets, snapshots, media and updates serve the apps and
 *   OTA clients and are cache-fronted; nothing there is worth the risk.
 * - GET only, so the mobile app's GraphQL POSTs can never be caught, whatever
 *   a future client library puts in its UA.
 * - Browser strings are untouched: real climbers arrive as `Mozilla/…`, and a
 *   `Mozilla/…` string only matches when it names itself (`compatible;
 *   Googlebot/2.1`).
 * - Health, `/.well-known/`, the API surfaces and the partner OAuth pages are
 *   exempt — see AUTOMATION_DEFAULT_DENY_EXEMPT_PATHS in crawler-policy.ts.
 *
 * Registered between the allow rule and the challenge, which must stay last.
 */
export const AUTOMATION_DEFAULT_DENY_EXPRESSION =
  `((http.host eq "${WWW_HOSTNAME}" or http.host eq "${WS_HOSTNAME}")` +
  ` and http.request.method eq "GET"` +
  ` and not (${claudeSearchTokenExpression})` +
  ` and not (${AUTOMATION_DEFAULT_DENY_EXEMPT_PATHS.map((path) => `http.request.uri.path eq "${path}"`).join(' or ')})` +
  ` and not (${AUTOMATION_DEFAULT_DENY_EXEMPT_PATH_PREFIXES.map(
    (pathPrefix) => `starts_with(http.request.uri.path, "${pathPrefix}")`,
  ).join(' or ')})` +
  ` and (${buildUserAgentExpression(AUTOMATION_SIGNATURE_TOKENS)}))`;

/**
 * Climb-view pages on www, across every URL shape that renders one.
 *
 * Deliberately a `/view/` path match rather than an enumeration of the route
 * trees: the config-tuple tree, the `/b/{slug}` short tree and the `/de`,
 * `/es` and `/fr` locale prefixes all render the same expensive SSR, and a
 * pattern per tree would silently miss whichever one is added next. Nothing
 * else on www uses a `/view/` segment.
 *
 * Host-scoped so a future origin on another hostname cannot inherit it.
 *
 * Host + path only — no header check. A prefetch-exclusion clause
 * (`http.request.headers.names[*] == "next-router-prefetch"`) shipped here
 * once and production apply rejected it: `not entitled: the use of field
 * http.request.headers.names is not allowed, an higher Advanced Rate
 * Limiting plan is required`. The Free plan's rate-limit expressions cannot
 * reference request headers at all, so Next.js router prefetches off a list
 * page are counted along with real page loads. That is why the threshold
 * below carries headroom rather than a tight ~60/min budget.
 */
export const CLIMB_VIEW_SURFACE_EXPRESSION = `(http.host eq "${WWW_HOSTNAME}" and http.request.uri.path contains "/view/")`;

/** The rate limit and the challenge deliberately cover the same surface. */
export const CLIMB_VIEW_RATE_LIMIT_EXPRESSION = CLIMB_VIEW_SURFACE_EXPRESSION;

/**
 * The partner API flood rule. Declared now and held back until the zone is on
 * Pro (MINIMUM_PLAN_BY_RULE); not a stage D gate. See "Partner API flood rule"
 * in docs/operations/cloudflare.md.
 *
 * The whole API host, not just `/v1/` and `/api/auth/oauth2/`: the host is the
 * `boardsesh-backend` service that also serves `ws.boardsesh.com`, so a flood
 * of 404s for made-up paths costs the same Node process as a flood of real
 * routes. Host only, because a rate-limit expression below Business may not
 * read the client address, the method or any header.
 */
export const PARTNER_API_FLOOD_EXPRESSION = `http.host eq "${API_HOSTNAME}"`;

/**
 * Requests per minute one address may send to the API host, per Cloudflare
 * data centre. Sized against the backend's own limits (all per minute):
 *
 * - The heaviest legitimate address is a server running an app at its whole
 *   `/v1` budget (6,000, `API_PER_APP`) while refreshing every connection (600,
 *   `REFRESH_PER_APP_AND_IP`) and exchanging codes (60, `TOKEN_PER_APP_AND_IP`):
 *   6,660. 15,000 leaves room for two such apps behind one NAT address.
 * - It is 12.5 times the largest per-address limit, 1,200 body reads
 *   (`BODY_READS_PER_IP`), and 25 times the 600 failed token lookups.
 * - A bulk logbook bootstrap is bounded by 120 requests per connection per
 *   minute and by the `/v1` lanes (16 places per address), so it cannot
 *   reach this without first hitting the backend's own `503`s.
 *
 * So the rule refuses only an address carrying more than two apps' full
 * budgets, and its job is to refuse that before it reaches Node. It is not a
 * ceiling the backend shares: three apps at full budget behind one address
 * (19,980 a minute) are within every backend limit and would be blocked here.
 * One machine sending 5,000 requests a second (300,000 a minute) crosses 15,000
 * in 3 seconds and is then blocked for the 60-second mitigation, so roughly
 * 15,000 a minute (roughly 5%) reaches the backend.
 *
 * What it cannot do: stop many addresses that each send a little. 18 separate
 * /48s each keeping one request waiting fill the shared `/v1` lane at a few
 * requests a second each, far below any per-address threshold. Counting by
 * network (ASN) needs Enterprise Advanced Rate Limiting.
 */
export const PARTNER_API_FLOOD_REQUESTS_PER_MINUTE = 15_000;

/**
 * The one address every Cloudflare Worker on another zone reaches us from
 * (`CLOUDFLARE_WORKER_EGRESS_ADDRESS` in packages/backend/src/utils/client-ip.ts;
 * a test keeps the two equal).
 */
export const CLOUDFLARE_WORKER_EGRESS_ADDRESS = '2a06:98c0:3600::103';

/**
 * Partner servers the flood rule never counts, by egress address or prefix
 * (`203.0.113.7`, `2001:db8:1234::/48`). Each entry names the app and the date
 * in a comment. Empty: no partner has needed it. The backend's per-app limits
 * still apply to an exempt address.
 */
export const PARTNER_API_FLOOD_EXEMPT_ADDRESSES: readonly string[] = [];

/**
 * Partner apps hosted on Cloudflare Workers that the flood rule never counts,
 * by the zone that owns the Worker. Each entry names the app and the date.
 * Empty: no Worker-hosted partner yet.
 *
 * Why a zone list and not the Worker address. Every Worker on every Cloudflare
 * account reaches us from CLOUDFLARE_WORKER_EGRESS_ADDRESS, so exempting the
 * address would let any Worker anywhere skip the rule. Until a zone is listed,
 * all Workers in one data centre share one 15,000-a-minute counter, and one
 * junk Worker can get every Worker-hosted partner there blocked for a minute.
 * The backend still limits each Worker zone separately (#7403, #7404).
 *
 * Why `cf.worker.upstream_zone` and not the `CF-Worker` header the backend
 * reads. Cloudflare documents that custom rules run before it adds `CF-Worker`
 * to a Worker's request, so a rule on the header never matches, and points to
 * this field instead (developers.cloudflare.com/fundamentals/reference/http-headers/,
 * read 2026-12-03). The field is set by Cloudflare, not sent by the client.
 * The rule also requires the Worker address, so a non-Worker client cannot
 * match it. Not verified: whether someone else's Worker can run under a zone
 * name a partner uses.
 */
export const PARTNER_API_FLOOD_EXEMPT_WORKER_ZONES: readonly string[] = [];

/**
 * The exemption's expression, or null when both lists are empty. Null means
 * no exemption rule is declared at all, so it takes no custom-rule slot.
 */
export function buildPartnerApiFloodExemptExpression(
  addresses: readonly string[],
  workerZones: readonly string[],
): string | null {
  const clauses: string[] = [];
  if (addresses.length > 0) clauses.push(`ip.src in {${addresses.join(' ')}}`);
  if (workerZones.length > 0) {
    clauses.push(
      `(ip.src eq ${CLOUDFLARE_WORKER_EGRESS_ADDRESS} and cf.worker.upstream_zone in {${workerZones
        .map((zone) => `"${zone}"`)
        .join(' ')}})`,
    );
  }
  if (clauses.length === 0) return null;
  return `(http.host eq "${API_HOSTNAME}" and (${clauses.join(' or ')}))`;
}

/**
 * The exemption rule, or none. It skips the whole rate-limit phase for the
 * requests it matches: the flood rule today, and any rate-limit rule added to
 * the API host later. A test lists the API-host rate-limit rules it skips, so
 * adding one means updating that list on purpose.
 */
export function partnerApiFloodExemptRules(
  addresses: readonly string[],
  workerZones: readonly string[],
): WafRuleDesired[] {
  const expression = buildPartnerApiFloodExemptExpression(addresses, workerZones);
  if (expression === null) return [];
  return [
    {
      description: PARTNER_API_FLOOD_EXEMPT_RULE_DESCRIPTION,
      expression,
      action: 'skip',
      action_parameters: { phases: ['http_ratelimit'] },
      enabled: true,
    },
  ];
}

const declaredPartnerApiFloodExemptRules = partnerApiFloodExemptRules(
  PARTNER_API_FLOOD_EXEMPT_ADDRESSES,
  PARTNER_API_FLOOD_EXEMPT_WORKER_ZONES,
);

/**
 * Managed-challenge the climb-view surface for anything the allow rule did not
 * already wave through.
 *
 * **Why a challenge and not a UA rule or a tighter rate limit.** The population
 * this exists for rotates user agents: a 3.6-minute sample of production on
 * 2026-09-11 found nine ordinary Chrome, Edge and Safari strings at roughly 45
 * requests each, walking 350 climb pages across all four locales. No allow or
 * block list can name it. The rate limit cannot reach it either — it runs about
 * 12 requests a minute per agent against a Free-plan floor of 60 per 10 s
 * (~360/min), and lowering the threshold far enough to catch it would take out
 * a gym behind one NAT, which is exactly the failure the rate-limit rule's own
 * comment warns about.
 *
 * **What it can be caught by.** In that same sample those nine agents fetched
 * 350 HTML pages and **zero** JavaScript — not one `/_next/static` chunk, not
 * one Sentry tunnel POST. The one real visitor in the window did the mirror
 * image: 33 chunks and no climb pages. A managed challenge is precisely that
 * test, so it separates the two with no list to maintain.
 *
 * **Who never sees it.** The allow rule is first and its action is `skip` over
 * the current ruleset, so every search engine and share unfurler on
 * CRAWLER_ALLOW_TOKENS bypasses this. That is why `baiduspider` and `qwantify`
 * were added there in the same change: they send people back and were relying
 * on passing by default, which this rule ends.
 *
 * **What it costs.** A first-time human visitor landing on a climb page from
 * search gets one sub-second check, then a `cf_clearance` cookie covers them.
 * At roughly 30-50 real web visitors a day that is a small price for dropping
 * the majority of origin renders.
 *
 * Deliberately NOT excluding signed-in visitors on a session-cookie check. The
 * WAF can only test that a cookie NAME is present, so `Cookie:
 * <session-name>=anything` would be a one-line bypass for the scraper. The
 * clearance cookie already keeps a logged-in climber from being re-challenged.
 *
 * **Broadened from `/view/` alone to `/view/` + `/list` + `/setter/` three
 * hours after it shipped, because the farm did not leave — it moved.** Same
 * nine rotating strings, measured 2026-09-11 08:34-08:53 UTC (n=501): zero
 * climb-view requests, and instead 102 `/setter/` and 67 `/list`, 81% of what
 * it still sends. `/list` is the expensive half at 395 ms average against
 * `/setter/`'s 167 ms.
 *
 * **Then `/view/` came back OUT the same day, because it broke link previews.**
 * A climb page is the thing people share, and an unfurler reads its `og:image`
 * tag. No unfurler executes JavaScript, so a managed challenge is an
 * unconditional fail for every one of them — measured on a live climb page:
 * Slackbot, Discordbot, Twitterbot, facebookexternalhit, WhatsApp and Applebot
 * passed only because they are on CRAWLER_ALLOW_TOKENS, while Signal, Bluesky,
 * Mastodon, Teams and a plain Safari string all got `403 cf-mitigated:
 * challenge` and never saw the tag.
 *
 * That is structural, not a tuning problem: **you cannot JavaScript-challenge a
 * page you want people to share**, because naming every unfurler that will ever
 * exist is not a list anyone can finish. The allow list was widened anyway so
 * the common ones survive if `/view/` is ever re-challenged, but the durable
 * answer is to leave shareable surfaces out of this rule.
 *
 * It costs nothing today: the farm had already abandoned `/view/` entirely by
 * the 08:34 sample. If it returns there, the lever is a non-JavaScript signal,
 * not this one.
 *
 * The homepage is deliberately still NOT challenged. The farm hit it 8 times
 * in that window, and it is the one page a real first-time visitor is most
 * likely to land on before any clearance cookie exists.
 *
 * `/setter/` is a `contains`, not a `starts_with`, so the `/de`, `/es` and
 * `/fr` twins come along; Cloudflare cannot strip a locale prefix. `/list`
 * keeps `ends_with` to match the cache rule's definition of the same surface.
 */
export const BOARD_CONTENT_CHALLENGE_EXPRESSION =
  `(http.host eq "${WWW_HOSTNAME}"` +
  ` and (ends_with(http.request.uri.path, "${LIST_PAGE_PATH_SUFFIX}")` +
  ` or http.request.uri.path contains "${SETTER_PATH_SEGMENT}"))` +
  ` and not (http.request.method eq "GET" and ${claudeSearchTokenExpression})`;

/**
 * The apex, and only the apex. `http.host` is the request's Host header, so this
 * never matches www, ws, assets, app or updates — each of which is a different
 * host on the same zone and must keep serving itself.
 */
export const APEX_REDIRECT_EXPRESSION = `http.host eq "${APEX_HOSTNAME}"`;

/**
 * The destination, rebuilt per request so `/kilter/…` lands on the same page
 * under www rather than on the homepage.
 *
 * Only the path is concatenated: `preserve_query_string: true` on the rule
 * appends the original query string, which is both simpler and the shape
 * Cloudflare documents. `http.request.uri.path` always starts with `/`, so a
 * bare `https://boardsesh.com` redirects to `https://www.boardsesh.com/`.
 */
export const APEX_REDIRECT_TARGET_EXPRESSION = `concat("https://${WWW_HOSTNAME}", http.request.uri.path)`;

/** Public custom domain for the R2 user-media bucket. */
export const MEDIA_HOSTNAME = 'media.boardsesh.com';

/**
 * Where the R2 static-assets bucket is proved before `assets.boardsesh.com`
 * points at it.
 *
 * The catalogue keys are `static/v1/<sha256>`: content-addressed, immutable,
 * written only when missing and never deleted. So Tigris and R2 can hold the
 * identical catalogue at the same time, and the publisher can upload and
 * validate all 365 objects through this hostname — signed HEAD, public GET,
 * SHA-256, MIME, cache headers, CORS — while every reader is still on Tigris.
 * That dry run is what proves R2 before the cutover, not after.
 */
export const ASSETS_STAGING_HOSTNAME = 'assets-r2.boardsesh.com';

/** Public R2 custom domain for the mobile board-snapshot artifacts. */
export const SNAPSHOTS_HOSTNAME = 'snapshots.boardsesh.com';

export const ASSETS_CACHE_RULE_DESCRIPTION = 'boardsesh:assets-edge-cache (managed by scripts/cloudflare-apply.ts)';

/**
 * Edge-cache the immutable asset catalogue.
 *
 * The objects already carry `public, max-age=31536000, immutable`, and most of
 * them are `.webp`/`.png`, which Cloudflare caches by extension anyway. The rule
 * exists for `static/v1/manifest.json`, whose extension is NOT on that default
 * list, and because this zone has twice been bitten by relying on the default
 * (the board-render route, and www's HTML). Declaring it is cheaper than
 * rediscovering it.
 *
 * Covers the staging hostname as well, for the same reason as the CORS rule: a
 * dry run that does not exercise edge caching has not rehearsed the thing the
 * move is for. The publisher's `cf-cache-status` and `cache-control` assertions
 * then mean the same thing on both hosts.
 *
 * Next's hashed build assets are retained alongside catalogued public assets.
 * The path literals are repeated rather than imported: infra/cloudflare
 * has no workspace dependencies, by design.
 */
export const ASSETS_CACHE_EXPRESSION =
  `((http.host eq "${ASSETS_HOSTNAME}" or http.host eq "${ASSETS_STAGING_HOSTNAME}") ` +
  `and (starts_with(http.request.uri.path, "/static/v1/") or starts_with(http.request.uri.path, "/_next/static/")))`;

export const NEXT_STATIC_CACHE_RULE_DESCRIPTION =
  'boardsesh:next-static-edge-cache (managed by scripts/cloudflare-apply.ts)';
export const NEXT_STATIC_REQUEST_HEADER_RULE_DESCRIPTION =
  'boardsesh:next-static-request-headers (managed by scripts/cloudflare-apply.ts)';

const nextStaticPath = 'starts_with(http.request.uri.path, "/_next/static/")';
const nextStaticHosts = `http.host in {"${WWW_HOSTNAME}" "${ASSETS_HOSTNAME}" "${ASSETS_STAGING_HOSTNAME}"}`;

export const ASSETS_CORS_HEADER_RULE_DESCRIPTION =
  'boardsesh:assets-cors-header (managed by scripts/cloudflare-apply.ts)';

/**
 * Both hostnames, so the rule is already live and proven on staging before
 * `assets.boardsesh.com` ever resolves to R2.
 *
 * The response-header rule applies on both public domains independently of
 * whether the request includes Origin, keeping cached CORS responses safe.
 */
export const ASSETS_CORS_HEADER_EXPRESSION = `(http.host eq "${ASSETS_HOSTNAME}" or http.host eq "${ASSETS_STAGING_HOSTNAME}")`;

export const SNAPSHOTS_CACHE_RULE_DESCRIPTION =
  'boardsesh:snapshots-edge-cache (managed by scripts/cloudflare-apply.ts)';
export const SNAPSHOTS_CACHE_EXPRESSION =
  `(http.host eq "${SNAPSHOTS_HOSTNAME}" ` + `and starts_with(http.request.uri.path, "/board-snapshots/"))`;
export const SNAPSHOTS_CORS_HEADER_RULE_DESCRIPTION =
  'boardsesh:snapshots-cors-header (managed by scripts/cloudflare-apply.ts)';
export const SNAPSHOTS_CORS_HEADER_EXPRESSION = `http.host eq "${SNAPSHOTS_HOSTNAME}"`;

/**
 * Public R2 custom domain for OTA update assets.
 *
 * xprem answers each asset request on `updates.boardsesh.com` with a redirect
 * here once its `CDN_BASE_URL` points at this host (infra/railway). Objects are
 * immutable and named by the SHA-256 of their content (`{appId}/cas/<hash>`),
 * so a cached copy can never go stale and nothing ever needs purging.
 */
export const OTA_ASSETS_HOSTNAME = 'ota-assets.boardsesh.com';

export const OTA_ASSETS_CACHE_RULE_DESCRIPTION =
  'boardsesh:ota-assets-edge-cache (managed by scripts/cloudflare-apply.ts)';
/**
 * The whole host, because `cas/<hash>` keys have no file extension and
 * Cloudflare only caches a fixed extension list by default.
 */
export const OTA_ASSETS_CACHE_EXPRESSION = `http.host eq "${OTA_ASSETS_HOSTNAME}"`;
export const OTA_ASSETS_COMPRESSION_RULE_DESCRIPTION =
  'boardsesh:ota-assets-compression (managed by scripts/cloudflare-apply.ts)';
export const OTA_ASSETS_COMPRESSION_EXPRESSION = `http.host eq "${OTA_ASSETS_HOSTNAME}"`;

/** Keep this marker stable: it identifies the managed Next transport policy. */
export const NEXT_STATIC_COMPRESSION_RULE_DESCRIPTION =
  'boardsesh:next-static-compression (managed by scripts/cloudflare-apply.ts)';
export const NEXT_STATIC_COMPRESSION_EXPRESSION =
  `(http.host in {"${WWW_HOSTNAME}" "${ASSETS_HOSTNAME}" "${ASSETS_STAGING_HOSTNAME}"}` +
  ' and http.request.method in {"GET" "HEAD"}' +
  ' and starts_with(http.request.uri.path, "/_next/static/")' +
  ' and (ends_with(http.request.uri.path, ".js")' +
  ' or ends_with(http.request.uri.path, ".mjs")' +
  ' or ends_with(http.request.uri.path, ".css")))';

export const MARKETING_EMAIL_RULE_DESCRIPTION =
  'boardsesh:critical-marketing-email (managed by scripts/cloudflare-apply.ts)';
export const MARKETING_EMAIL_EXPRESSION =
  `(http.host eq "${WWW_HOSTNAME}"` +
  ' and http.request.method in {"GET" "HEAD"}' +
  ' and http.request.uri.path in {"/" "/apps/kilter"})';

export const OBSERVE_COUNTRY_HEADER_RULE_DESCRIPTION =
  'boardsesh:observe-country-header (managed by scripts/cloudflare-apply.ts)';
export const OBSERVE_COUNTRY_HEADER_EXPRESSION = `http.host eq "${UPDATES_HOSTNAME}"`;
export const OBSERVE_COUNTRY_HEADER_NAME = 'X-Geo-Country';

/** Quebec detection: one coarse province header, no city or coordinates. */
export const CONSENT_REGION_HEADER_RULE_DESCRIPTION =
  'boardsesh:consent-region-header (managed by scripts/cloudflare-apply.ts)';
export const CONSENT_REGION_HEADER_EXPRESSION = `http.host eq "${WS_HOSTNAME}" and http.request.uri.path eq "/graphql" and ip.src.country eq "CA"`;

/**
 * CORS for public, immutable objects fetched directly by clients.
 *
 * `origins: ['*']` is deliberate, and tightening it to a list of our own origins
 * would be a mistake. R2 echoes the matching origin back, so a list makes the
 * response vary by request — and Cloudflare does not key its cache on `Vary`
 * below Enterprise. One cached copy would then be served to every origin, which
 * is either a CORS failure or a leak depending on which copy won. A constant `*`
 * has no such variance. See RESPONSE_HEADER_RULE_PHASE for the other half of
 * this problem.
 */
export const PUBLIC_READ_CORS: R2Cors = {
  allowedOrigins: ['*'],
  allowedMethods: ['GET', 'HEAD'],
  maxAgeSeconds: 86_400,
};

/**
 * R2 buckets this repo owns, and whether each one is public.
 *
 * R2 has two independent public access paths: custom domains and its managed
 * `r2.dev` URL. It implements no object ACLs or bucket policies, so enabling
 * either path publishes EVERY object in the bucket. Every declaration keeps
 * `r2.dev` disabled; private buckets also declare no custom domain.
 *
 * Buckets are created when absent and NEVER deleted by this tool. Deleting
 * object storage is not something a converge loop should be able to do.
 */
/** A bucket CORS policy, in the shape Cloudflare's R2 CORS API takes. */
export interface R2Cors {
  allowedOrigins: readonly string[];
  allowedMethods: readonly ('GET' | 'HEAD' | 'PUT' | 'POST' | 'DELETE')[];
  maxAgeSeconds: number;
}

/** Keep foreign lifecycle transitions intact when updating our one managed rule. */
export interface R2LifecycleRule {
  id: string;
  enabled: boolean;
  conditions: { prefix: string };
  deleteObjectsTransition?: { condition?: { type: string; maxAge?: number; date?: string } };
  [property: string]: unknown;
}

export const USER_EXPORT_LIFECYCLE_RULE: R2LifecycleRule = {
  id: 'boardsesh-user-data-exports-14d',
  enabled: true,
  conditions: { prefix: 'user-data-exports/' },
  deleteObjectsTransition: { condition: { type: 'Age', maxAge: 14 * 24 * 60 * 60 } },
};

/**
 * Every publish stores one Hermes source map per platform (44 MB for iOS on
 * 2026-10-10), previews included, so without a rule the bucket only grows.
 * xprem keeps each map and its index under `sourcemaps/{appId}/`, with no
 * branch in the key, so the rule cannot spare production maps.
 *
 * The clock runs from the day a map was uploaded, not from the error. So this
 * is a trade: an update still running 35 days after it was published (the last
 * OTA of an old binary) gets raw stack traces for any error xprem has not
 * already symbolicated. Errors grouped before then keep their trace, which is
 * stored in ClickHouse. Lengthen the window if that tail matters more than the
 * storage; nothing expires until 35 days after source maps are switched on.
 */
export const OTA_SOURCEMAP_LIFECYCLE_RULE: R2LifecycleRule = {
  id: 'boardsesh-ota-sourcemaps-35d',
  enabled: true,
  conditions: { prefix: 'sourcemaps/' },
  deleteObjectsTransition: { condition: { type: 'Age', maxAge: 35 * 24 * 60 * 60 } },
};

/** Only routine backups expire. rehearsal/ and cutover/ stay until explicit retirement. */
export const OTA_BACKUP_LIFECYCLE_RULE: R2LifecycleRule = {
  id: 'boardsesh-ota-scheduled-backups-14d',
  enabled: true,
  conditions: { prefix: 'scheduled/' },
  deleteObjectsTransition: { condition: { type: 'Age', maxAge: 14 * 24 * 60 * 60 } },
};

export const STORE_CREATIVES_CANDIDATE_LIFECYCLE_RULE: R2LifecycleRule = {
  id: 'boardsesh-store-creatives-candidates-30d',
  enabled: true,
  conditions: { prefix: 'candidates/' },
  deleteObjectsTransition: { condition: { type: 'Age', maxAge: 30 * 24 * 60 * 60 } },
};

export interface R2BucketDesired {
  name: string;
  /** Hostname serving this bucket publicly, or null when it must stay unreachable. */
  customDomain: string | null;
  /** The development URL is never a supported public path; custom domains carry production traffic. */
  r2DevDomainEnabled: false;
  /**
   * Bucket CORS policy. Omitted means "this repo does not manage CORS here" —
   * NOT "no CORS" — so a bucket whose policy is set elsewhere is left alone
   * rather than silently cleared.
   */
  cors?: R2Cors;
  /** Only this rule ID is managed; all other lifecycle rules remain untouched. */
  lifecycleRule?: R2LifecycleRule;
  /**
   * Cloudflare location hint, applied only at creation time and immutable
   * afterwards. Omitted lets Cloudflare choose on first write.
   */
  locationHint?: 'apac' | 'eeur' | 'enam' | 'oc' | 'weur' | 'wnam';
}

export const desiredR2Buckets: readonly R2BucketDesired[] = [
  // Database copies contain sealed signing keys and device telemetry. Never public.
  {
    name: 'boardsesh-ota-backups',
    customDomain: null,
    r2DevDomainEnabled: false,
    locationHint: 'oc',
    lifecycleRule: OTA_BACKUP_LIFECYCLE_RULE,
  },
  // Public review media; approved creatives and reviewed physical footage never expire.
  {
    name: 'boardsesh-store-creatives',
    customDomain: 'store-creatives.boardsesh.com',
    r2DevDomainEnabled: false,
    lifecycleRule: STORE_CREATIVES_CANDIDATE_LIFECYCLE_RULE,
  },
  // Avatars, gym images, beta-link thumbnails and every resize variant.
  { name: 'boardsesh-user-media', customDomain: MEDIA_HOSTNAME, r2DevDomainEnabled: false },
  // User data exports and MoonBoard OCR submissions. MUST stay domain-less.
  {
    name: 'boardsesh-user-private',
    customDomain: null,
    r2DevDomainEnabled: false,
    lifecycleRule: USER_EXPORT_LIFECYCLE_RULE,
  },
  // Repo-owned board art, icons and brand marks — the catalogue behind
  // assets.boardsesh.com, moving off Tigris (which serves it HTTP/1.1 from a
  // single region, measured 614 ms TTFB and 4.62 s for 24 images from Sydney,
  // with no edge cache because a Tigris custom domain cannot be proxied).
  //
  // Attach the live hostname only after the complete historical inventory
  // passes staging verification and Production Deploy is frozen and drained.
  // Keep the staging domain for verification. See docs/operations/static-assets.md.
  {
    name: 'boardsesh-static-assets',
    customDomain: ASSETS_HOSTNAME,
    r2DevDomainEnabled: false,
    cors: PUBLIC_READ_CORS,
  },
  // Mobile bootstrap databases and manifests. Readers stay on Tigris until a
  // complete R2 export has passed the migration checks in docs/data/board-snapshots.md.
  {
    name: 'boardsesh-board-snapshots',
    customDomain: SNAPSHOTS_HOSTNAME,
    r2DevDomainEnabled: false,
    cors: PUBLIC_READ_CORS,
  },
  // OTA update assets. Public by URL: an object is reachable by anyone who
  // holds its content hash, which covers production and `pr-*` preview bundles
  // alike. The JS is the compiled form of this public repository, so the URL
  // being the only capability is acceptable. xprem still owns every write, and
  // updates.boardsesh.com stays the endpoint clients are built against.
  // No CORS: only the native expo-updates client reads these.
  { name: 'boardsesh-ota-v3', customDomain: OTA_ASSETS_HOSTNAME, r2DevDomainEnabled: false },
  // Hermes source maps for OTA updates, written by xprem at publish once
  // UPLOAD_SOURCEMAPS is on. MUST stay domain-less: a map embeds the app's
  // source with its comments, and xprem refuses to keep maps in a bucket its
  // CDN_BASE_URL fronts, which is why they cannot share boardsesh-ota-v3.
  {
    name: 'boardsesh-ota-sourcemaps',
    customDomain: null,
    r2DevDomainEnabled: false,
    lifecycleRule: OTA_SOURCEMAP_LIFECYCLE_RULE,
  },
];

/**
 * The rules a plan gate may name. A gate on any other description is a type
 * error, and `resolveCloudflareStateForPlan` refuses a gate on a rule that is
 * not declared.
 */
export type PlanGatedRuleDescription =
  | typeof PARTNER_API_FLOOD_RATE_LIMIT_RULE_DESCRIPTION
  | typeof PARTNER_API_FLOOD_EXEMPT_RULE_DESCRIPTION;

/**
 * Rules that need a dearer plan than Free, by description.
 *
 * - The flood rate limit is a second rate-limit rule. Free allows 1, which the
 *   climb-view rule holds; Pro allows 2.
 * - The exemption, declared only once an exempt list has an entry, is a sixth
 *   WAF custom rule. Free allows 5, all in use; Pro allows 20.
 */
export const MINIMUM_PLAN_BY_RULE: Readonly<Partial<Record<PlanGatedRuleDescription, ZonePlan>>> = {
  [PARTNER_API_FLOOD_RATE_LIMIT_RULE_DESCRIPTION]: 'pro',
  ...(declaredPartnerApiFloodExemptRules.length > 0 ? { [PARTNER_API_FLOOD_EXEMPT_RULE_DESCRIPTION]: 'pro' } : {}),
};

/**
 * Every rule this repo wants, whatever the plan. `desiredCloudflareState`
 * below is what `cf:apply` converges: this, minus the rules the zone's plan
 * has no room for.
 */
export const declaredCloudflareState: CloudflareDesiredState = {
  zoneName: ZONE_NAME,
  dnsRecords: [
    ...otaDnsRecords(OTA_HOSTING_PROVIDER),
    {
      management: 'full',
      name: DOCS_HOSTNAME,
      type: 'CNAME',
      content: DOCS_PAGES_CNAME_TARGET,
      ttl: 1,
      proxied: true,
    },
    {
      management: 'proxied-only',
      name: WS_HOSTNAME,
      proxied: true,
    },
    // The DR standby's route to the production primary. Fully managed and
    // created when absent.
    //
    // `proxied: false` is load-bearing and not a preference: this carries the
    // PostgreSQL wire protocol on a high port, and Cloudflare's proxy handles
    // neither raw TCP nor a non-HTTP port. Orange-clouding it would stop
    // replication outright.
    //
    // Nothing here terminates TLS. The primary presents its own certificate
    // end-to-end and the standby verifies it with sslmode=verify-full against
    // this name, so the record is pure indirection.
    {
      management: 'full',
      name: DR_PRIMARY_HOSTNAME,
      type: 'CNAME',
      content: DR_PRIMARY_CNAME_TARGET,
      ttl: 1,
      proxied: false,
      settings: {
        flatten_cname: false,
      },
    },
    // www points at the Railway web service (#4655, epic #4648). It landed here
    // first as proxy-only, orange-cloud-only ownership of a record that still
    // pointed at Vercel; this entry is the flip that took ownership of the
    // target too and PATCHed it onto Railway. The apex → www redirect (#5027)
    // must already be live before this record is applied, or the apex briefly
    // has nothing behind it. No `settings`: Cloudflare always flattens a
    // proxied CNAME, so flatten_cname is not a field this record can own (see
    // FullyManagedDnsRecordDesired.settings). See the "Flipping www to a new
    // origin" section of docs/operations/cloudflare.md for the full mechanics and rollback.
    {
      management: 'full',
      name: WWW_HOSTNAME,
      type: 'CNAME',
      content: WWW_RAILWAY_CNAME_TARGET,
      ttl: 1,
      proxied: true,
    },
    // Railway's ownership proof for the partner API host. Listed before the
    // CNAME so one apply creates the proof first.
    {
      management: 'full',
      name: API_RAILWAY_VERIFY_HOSTNAME,
      type: 'TXT',
      content: API_RAILWAY_VERIFY_VALUE,
      ttl: 1,
      proxied: false,
    },
    // The partner API host (#6981) points at the backend service. Proxied, so
    // Cloudflare terminates TLS and the backend sees CF-Connecting-IP. No
    // `settings`, for the same reason as www above.
    {
      management: 'full',
      name: API_HOSTNAME,
      type: 'CNAME',
      content: API_RAILWAY_CNAME_TARGET,
      ttl: 1,
      proxied: true,
    },
    // The apex is originless: it exists so Cloudflare terminates the request and
    // the apex → www redirect rule below answers it. Until now it was a DNS-only
    // A record to Vercel (76.76.21.21) and VERCEL served the apex → www 308;
    // converging this record takes Vercel out of that path entirely.
    //
    // `A` deliberately matches the type the live record already has, so the
    // apply is an in-place update of content + the proxied flag rather than a
    // type change — see APEX_ORIGINLESS_ADDRESS.
    {
      management: 'full',
      name: APEX_HOSTNAME,
      type: 'A',
      content: APEX_ORIGINLESS_ADDRESS,
      ttl: 1,
      // Load-bearing. Grey-clouded, this record answers with an unroutable
      // address and boardsesh.com stops resolving to anything that serves.
      proxied: true,
    },
  ],
  cacheRules: [
    {
      description: CACHE_RULE_DESCRIPTION,
      expression: OG_CACHE_EXPRESSION,
      action: 'set_cache_settings',
      action_parameters: {
        cache: true,
        edge_ttl: { mode: 'bypass_by_default' },
        // Pin browser TTL to the origin header so a zone-level Browser Cache TTL
        // can't override the 1y immutable max-age.
        browser_ttl: { mode: 'respect_origin' },
      },
      enabled: true,
    },
    {
      description: BOARD_RENDER_CACHE_RULE_DESCRIPTION,
      expression: BOARD_RENDER_CACHE_EXPRESSION,
      action: 'set_cache_settings',
      action_parameters: {
        cache: true,
        // Same reasoning as the og rule: a successful render is immutable for a
        // year, while a 503 from the render semaphore's load-shedding path sends
        // `Cache-Control: no-store` and a 400 sends none at all. bypass_by_default
        // caches the first and never the others.
        edge_ttl: { mode: 'bypass_by_default' },
        browser_ttl: { mode: 'respect_origin' },
      },
      enabled: true,
    },
    {
      description: BACKEND_BOARD_RENDER_CACHE_RULE_DESCRIPTION,
      expression: BACKEND_BOARD_RENDER_CACHE_EXPRESSION,
      action: 'set_cache_settings',
      action_parameters: {
        cache: true,
        edge_ttl: { mode: 'bypass_by_default' },
        browser_ttl: { mode: 'respect_origin' },
      },
      enabled: true,
    },
    // The www HTML pages the middleware already marks CDN-cacheable (#4652).
    // Without this rule those headers are inert — Cloudflare caches by file
    // extension by default, so a page route measured `cf-cache-status: DYNAMIC`
    // while sending `s-maxage=86400`, and every crawler hit re-rendered at the
    // single Railway replica. See WWW_HTML_CACHE_EXPRESSION for what each gate
    // in the expression is holding back.
    {
      description: WWW_HTML_CACHE_RULE_DESCRIPTION,
      expression: WWW_HTML_CACHE_EXPRESSION,
      action: 'set_cache_settings',
      action_parameters: {
        cache: true,
        // Load-bearing, and the reason the expression does not have to
        // enumerate every dynamic case. Next overwrites `Cache-Control` with
        // `private, no-cache, no-store` on these routes and the middleware adds
        // `CDN-Cache-Control` alongside it, which Cloudflare ranks higher; a
        // genuinely dynamic response (a user-specific filter, the sticky-locale
        // 307) reaches the edge with NO CDN-Cache-Control and so bypasses on
        // its own. `override_origin` would be the dangerous setting here: it
        // ignores the origin AND strips Set-Cookie in order to cache.
        // A 4xx or 5xx also bypasses: the origin rewrites the middleware's
        // CDN-Cache-Control to `no-store` on any error response
        // (packages/web/app/lib/error-response-cdn-cache.server.ts).
        edge_ttl: { mode: 'bypass_by_default' },
        browser_ttl: { mode: 'respect_origin' },
      },
      enabled: true,
    },
    {
      description: ASSETS_CACHE_RULE_DESCRIPTION,
      expression: ASSETS_CACHE_EXPRESSION,
      action: 'set_cache_settings',
      action_parameters: {
        cache: true,
        // Same shape as every other rule here: honour the origin's own
        // Cache-Control, so the audit manifest's `max-age=60, must-revalidate`
        // is respected and an error response with no Cache-Control never enters
        // the edge cache at all.
        edge_ttl: { mode: 'bypass_by_default' },
        // Pin the browser TTL to the origin header so a zone-level Browser
        // Cache TTL cannot undercut the 1-year immutable max-age.
        browser_ttl: { mode: 'respect_origin' },
      },
      enabled: true,
    },
    {
      description: SNAPSHOTS_CACHE_RULE_DESCRIPTION,
      expression: SNAPSHOTS_CACHE_EXPRESSION,
      action: 'set_cache_settings',
      action_parameters: {
        cache: true,
        edge_ttl: { mode: 'bypass_by_default' },
        browser_ttl: { mode: 'respect_origin' },
      },
      enabled: true,
    },
    {
      description: OTA_ASSETS_CACHE_RULE_DESCRIPTION,
      expression: OTA_ASSETS_CACHE_EXPRESSION,
      action: 'set_cache_settings',
      action_parameters: {
        cache: true,
        // xprem uploads `cas/` objects with `Cache-Control: max-age=31556926`,
        // so honouring the origin gives a one-year edge TTL, and a 404 for a
        // key that does not exist yet is never cached.
        edge_ttl: { mode: 'bypass_by_default' },
        browser_ttl: { mode: 'respect_origin' },
      },
      enabled: true,
    },
    {
      description: WWW_MARKETING_HTML_CACHE_RULE_DESCRIPTION,
      expression: WWW_MARKETING_HTML_CACHE_EXPRESSION,
      action: 'set_cache_settings',
      action_parameters: {
        cache: true,
        edge_ttl: { mode: 'bypass_by_default' },
        browser_ttl: { mode: 'respect_origin' },
      },
      enabled: true,
    },
    {
      // Partner climb images. An image is cached for what its URL has left, at
      // most a day; errors send `no-store`, so bypass_by_default keeps them out.
      // A withdrawn climb or a suspended app therefore stops being served from
      // the edge within a day. This is the tenth cache rule, the Free plan's
      // last; a new one needs a rule merged or the zone on Pro.
      description: PARTNER_IMAGES_CACHE_RULE_DESCRIPTION,
      expression: PARTNER_IMAGES_CACHE_EXPRESSION,
      action: 'set_cache_settings',
      action_parameters: {
        cache: true,
        edge_ttl: { mode: 'bypass_by_default' },
        browser_ttl: { mode: 'respect_origin' },
      },
      enabled: true,
    },
    {
      // The narrower policy wins when an R2 URL also matches ASSETS_CACHE_EXPRESSION.
      description: NEXT_STATIC_CACHE_RULE_DESCRIPTION,
      expression: `(${nextStaticHosts} and http.request.method in {"GET" "HEAD"} and ${nextStaticPath})`,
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
    },
  ],
  wafRules: [
    // Absent while both exempt lists are empty. Pro and above once declared
    // (MINIMUM_PLAN_BY_RULE). First, so the allow rule's skip of the remaining
    // custom rules can never jump over it. It skips only the rate-limit phase:
    // every other custom rule still runs for the requests it matches.
    ...declaredPartnerApiFloodExemptRules,
    // MUST precede the general allow rule, which skips the remaining custom rules.
    {
      description: PERPLEXITY_PUBLIC_GUIDES_RULE_DESCRIPTION,
      expression: PERPLEXITY_PUBLIC_GUIDES_EXPRESSION,
      action: 'skip',
      action_parameters: { phases: ['http_request_sbfm'] },
      enabled: true,
    },
    // MUST precede every block rule — see CloudflareDesiredState.wafRules.
    {
      description: CRAWLER_ALLOW_RULE_DESCRIPTION,
      expression: CRAWLER_ALLOW_EXPRESSION,
      action: 'skip',
      action_parameters: { ruleset: 'current' },
      enabled: true,
    },
    {
      description: CRAWLER_BLOCK_RULE_DESCRIPTION,
      expression: CRAWLER_BLOCK_EXPRESSION,
      action: 'block',
      enabled: true,
    },
    // After the allow rule, which is what exempts allow-listed agents from it.
    {
      description: AUTOMATION_DEFAULT_DENY_RULE_DESCRIPTION,
      expression: AUTOMATION_DEFAULT_DENY_EXPRESSION,
      action: 'block',
      enabled: true,
    },
    // MUST stay last. It is the only rule here that can catch an ordinary
    // browser string, so every agent we have an opinion about — allowed or
    // blocked — has to be judged before it.
    {
      description: BOARD_CONTENT_CHALLENGE_RULE_DESCRIPTION,
      expression: BOARD_CONTENT_CHALLENGE_EXPRESSION,
      action: 'managed_challenge',
      enabled: true,
    },
  ],
  rateLimitRules: [
    {
      description: CLIMB_VIEW_RATE_LIMIT_RULE_DESCRIPTION,
      expression: CLIMB_VIEW_RATE_LIMIT_EXPRESSION,
      // The Free plan allows exactly one rate-limit action: `block`. Every
      // gentler option was rejected at apply time — `log` (Enterprise-only)
      // and `managed_challenge` (`not entitled to use the managed_challenge
      // action in ratelimiting`). So the threshold below is deliberately
      // generous: it is sized to catch a single-IP bulk crawler, not to
      // shave a busy gym's traffic, because a block — even a 10 s one —
      // is exactly the failure mode that throttles climbers behind one NAT.
      // Roll back by flipping `enabled: false` and re-applying.
      action: 'block',
      ratelimit: {
        characteristics: ['ip.src', 'cf.colo.id'],
        // The zone is confirmed FREE plan: the production apply of period: 60
        // failed with `not entitled to use the period 60, can only use a
        // period among [10]` — 10s is the only period Free accepts.
        period: 10,
        // 60 per 10 s per IP per colo (≈360/min sustained). A bulk crawler
        // sustaining 6 req/s from one address trips it; a gym behind one NAT
        // would need 60 climb-page loads (prefetches included — the Free
        // plan cannot exclude them, see the expression note) inside 10 s, and
        // is then blocked for 10 s, not challenged.
        requests_per_period: 60,
        // 10s is the Free-plan ceiling (Pro allows up to 60s). Raise to 60
        // once the zone's plan is confirmed Pro or above.
        mitigation_timeout: 10,
      },
      enabled: true,
    },
    // Pro and above (MINIMUM_PLAN_BY_RULE). Numbers and their reasons are on
    // PARTNER_API_FLOOD_REQUESTS_PER_MINUTE. `block` answers 429, which every
    // partner already retries; a challenge would be useless here, because an
    // API client cannot run one.
    {
      description: PARTNER_API_FLOOD_RATE_LIMIT_RULE_DESCRIPTION,
      expression: PARTNER_API_FLOOD_EXPRESSION,
      action: 'block',
      ratelimit: {
        characteristics: ['ip.src', 'cf.colo.id'],
        // One minute, the same window as every backend partner limit. Pro
        // accepts 10 or 60; Free accepts only 10.
        period: 60,
        requests_per_period: PARTNER_API_FLOOD_REQUESTS_PER_MINUTE,
        // An address that crosses the threshold loses the API host for one
        // minute, then is counted afresh. Long enough to cut a flood to
        // roughly 5%; short enough that a false positive costs one minute.
        mitigation_timeout: 60,
      },
      enabled: true,
    },
  ],
  redirectRules: [
    {
      description: APEX_REDIRECT_RULE_DESCRIPTION,
      expression: APEX_REDIRECT_EXPRESSION,
      action: 'redirect',
      action_parameters: {
        from_value: {
          status_code: 301,
          target_url: { expression: APEX_REDIRECT_TARGET_EXPRESSION },
          preserve_query_string: true,
        },
      },
      enabled: true,
    },
  ],
  requestHeaderRules: [
    {
      description: CONSENT_REGION_HEADER_RULE_DESCRIPTION,
      expression: CONSENT_REGION_HEADER_EXPRESSION,
      action: 'rewrite',
      action_parameters: {
        headers: {
          // Cloudflare removes the header when the expression is empty/undefined.
          // This overwrites or removes caller input on every Canadian GraphQL request.
          [CONSENT_REGION_EDGE_HEADER_NAME]: { operation: 'set', expression: 'ip.src.region_code' },
        },
      },
      enabled: true,
    },
    {
      description: OBSERVE_COUNTRY_HEADER_RULE_DESCRIPTION,
      expression: OBSERVE_COUNTRY_HEADER_EXPRESSION,
      action: 'rewrite',
      action_parameters: {
        headers: {
          [OBSERVE_COUNTRY_HEADER_NAME]: { operation: 'set', expression: 'ip.src.country' },
        },
      },
      enabled: true,
    },
    {
      description: NEXT_STATIC_REQUEST_HEADER_RULE_DESCRIPTION,
      expression: `(${nextStaticHosts} and ${nextStaticPath})`,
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
  ],
  responseHeaderRules: [
    {
      description: ASSETS_CORS_HEADER_RULE_DESCRIPTION,
      expression: ASSETS_CORS_HEADER_EXPRESSION,
      action: 'rewrite',
      action_parameters: {
        headers: {
          'access-control-allow-origin': { operation: 'set', value: '*' },
        },
      },
      enabled: true,
    },
    {
      description: SNAPSHOTS_CORS_HEADER_RULE_DESCRIPTION,
      expression: SNAPSHOTS_CORS_HEADER_EXPRESSION,
      action: 'rewrite',
      action_parameters: {
        headers: {
          'access-control-allow-origin': { operation: 'set', value: '*' },
        },
      },
      enabled: true,
    },
  ],
  compressionRules: [
    {
      description: OTA_ASSETS_COMPRESSION_RULE_DESCRIPTION,
      expression: OTA_ASSETS_COMPRESSION_EXPRESSION,
      action: 'compress_response',
      action_parameters: {
        // Both native clients advertise Brotli (URLSession on iOS, OkHttp's
        // Brotli interceptor on Android); gzip is the fallback.
        algorithms: [{ name: 'brotli' }, { name: 'gzip' }],
      },
      enabled: true,
    },
    {
      description: NEXT_STATIC_COMPRESSION_RULE_DESCRIPTION,
      expression: NEXT_STATIC_COMPRESSION_EXPRESSION,
      action: 'compress_response',
      action_parameters: {
        // Measured smaller than Zstandard on startup JS/CSS; keep both fallbacks.
        algorithms: [{ name: 'brotli' }, { name: 'zstd' }, { name: 'gzip' }],
      },
      enabled: true,
    },
  ],
  configurationRules: [
    {
      description: MARKETING_EMAIL_RULE_DESCRIPTION,
      expression: MARKETING_EMAIL_EXPRESSION,
      action: 'set_config',
      // These public contacts already appear in the server's Flight data.
      // Preserve native mail links without injecting a parser-blocking decoder.
      action_parameters: { email_obfuscation: false },
      enabled: true,
    },
  ],
  ssl: {
    mode: REQUIRED_SSL_MODE,
  },
};

const resolvedForZonePlan = resolveCloudflareStateForPlan(
  declaredCloudflareState,
  CLOUDFLARE_ZONE_PLAN,
  MINIMUM_PLAN_BY_RULE,
);

/** What `cf:apply` converges on today's plan. */
export const desiredCloudflareState: CloudflareDesiredState = resolvedForZonePlan.desired;

/** Declared rules today's plan has no room for. `cf:apply` prints them on every run. */
export const withheldCloudflareRules: readonly WithheldCloudflareRule[] = resolvedForZonePlan.withheld;
