/// <reference types="node" />

/**
 * Config-as-code for the Cloudflare-managed boardsesh.com zone. Reads the declarative
 * desired state (infra/cloudflare/config.ts), fetches the live zone state, diffs them
 * (infra/cloudflare/plan.ts), and reports or converges the delta. Idempotent: a second
 * run with no drift is a no-op.
 *
 * What it manages (and nothing else on the zone):
 *   - DNS: the `ws.boardsesh.com` record's proxied flag → true (orange cloud). The
 *     record's target/type/content are NOT managed — the record already exists.
 *     R2 owns the `assets.boardsesh.com` record through its bucket custom domain;
 *     this tool must not recreate the retained Tigris rollback CNAME.
 *     `www.boardsesh.com` is proxy-only managed like `ws`, so the origin flip
 *     off Vercel is one edit to infra/cloudflare/config.ts (#4655). The apex
 *     `boardsesh.com` is fully managed as a PROXIED, originless A record to the
 *     reserved `192.0.2.0` so Cloudflare terminates it and the redirect rule
 *     below answers — it no longer reaches Vercel at all. Keeping it an A record
 *     makes that an in-place update of the record Vercel already owns rather
 *     than a record-type change.
 *   - Redirect: one rule in the http_request_dynamic_redirect phase sending the
 *     apex to www with a 301, preserving path and query.
 *   - Cache: declares the rules in the http_request_cache_settings phase,
 *     including share cards and partner images that honor origin cache headers.
 *     Dashboard rules are preserved and count toward the live plan's quota.
 *   - SSL: asserts the zone SSL/TLS mode is `strict` (Full (strict)). If the zone-wide
 *     mode is weaker it is REPORTED, never silently changed — the setting affects every
 *     hostname on the zone. Pass --allow-zone-ssl to opt into setting it.
 *   - Plan: reads the zone's plan and compares it with CLOUDFLARE_ZONE_PLAN. Rules the
 *     declared plan has no room for (MINIMUM_PLAN_BY_RULE) are listed, never written.
 *
 * Modes:
 *   (default)          Dry-run. Fetch live state, print the diff, exit non-zero if any
 *                      drift exists (so CI can gate on it). Never mutates.
 *   --apply            Perform only the needed mutations. No-op when live matches desired.
 *   --allow-zone-ssl   Also set the zone-wide SSL mode when it is weaker than strict.
 *
 * Usage:
 *   CLOUDFLARE_API_TOKEN=... vp run cf:apply                          # dry-run (default)
 *   CLOUDFLARE_API_TOKEN=... vp run cf:apply -- --apply               # converge
 *   CLOUDFLARE_API_TOKEN=... vp run cf:apply -- --apply --allow-zone-ssl
 *
 * Env:
 *   CLOUDFLARE_API_TOKEN  (required) API token — see TOKEN_SCOPES below for the exact scopes.
 *   CLOUDFLARE_ZONE_ID    (optional) Skip the name→id lookup. When unset, the zone id is
 *                         resolved by name "boardsesh.com" via the API (needs Zone.Zone Read).
 *
 * See docs/web/og-climb.md ("Cloudflare in front of ws.boardsesh.com").
 */

import { pathToFileURL } from 'node:url';
import {
  CLOUDFLARE_ZONE_PLAN,
  ZONE_NAME,
  desiredCloudflareState,
  desiredR2Buckets,
  withheldCloudflareRules,
} from '../infra/cloudflare/config';
import type {
  DnsRecordDesired,
  FullyManagedDnsRecordDesired,
  R2BucketDesired,
  R2Cors,
  R2LifecycleRule,
  SslMode,
  ZonePlan,
} from '../infra/cloudflare/config';
import {
  MANAGED_RULE_PHASES,
  R2LifecyclePolicyBlockedError,
  buildPlan,
  checkZonePlan,
  ruleQuotaProblems,
  diffR2Bucket,
  r2CorsHasUnmanagedRules,
  r2CorsMatches,
  mergeR2LifecycleRule,
  r2LifecycleRuleMatches,
  resolveRulePhase,
  upsertCacheRule,
} from '../infra/cloudflare/plan';
import type { LiveDnsRecord, LiveR2Bucket, LiveState, PlannedChange, RulesetRule } from '../infra/cloudflare/plan';

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';

// The exact Cloudflare API token scopes this tool needs, printed when the token is
// missing so a maintainer can create one with the right (minimal) permissions.
const TOKEN_SCOPES = [
  'Zone.Zone Read             — resolve the zone id by name + read zone list and the zone plan',
  'Zone.DNS Edit              — manage DNS records + read zone CNAME-flattening settings',
  'Zone.Cache Rules Edit      — create/update the managed cache rules',
  'Zone.Zone WAF Edit         — create/update crawler rules and the climb-view and partner API rate-limit rules\n                               (http_request_firewall_custom and http_ratelimit phases)',
  'Zone.Single Redirect Edit  — create/update the apex → www redirect (http_request_dynamic_redirect phase)',
  'Zone.Transform Rules Edit  — create/update the Observe country request-header rule and assets CORS\n                               response-header rule (request/response transform phases)',
  'Zone.Config Rules Edit     — create/update scoped marketing email settings (http_config_settings);\n                               optional during permission bootstrap, required to apply those settings',
  'Zone.Response Compression Edit — create/update the OTA assets compression rule (http_response_compression\n                               phase)',
  'Zone.Zone Settings Read    — read the SSL/TLS mode',
  'Zone.Zone Settings Edit    — ONLY needed with --allow-zone-ssl (to set the zone SSL mode)',
  'Account.Workers R2 Storage Edit — create R2 buckets + attach their custom domains (Read is not enough:\n                               it detects drift but cannot converge it). Needs CLOUDFLARE_ACCOUNT_ID too.',
];

// Scopes another consumer of the SAME Production-environment CLOUDFLARE_API_TOKEN
// needs. Printed alongside the list above because a token built from that list
// ALONE authenticates here and fails with `Authentication error [code: 10000]`
// there — which reads as a bad credential, not a missing scope, since
// `wrangler whoami` still succeeds. That regression took app.boardsesh.com off
// the deploy train on 2026-08-25. See the token section of docs/operations/cloudflare.md.
const SHARED_TOKEN_SCOPES = ['Account.Cloudflare Pages Edit — wrangler pages deploy (deploy-app-web)'];

export interface CliOptions {
  apply: boolean;
  allowZoneSsl: boolean;
  help: boolean;
}

export function parseArgs(argv: string[]): CliOptions {
  let apply = false;
  let allowZoneSsl = false;
  let help = false;

  for (const argument of argv) {
    if (argument === '--') {
      continue;
    } else if (argument === '--apply') {
      apply = true;
    } else if (argument === '--dry-run') {
      apply = false;
    } else if (argument === '--allow-zone-ssl') {
      allowZoneSsl = true;
    } else if (argument === '--help' || argument === '-h') {
      help = true;
    }
    // Reject typos loudly — a silently ignored --appply would dry-run when the
    // operator believed they applied.
    else {
      throw new Error(`Unknown flag: ${argument} (see --help)`);
    }
  }

  return { apply, allowZoneSsl, help };
}

interface CloudflareApiError {
  code: number;
  message: string;
}

interface CloudflareEnvelope<TResult> {
  success: boolean;
  errors: CloudflareApiError[];
  messages: unknown[];
  result: TResult;
}

/** Error carrying the HTTP status + surfaced Cloudflare error messages, so callers can branch on status. */
export class CloudflareApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly cfErrors: CloudflareApiError[],
  ) {
    super(message);
    this.name = 'CloudflareApiRequestError';
  }
}

async function cfRequest<TResult>(token: string, method: string, path: string, body?: unknown): Promise<TResult> {
  const response = await fetch(`${CF_API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const rawBody = await response.text();
  let envelope: CloudflareEnvelope<TResult> | null = null;
  try {
    envelope = rawBody ? (JSON.parse(rawBody) as CloudflareEnvelope<TResult>) : null;
  } catch {
    // Non-JSON body (e.g. an HTML error page) — handled below via the raw text.
  }

  if (!response.ok || !envelope || envelope.success === false) {
    const cfErrors = envelope?.errors ?? [];
    const rendered = cfErrors.map((error) => `  - [${error.code}] ${error.message}`).join('\n');
    throw new CloudflareApiRequestError(
      `Cloudflare API ${method} ${path} failed (HTTP ${response.status}).` +
        (rendered ? `\n${rendered}` : `\n  ${rawBody.slice(0, 500)}`),
      response.status,
      cfErrors,
    );
  }

  return envelope.result;
}

export async function resolveZoneId(token: string, zoneName: string): Promise<string> {
  const fromEnv = process.env.CLOUDFLARE_ZONE_ID?.trim();
  if (fromEnv) {
    return fromEnv;
  }

  const zones = await cfRequest<Array<{ id: string; name: string }>>(
    token,
    'GET',
    `/zones?name=${encodeURIComponent(zoneName)}`,
  );
  const zone = zones.find((candidate) => candidate.name === zoneName);
  if (!zone) {
    throw new Error(`Zone "${zoneName}" not found among ${zones.length} zone(s) visible to this token`);
  }
  if (!zone) {
    throw new Error(
      `No Cloudflare zone found for "${zoneName}". Set CLOUDFLARE_ZONE_ID, or grant the token Zone.Zone Read.`,
    );
  }
  return zone.id;
}

/**
 * The record types this tool ever owns.
 *
 * The lookup below is by NAME, and Cloudflare's list endpoint returns every type
 * at that name. `www` and the zone apex routinely carry MX, TXT (SPF, DMARC,
 * domain-verification) and CAA records alongside their address record, and
 * counting those as "the record" would make an ordinary hostname look ambiguous
 * and fail the entire apply. Narrowing to the address types keeps the ambiguity
 * check meaningful: two ADDRESS records at one name is a genuine conflict this
 * tool must not guess its way through.
 */
export const MANAGED_DNS_RECORD_TYPES = ['A', 'AAAA', 'CNAME'] as const;

/**
 * Pick the one record at `name` this tool would own, or null. Throws when the
 * name carries more than one candidate.
 *
 * A desired TXT record (a Railway `_railway-verify.<host>` ownership proof)
 * matches TXT records only; everything else matches the address types. The two
 * never mix, so the SPF and verification TXT records beside an address record
 * stay invisible to it.
 */
export function selectManagedDnsRecord(
  records: LiveDnsRecord[],
  name: string,
  desiredType?: FullyManagedDnsRecordDesired['type'],
): LiveDnsRecord | null {
  const candidateTypes: readonly string[] = desiredType === 'TXT' ? ['TXT'] : MANAGED_DNS_RECORD_TYPES;
  const candidates = records.filter((candidate) => candidate.name === name && candidateTypes.includes(candidate.type));
  if (candidates.length > 1) {
    throw new Error(
      `DNS name "${name}" is ambiguous: Cloudflare returned ${candidates.length} ${desiredType === 'TXT' ? 'TXT' : 'address'} records ` +
        `(${candidates.map((record) => record.type).join(', ')}). Resolve it in the Cloudflare dashboard first.`,
    );
  }
  return candidates[0] ?? null;
}

/** One entry from `GET /accounts/:id/r2/buckets`. */
interface R2BucketListing {
  buckets?: { name: string }[];
}

interface R2CustomDomainListing {
  domains?: { domain: string; enabled?: boolean }[];
}

interface R2ManagedDomain {
  domain: string;
  enabled: boolean;
}

/** Cloudflare's R2 CORS shape: GET and PUT both use it. */
interface R2CorsListing {
  rules?: {
    allowed?: { origins?: string[]; methods?: string[]; headers?: string[] };
    exposeHeaders?: string[];
    maxAgeSeconds?: number;
  }[];
}

/**
 * Read the account's R2 buckets and the custom domain attached to each declared one.
 *
 * Only the declared buckets are inspected: this tool has no opinion about
 * buckets it does not own, and listing domains for all of them would be noise.
 */
/**
 * True for "this token is not allowed to do that", as opposed to a real fault.
 *
 * Exported so the decision is testable without standing up the API: the whole
 * point of it is that a missing scope must not be treated like an outage.
 */
export function isAuthorizationError(error: unknown): boolean {
  return error instanceof CloudflareApiRequestError && (error.status === 401 || error.status === 403);
}

/**
 * True for "that resource does not exist yet".
 *
 * Distinguished from an authorization failure because for CORS they mean the
 * same thing operationally (no policy to read) but not diagnostically: a 404 is
 * the normal state of a brand-new bucket, a 403 is a token that needs a scope.
 */
export function isNotFoundError(error: unknown): boolean {
  return error instanceof CloudflareApiRequestError && error.status === 404;
}

/**
 * Read the account's R2 buckets, or null when this token cannot.
 *
 * Returning null rather than throwing on an authorization failure is
 * deliberate. `cf:apply --apply` runs on every production deploy and owns DNS,
 * WAF, rate-limit and redirect rules for the whole zone; R2 drift detection is
 * a nice-to-have beside that. A token that has not (yet) been granted
 * `Account.Workers R2 Storage` must therefore degrade to "skip R2 and say so",
 * not take www off the deploy train — which is exactly how a token rotation
 * that dropped the Pages scope broke app.boardsesh.com on 2026-08-25.
 *
 * It also means the account-id secret and the token scope can be added in
 * either order without a window where deploys fail.
 */
async function fetchR2State(
  token: string,
  accountId: string,
  desired: readonly R2BucketDesired[],
): Promise<Map<string, LiveR2Bucket> | null> {
  let listing: R2BucketListing;
  try {
    listing = await cfRequest<R2BucketListing>(token, 'GET', `/accounts/${accountId}/r2/buckets`);
  } catch (error) {
    if (!isAuthorizationError(error)) {
      throw error;
    }
    console.warn(
      '[cf-apply] Token lacks Account.Workers R2 Storage — skipping R2 buckets. Zone config was still applied. ' +
        'Grant that scope (keeping every existing one: editing a token REPLACES all its policies) to manage R2 here.',
    );
    return null;
  }
  const existing = new Set((listing.buckets ?? []).map((bucket) => bucket.name));

  const state = new Map<string, LiveR2Bucket>();
  for (const bucket of desired) {
    if (!existing.has(bucket.name)) {
      state.set(bucket.name, {
        name: bucket.name,
        exists: false,
        customDomains: [],
        r2DevDomainEnabled: false,
        cors: null,
      });
      continue;
    }
    const bucketPath = `/accounts/${accountId}/r2/buckets/${encodeURIComponent(bucket.name)}`;
    const [domains, managedDomain, corsState, lifecycleRules] = await Promise.all([
      cfRequest<R2CustomDomainListing>(token, 'GET', `${bucketPath}/domains/custom`),
      cfRequest<R2ManagedDomain>(token, 'GET', `${bucketPath}/domains/managed`),
      bucket.cors ? fetchR2Cors(token, accountId, bucket.name) : Promise.resolve(null),
      bucket.lifecycleRule ? fetchR2LifecycleRules(token, accountId, bucket.name) : Promise.resolve(null),
    ]);
    state.set(bucket.name, {
      name: bucket.name,
      exists: true,
      customDomains: (domains.domains ?? []).map((entry) => ({
        domain: entry.domain,
        enabled: entry.enabled ?? true,
      })),
      r2DevDomainEnabled: managedDomain.enabled,
      ...(corsState ? { cors: corsState.cors, corsRuleCount: corsState.ruleCount } : { cors: null }),
      lifecycleRules,
    });
  }
  return state;
}

/**
 * Read a bucket's CORS policy, or null if it has none / cannot be read.
 *
 * A bucket that has never been given a policy answers 404 here, which is a
 * normal state and not an error — it is exactly what the new bucket looks like
 * before the first apply. Authorization failures degrade the same way the rest
 * of the R2 path does (see fetchR2State): report null, let the diff say "will
 * set", and let the PUT be the thing that fails loudly if the scope is missing.
 */
async function fetchR2Cors(
  token: string,
  accountId: string,
  bucketName: string,
): Promise<{ cors: R2Cors | null; ruleCount: number }> {
  try {
    const response = await cfRequest<R2CorsListing>(
      token,
      'GET',
      `/accounts/${accountId}/r2/buckets/${encodeURIComponent(bucketName)}/cors`,
    );
    const rule = response.rules?.[0];
    if (!rule) {
      return { cors: null, ruleCount: 0 };
    }
    return {
      cors: {
        allowedOrigins: rule.allowed?.origins ?? [],
        allowedMethods: (rule.allowed?.methods ?? []) as R2Cors['allowedMethods'],
        maxAgeSeconds: rule.maxAgeSeconds ?? 0,
      },
      // Reported so diffR2Bucket can refuse to collapse a multi-rule policy into
      // the single rule this tool writes.
      ruleCount: response.rules?.length ?? 0,
    };
  } catch (error) {
    if (isNotFoundError(error) || isAuthorizationError(error)) {
      return { cors: null, ruleCount: 0 };
    }
    throw error;
  }
}

async function putR2Cors(token: string, accountId: string, bucketName: string, cors: R2Cors): Promise<void> {
  await cfRequest(token, 'PUT', `/accounts/${accountId}/r2/buckets/${encodeURIComponent(bucketName)}/cors`, {
    rules: [
      {
        allowed: {
          origins: [...cors.allowedOrigins],
          methods: [...cors.allowedMethods],
        },
        maxAgeSeconds: cors.maxAgeSeconds,
      },
    ],
  });
  console.log(`[cf-apply] set CORS on R2 bucket ${bucketName}`);
}

export async function fetchR2LifecycleRules(
  token: string,
  accountId: string,
  bucketName: string,
): Promise<R2LifecycleRule[] | null> {
  try {
    const response = await cfRequest<{ rules?: unknown }>(
      token,
      'GET',
      `/accounts/${accountId}/r2/buckets/${encodeURIComponent(bucketName)}/lifecycle`,
    );
    // Cloudflare's lifecycle GET schema makes `rules` optional. An omitted list
    // is an empty policy; explicit null or malformed rules are still unreadable.
    if (response.rules === undefined) {
      return [];
    }
    if (!Array.isArray(response.rules)) {
      console.warn(`[cf-apply] R2 lifecycle GET for ${bucketName} returned a non-array rules value`);
      return null;
    }
    const rules: R2LifecycleRule[] = [];
    for (const [index, rawRule] of response.rules.entries()) {
      const rule = normalizeR2LifecycleRule(rawRule);
      if (!rule) {
        const fields = typeof rawRule === 'object' && rawRule !== null ? rawRule : null;
        const conditions = fields && 'conditions' in fields ? fields.conditions : undefined;
        const prefix =
          typeof conditions === 'object' && conditions !== null && 'prefix' in conditions
            ? conditions.prefix
            : undefined;
        console.warn(
          `[cf-apply] R2 lifecycle GET for ${bucketName} returned malformed rule #${index}` +
            ` (id: ${typeof (fields && 'id' in fields ? fields.id : undefined)},` +
            ` enabled: ${typeof (fields && 'enabled' in fields ? fields.enabled : undefined)},` +
            ` prefix: ${typeof prefix})`,
        );
        return null;
      }
      rules.push(rule);
    }
    return rules;
  } catch (error) {
    if (isNotFoundError(error)) {
      return [];
    }
    if (isAuthorizationError(error)) {
      console.warn(`[cf-apply] R2 lifecycle GET for ${bucketName} was denied by Cloudflare`);
      return null;
    }
    throw error;
  }
}

/** Older bucket-wide rules can omit the prefix; Cloudflare treats that as all keys. */
function normalizeR2LifecycleRule(rule: unknown): R2LifecycleRule | null {
  if (typeof rule !== 'object' || rule === null) {
    return null;
  }
  if (!('id' in rule) || typeof rule.id !== 'string' || !rule.id) {
    return null;
  }
  if (!('enabled' in rule) || typeof rule.enabled !== 'boolean') {
    return null;
  }

  const rawConditions = 'conditions' in rule ? rule.conditions : undefined;
  if (rawConditions !== undefined && (typeof rawConditions !== 'object' || rawConditions === null)) {
    return null;
  }
  const conditions = rawConditions ?? {};
  const prefix = 'prefix' in conditions ? conditions.prefix : '';
  if (typeof prefix !== 'string') {
    return null;
  }

  return { ...rule, id: rule.id, enabled: rule.enabled, conditions: { ...conditions, prefix } };
}

/** Re-read before a whole-policy PUT so unrelated rules added since planning survive. */
export async function applyR2LifecycleRule(
  token: string,
  accountId: string,
  bucketName: string,
  desired: R2LifecycleRule,
): Promise<void> {
  const existing = await fetchR2LifecycleRules(token, accountId, bucketName);
  if (!existing) {
    throw new R2LifecyclePolicyBlockedError(`Cannot read lifecycle rules on ${bucketName}; refusing to replace them`);
  }
  const merged = mergeR2LifecycleRule(existing, desired);
  if (r2LifecycleRuleMatches(existing, desired)) {
    return;
  }
  await cfRequest(token, 'PUT', `/accounts/${accountId}/r2/buckets/${encodeURIComponent(bucketName)}/lifecycle`, {
    rules: merged,
  });
  console.log(`[cf-apply] set lifecycle rule ${desired.id} on R2 bucket ${bucketName}`);
}

/** Returns whether lifecycle work remains blocked after converging the other attributes. */
async function applyR2Bucket(
  token: string,
  accountId: string,
  zoneId: string,
  desired: R2BucketDesired,
  live: LiveR2Bucket | null,
): Promise<boolean> {
  if (!live || !live.exists) {
    await cfRequest(token, 'POST', `/accounts/${accountId}/r2/buckets`, {
      name: desired.name,
      ...(desired.locationHint && { locationHint: desired.locationHint }),
    });
    console.log(`[cf-apply] created R2 bucket ${desired.name}`);
    // The domain needs the bucket to exist first; the next run attaches it.
    return false;
  }

  const bucketPath = `/accounts/${accountId}/r2/buckets/${encodeURIComponent(desired.name)}`;
  let lifecycleBlocked = false;

  if (desired.lifecycleRule) {
    // This path can also be entered for an unrelated domain change; enforce the
    // lifecycle read/ownership guard here as well as in the dry-run diff.
    try {
      if (!live.lifecycleRules) {
        throw new R2LifecyclePolicyBlockedError('Existing policy could not be read');
      }
      mergeR2LifecycleRule(live.lifecycleRules, desired.lifecycleRule);
      await applyR2LifecycleRule(token, accountId, desired.name, desired.lifecycleRule);
    } catch (error) {
      if (!(error instanceof R2LifecyclePolicyBlockedError)) {
        throw error;
      }
      lifecycleBlocked = true;
      console.warn(`[cf-apply] SKIPPED lifecycle on ${desired.name}: ${error.message}`);
    }
  }

  if (!desired.r2DevDomainEnabled && live.r2DevDomainEnabled) {
    await cfRequest(token, 'PUT', `${bucketPath}/domains/managed`, { enabled: false });
    console.log(`[cf-apply] disabled public r2.dev URL for R2 bucket ${desired.name}`);
  }

  if (desired.customDomain) {
    const liveDomain = live.customDomains.find((entry) => entry.domain === desired.customDomain);
    if (!liveDomain) {
      await cfRequest(token, 'POST', `${bucketPath}/domains/custom`, {
        domain: desired.customDomain,
        zoneId,
        enabled: true,
      });
      console.log(`[cf-apply] attached ${desired.customDomain} to R2 bucket ${desired.name}`);
    } else if (!liveDomain.enabled) {
      await cfRequest(token, 'PUT', `${bucketPath}/domains/custom/${encodeURIComponent(desired.customDomain)}`, {
        enabled: true,
      });
      console.log(`[cf-apply] enabled ${desired.customDomain} on R2 bucket ${desired.name}`);
    }
  }

  // Guarded here as well as in the diff, not instead of it. This function is
  // reached for ANY non-blocked change on the bucket — attaching a custom domain,
  // typically — so checking only in the diff would let a domain change carry the
  // CORS write past the block and delete rules this repo does not own.
  if (r2CorsHasUnmanagedRules(desired, live)) {
    console.warn(
      `[cf-apply] SKIPPED CORS on ${desired.name}: bucket has ${live.corsRuleCount} rules and this tool ` +
        'writes a single-rule policy. Reconcile them in the Cloudflare dashboard first.',
    );
    return lifecycleBlocked;
  }

  if (desired.cors && !r2CorsMatches(live.cors, desired.cors)) {
    await putR2Cors(token, accountId, desired.name, desired.cors);
  }
  return lifecycleBlocked;
}

async function fetchDnsRecord(
  token: string,
  zoneId: string,
  name: string,
  desiredType?: FullyManagedDnsRecordDesired['type'],
): Promise<LiveDnsRecord | null> {
  const records = await cfRequest<LiveDnsRecord[]>(
    token,
    'GET',
    `/zones/${zoneId}/dns_records?name=${encodeURIComponent(name)}`,
  );
  return selectManagedDnsRecord(records, name, desiredType);
}

/** A phase's entrypoint ruleset. Returns an empty rule set when the phase has no ruleset yet (404). */
async function fetchPhaseRules(
  token: string,
  zoneId: string,
  phase: string,
  optional = false,
): Promise<RulesetRule[] | null> {
  try {
    const ruleset = await cfRequest<{ id: string; rules?: RulesetRule[] }>(
      token,
      'GET',
      `/zones/${zoneId}/rulesets/phases/${phase}/entrypoint`,
    );
    return ruleset.rules ?? [];
  } catch (error) {
    // A phase with no ruleset 404s on the entrypoint — that's an empty rule set, not a failure.
    if (error instanceof CloudflareApiRequestError && error.status === 404) {
      return [];
    }
    // `null` = "could not read", which is NOT the same as "empty" and must not
    // be diffed as if it were. Only phases the registry marks optional get this;
    // everything else still fails loudly on a lost scope.
    if (optional && isAuthorizationError(error)) {
      return null;
    }
    throw error;
  }
}

/**
 * The zone's plan as Cloudflare names it (`free`, `pro`, `business`,
 * `enterprise`), or null when the token may not read the zone itself.
 * Zone.Zone Read covers it; CLOUDFLARE_ZONE_ID skips the by-name lookup that
 * would otherwise prove the scope, so a 403 here is a warning, not a stop.
 */
async function fetchZonePlanId(token: string, zoneId: string): Promise<string | null> {
  try {
    const zone = await cfRequest<{ plan?: { legacy_id?: unknown } }>(token, 'GET', `/zones/${zoneId}`);
    return typeof zone.plan?.legacy_id === 'string' ? zone.plan.legacy_id : null;
  } catch (error) {
    if (isAuthorizationError(error)) {
      return null;
    }
    throw error;
  }
}

async function fetchSslMode(token: string, zoneId: string): Promise<string> {
  const setting = await cfRequest<{ id: string; value: string }>(token, 'GET', `/zones/${zoneId}/settings/ssl`);
  return setting.value;
}

async function fetchFlattenAllCnames(token: string, zoneId: string): Promise<boolean> {
  const settings = await cfRequest<{ flatten_all_cnames: boolean }>(token, 'GET', `/zones/${zoneId}/dns_settings`);
  if (typeof settings.flatten_all_cnames !== 'boolean') {
    throw new Error(
      `Cloudflare API returned an invalid flatten_all_cnames value for zone ${zoneId}; refusing to apply DNS changes`,
    );
  }
  return settings.flatten_all_cnames;
}

async function fetchLiveState(
  token: string,
  zoneId: string,
  desiredDnsRecords: DnsRecordDesired[],
): Promise<LiveState> {
  const [fetchedDnsRecords, phaseRules, sslMode, flattenAllCnames] = await Promise.all([
    Promise.all(
      desiredDnsRecords.map(
        async (desiredRecord) =>
          [
            desiredRecord,
            await fetchDnsRecord(
              token,
              zoneId,
              desiredRecord.name,
              desiredRecord.management === 'full' ? desiredRecord.type : undefined,
            ),
          ] as const,
      ),
    ),
    // One read per registered phase: adding a phase to the registry cannot leave
    // the diff comparing against an empty array it never fetched.
    Promise.all(
      MANAGED_RULE_PHASES.map(
        async (phase) => [phase.resource, await fetchPhaseRules(token, zoneId, phase.phase, phase.optional)] as const,
      ),
    ),
    fetchSslMode(token, zoneId),
    fetchFlattenAllCnames(token, zoneId),
  ]);
  // Built straight from the registry: no second place that has to learn about a
  // new phase. The cast is sound because ALL_PHASES_REGISTERED in plan.ts fails
  // the build if a resource has no registry entry, so every key is present.
  const unavailableRulePhases = new Set(
    phaseRules.filter(([, liveRules]) => liveRules === null).map(([resource]) => resource),
  );
  for (const resource of unavailableRulePhases) {
    const phase = MANAGED_RULE_PHASES.find((candidate) => candidate.resource === resource);
    console.warn(
      `[cf-apply] Token cannot read the ${phase?.phase ?? resource} phase — skipping ${resource}. ` +
        'Continuing with the other phases. Grant the matching scope (keeping every existing ' +
        'one: editing a token REPLACES all its policies) to manage it here.',
    );
  }
  const rules = Object.fromEntries(
    phaseRules.map(([resource, liveRules]) => [resource, liveRules ?? []]),
  ) as LiveState['rules'];
  const dnsRecords: Record<string, LiveDnsRecord | null> = {};
  for (const [desiredRecord, liveRecord] of fetchedDnsRecords) {
    if (!liveRecord && desiredRecord.management === 'proxied-only') {
      throw new Error(
        `DNS record "${desiredRecord.name}" not found in zone ${zoneId}. This tool manages only its proxied flag; ` +
          `create the record first in the system that owns its target.`,
      );
    }
    dnsRecords[desiredRecord.name] = liveRecord;
  }
  return { dnsRecords, rules, sslMode, flattenAllCnames, unavailableRulePhases };
}

export function fullyManagedDnsBody(desired: FullyManagedDnsRecordDesired): Record<string, unknown> {
  return {
    type: desired.type,
    name: desired.name,
    // Cloudflare stores TXT content inside double quotes and warns on a bare value.
    content: desired.type === 'TXT' ? `"${desired.content}"` : desired.content,
    ttl: desired.ttl,
    proxied: desired.proxied,
    // Left out entirely when we do not own it. `settings: undefined` would
    // serialise away anyway, but an explicit omission is what documents that a
    // proxied record has no per-record flattening for us to set.
    ...(desired.settings ? { settings: desired.settings } : {}),
  };
}

async function applyDnsRecord(
  token: string,
  zoneId: string,
  desired: DnsRecordDesired,
  liveRecord: LiveDnsRecord | null,
): Promise<void> {
  if (!liveRecord) {
    if (desired.management === 'proxied-only') {
      throw new Error(`Cannot create proxy-only DNS record "${desired.name}"; its target is intentionally unmanaged`);
    }
    await cfRequest(token, 'POST', `/zones/${zoneId}/dns_records`, fullyManagedDnsBody(desired));
    return;
  }

  const body = desired.management === 'proxied-only' ? { proxied: desired.proxied } : fullyManagedDnsBody(desired);
  await cfRequest(token, 'PATCH', `/zones/${zoneId}/dns_records/${liveRecord.id}`, body);
}

async function applyPhaseRules(token: string, zoneId: string, phase: string, rules: RulesetRule[]): Promise<void> {
  // PUT to the phase entrypoint creates the ruleset when it doesn't exist yet, or
  // replaces its rules array when it does. It REPLACES — so `rules` must always be
  // the merged array from upsertCacheRule, which carries every foreign rule through
  // verbatim. Sending only our own rules here would delete the zone's other rules,
  // including the WAF rule that blocks the AI crawlers.
  await cfRequest(token, 'PUT', `/zones/${zoneId}/rulesets/phases/${phase}/entrypoint`, { rules });
}

async function applySslMode(token: string, zoneId: string, mode: SslMode): Promise<void> {
  await cfRequest(token, 'PATCH', `/zones/${zoneId}/settings/ssl`, { value: mode });
}

function printPlan(changes: PlannedChange[]): void {
  for (const change of changes) {
    const marker = change.blocked ? '[blocked]' : '[change] ';
    console.log(`  ${marker} (${change.resource}) ${change.summary}`);
    if (change.detail) {
      for (const line of change.detail.split('\n')) {
        console.log(`             ${line}`);
      }
    }
  }
}

function printTokenScopes(): void {
  console.error('[cf-apply] CLOUDFLARE_API_TOKEN is required. Create a token with these scopes on the zone:');
  for (const scope of TOKEN_SCOPES) {
    console.error(`             ${scope}`);
  }
  console.error('           The same token is shared with other jobs. Keep their scopes on it too:');
  for (const scope of SHARED_TOKEN_SCOPES) {
    console.error(`             ${scope}`);
  }
  console.error('           https://dash.cloudflare.com/profile/api-tokens');
}

/**
 * The whole run: read, plan, print, and (with --apply) converge. Exported and
 * argv-injected so a test can drive it end to end against a stubbed `fetch` and
 * assert which requests it actually makes — the apply loop routes every rule
 * phase through one branch, and "the loop quietly skipped a phase" is a bug no
 * amount of pure-function testing can see.
 *
 * `declaredZonePlan` exists for that test too: the only way to see the
 * "declared plan dearer than the zone's" stop end to end while the real
 * constant is the cheapest plan.
 */
export async function runCloudflareApply(
  argv: string[] = process.argv.slice(2),
  declaredZonePlan: ZonePlan = CLOUDFLARE_ZONE_PLAN,
): Promise<number> {
  const options = parseArgs(argv);

  if (options.help) {
    console.log(
      [
        'Usage: vp run cf:apply -- [--apply] [--allow-zone-ssl]',
        '',
        '  (default)         Dry-run: print the diff, exit non-zero if drift exists. Never mutates.',
        '  --apply           Converge the zone to the desired state (only the needed mutations).',
        '  --allow-zone-ssl  Also set the zone-wide SSL/TLS mode when it is weaker than strict.',
        '',
        'Env: CLOUDFLARE_API_TOKEN (required), CLOUDFLARE_ZONE_ID (optional).',
      ].join('\n'),
    );
    return 0;
  }

  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!token) {
    printTokenScopes();
    return 1;
  }

  const desired = desiredCloudflareState;

  console.log(`[cf-apply] Zone: ${desired.zoneName}`);
  console.log(`[cf-apply] Mode: ${options.apply ? 'APPLY' : 'dry-run (pass --apply to converge)'}`);
  console.log('');

  const zoneId = await resolveZoneId(token, desired.zoneName);
  // Before any other read or write: a zone on a cheaper plan than the config
  // declares would refuse a phase write halfway through the apply.
  const zonePlan = checkZonePlan(declaredZonePlan, await fetchZonePlanId(token, zoneId), withheldCloudflareRules);
  if (zonePlan.level === 'error') {
    throw new Error(zonePlan.lines.join('\n'));
  }
  for (const line of zonePlan.lines) {
    if (zonePlan.level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  }

  const live = await fetchLiveState(token, zoneId, desired.dnsRecords);
  // Rules added in the dashboard count against the same quota as ours. A phase
  // write over the quota is refused, and phases are written one at a time, so
  // check every capped phase before the first write rather than fail halfway.
  const quotaProblems = ruleQuotaProblems(desired, live, zonePlan.effectivePlan);
  if (quotaProblems.length > 0) {
    throw new Error(quotaProblems.join('\n'));
  }
  const pendingOptionalPhases = new Set(
    [...(live.unavailableRulePhases ?? [])].map((resource) => resolveRulePhase(resource).phase),
  );
  const changes = buildPlan(desired, live, { allowZoneSsl: options.allowZoneSsl });

  // R2 is ACCOUNT-scoped, unlike everything else here. It is skipped rather
  // than fatal when the account id is absent, so the existing zone-only CI job
  // (which passes no account id and holds no R2 scope) keeps working untouched.
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  let r2State: Map<string, LiveR2Bucket> | null = null;
  if (accountId) {
    r2State = await fetchR2State(token, accountId, desiredR2Buckets);
    if (r2State) {
      for (const bucket of desiredR2Buckets) {
        changes.push(...diffR2Bucket(bucket, r2State.get(bucket.name) ?? null));
      }
    }
  } else {
    console.log('[cf-apply] CLOUDFLARE_ACCOUNT_ID not set — skipping R2 buckets (needs Workers R2 Storage:Write).');
  }

  if (changes.length === 0) {
    if (pendingOptionalPhases.size > 0) {
      console.warn(
        `[cf-apply] Available resources are in sync; optional phases remain unreadable and unapplied: ` +
          [...pendingOptionalPhases].join(', '),
      );
      return options.apply ? 0 : 1;
    }
    console.log('[cf-apply] In sync — nothing to do.');
    return 0;
  }

  console.log(`[cf-apply] Planned changes (${changes.length}):`);
  printPlan(changes);
  console.log('');

  if (!options.apply) {
    console.log('[cf-apply] Dry-run: no changes applied. Re-run with --apply to converge.');
    // Non-zero exit signals drift so CI can gate on it.
    return 1;
  }

  let blockedRemaining = 0;

  // Mutations are applied sequentially with no rollback: a mid-apply failure
  // leaves the zone partially converged. Safe because the plan is ordered
  // (SSL -> cache rule -> proxied flip last) and re-running converges the rest.
  const appliedPhases = new Set<string>();
  const refusedPhases = new Set<string>();
  // Each bucket is fully converged on its first planned attribute.
  const appliedR2Buckets = new Set<string>();
  for (const change of changes) {
    if (change.blocked) {
      console.warn(`[cf-apply] SKIPPED (blocked): ${change.summary}`);
      if (change.detail) {
        console.warn(`             ${change.detail.split('\n')[0]}`);
      }
      blockedRemaining += 1;
      continue;
    }

    if (change.resource === 'r2-bucket') {
      const bucket = desiredR2Buckets.find((candidate) => candidate.name === change.r2BucketName);
      if (!bucket || !accountId || !r2State) {
        throw new Error(`Unresolvable R2 change: ${change.summary}`);
      }
      if (appliedR2Buckets.has(bucket.name)) {
        console.log(`[cf-apply] skipped: ${change.summary} (${bucket.name} already converged)`);
        continue;
      }
      const lifecycleBlocked = await applyR2Bucket(token, accountId, zoneId, bucket, r2State.get(bucket.name) ?? null);
      // A fresh lifecycle read may discover a block that did not exist in the
      // plan. Keep the nonzero result without counting an existing block twice.
      if (lifecycleBlocked && !changes.some((planned) => planned.blocked && planned.r2BucketName === bucket.name)) {
        blockedRemaining += 1;
      }
      appliedR2Buckets.add(bucket.name);
      console.log(`[cf-apply] applied: ${change.summary}`);
      continue;
    }

    if (change.resource === 'dns') {
      const desiredRecord = desired.dnsRecords.find((record) => record.name === change.dnsName);
      if (!desiredRecord) {
        throw new Error(`No desired DNS record found for planned change "${change.dnsName}"`);
      }
      await applyDnsRecord(token, zoneId, desiredRecord, live.dnsRecords[desiredRecord.name] ?? null);
      console.log(`[cf-apply] applied: ${change.summary}`);
    } else if (change.resource === 'ssl') {
      await applySslMode(token, zoneId, desired.ssl.mode);
      console.log(`[cf-apply] applied: ${change.summary}`);
    } else {
      // One PUT per phase, not per planned change. The plan reports each drifted
      // rule separately so a dry-run names them, but the rulesets API only offers
      // a whole-phase write and the merged array already contains every rule.
      //
      // Resolved through the registry rather than a ternary: an unregistered
      // resource throws here instead of falling out of the chain and reporting
      // "applied" for a write that never happened.
      const phase = resolveRulePhase(change.resource);
      if (!appliedPhases.has(phase.phase) && !refusedPhases.has(phase.phase)) {
        const { rules } = upsertCacheRule(phase.selectLive(live), [...phase.selectDesired(desired)]);
        try {
          await applyPhaseRules(token, zoneId, phase.phase, rules);
          appliedPhases.add(phase.phase);
        } catch (error) {
          // The write half of the `optional` concession. A token can read a
          // phase it may not write, and a phase that has never existed on the
          // zone can be refused for plan or validation reasons no dry run
          // shows. Rules are applied before DNS and R2, so letting this throw
          // would leave those unconverged and fail the production deploy over
          // a rule nothing depends on yet. Phases that are not optional still
          // throw.
          const refused = error instanceof CloudflareApiRequestError && error.status >= 400 && error.status < 500;
          if (
            !phase.optional ||
            !refused ||
            (phase.resource === 'configuration-rule' && !isAuthorizationError(error))
          ) {
            throw error;
          }
          refusedPhases.add(phase.phase);
          pendingOptionalPhases.add(phase.phase);
          console.warn(
            `[cf-apply] Cloudflare refused the write to the ${phase.phase} phase (HTTP ${error.status}: ` +
              `${error.message}). Skipping ${phase.resource}; continuing with the remaining resources. Grant the ` +
              'matching scope (keeping every existing one: editing a token REPLACES all its policies) and re-run.',
          );
        }
      }
      if (refusedPhases.has(phase.phase)) {
        console.log(`[cf-apply] skipped (write refused): ${change.summary}`);
        continue;
      }
      console.log(`[cf-apply] applied: ${change.summary}`);
    }
  }

  console.log('');
  if (blockedRemaining > 0) {
    console.log(
      `[cf-apply] Done, but ${blockedRemaining} change(s) were blocked and left unapplied ` +
        `(re-run with --allow-zone-ssl to include the zone-wide SSL change).`,
    );
    return 1;
  }

  if (pendingOptionalPhases.size > 0) {
    console.warn(
      `[cf-apply] Done — available resources converged; optional phases left unapplied: ` +
        [...pendingOptionalPhases].join(', '),
    );
    return 0;
  }
  console.log('[cf-apply] Done — zone converged to desired state.');
  return 0;
}

// Exported for docs/tests: the module can be imported without running the CLI.
export { CF_API_BASE, cfRequest, SHARED_TOKEN_SCOPES, TOKEN_SCOPES, ZONE_NAME };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCloudflareApply()
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(`[cf-apply] ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    });
}
