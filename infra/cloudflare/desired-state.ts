// The desired-state shapes `infra/cloudflare/config.ts` declares and
// `scripts/cloudflare-apply.ts` converges: plain types plus the SSL mode
// ladder. config.ts re-exports all of it, so importers keep one entry point.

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
