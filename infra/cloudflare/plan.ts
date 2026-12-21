/// <reference types="node" />

// Pure planning logic for the Cloudflare apply tool: diff desired-vs-live and merge
// our cache rule into an existing rules array without disturbing foreign rules. No
// I/O, no globals — everything here is deterministic and unit-tested in
// scripts/cloudflare-apply.test.ts. The I/O (fetching live state, applying changes)
// lives in scripts/cloudflare-apply.ts.

import {
  CACHE_RULE_DESCRIPTION,
  CACHE_RULE_PHASE,
  COMPRESSION_RULE_PHASE,
  CONFIGURATION_RULE_PHASE,
  DYNAMIC_REDIRECT_RULE_PHASE,
  LEGACY_PARTNER_IMAGES_CACHE_RULE_DESCRIPTION,
  OG_PARTNER_IMAGES_AND_GYM_MAP_CACHE_EXPRESSION,
  RATE_LIMIT_RULE_PHASE,
  REQUEST_HEADER_RULE_PHASE,
  RESPONSE_HEADER_RULE_PHASE,
  SSL_MODE_STRENGTH,
  WAF_RULE_PHASE,
  ZONE_NAME,
  ZONE_PLANS,
  ZONE_PLAN_RULE_QUOTAS,
  zonePlanAllows,
} from './config';
import type {
  CloudflareDesiredState,
  WithheldCloudflareRule,
  ZonePlan,
  CacheRuleDesired,
  CompressionRuleDesired,
  ConfigurationRuleDesired,
  DnsRecordDesired,
  R2BucketDesired,
  R2Cors,
  R2LifecycleRule,
  RateLimitRuleDesired,
  RedirectRuleDesired,
  RequestHeaderRuleDesired,
  ResponseHeaderRuleDesired,
  SslDesired,
  SslMode,
  WafRuleDesired,
} from './config';

/** Anything this tool owns inside a ruleset phase. Identity is the description marker. */
export type ManagedRuleDesired =
  | CacheRuleDesired
  | WafRuleDesired
  | RateLimitRuleDesired
  | RedirectRuleDesired
  | RequestHeaderRuleDesired
  | ResponseHeaderRuleDesired
  | CompressionRuleDesired
  | ConfigurationRuleDesired;

/** A DNS record as Cloudflare returns it. Which fields are owned depends on the desired record's management mode. */
export interface LiveDnsRecord {
  id: string;
  name: string;
  type: string;
  content: string;
  ttl: number;
  proxied: boolean;
  settings?: {
    flatten_cname?: boolean;
  };
}

/**
 * A rule inside a ruleset phase, as Cloudflare returns it. Cloudflare adds read-only
 * fields (version, last_updated, ref) we neither set nor rely on; foreign rules are
 * preserved verbatim at runtime by object spread even when a field isn't named here.
 */
export interface RulesetRule {
  id?: string;
  description?: string;
  expression?: string;
  action?: string;
  // Widened to `unknown`: foreign rules carry arbitrary action parameters we never
  // read, and it keeps our strongly-typed desired rule assignable here. Compared
  // structurally via jsonEqual, never accessed by shape.
  action_parameters?: unknown;
  // Rate-limit rules carry their counter config here rather than in
  // action_parameters. Same treatment: compared structurally, never by shape.
  ratelimit?: unknown;
  enabled?: boolean;
  version?: string;
  last_updated?: string;
  ref?: string;
}

/** Live zone state the plan diffs against, gathered by the apply script's read phase. */
export interface LiveState {
  /** One entry per desired hostname. Fully managed records may be null when they need creation. */
  dnsRecords: Record<string, LiveDnsRecord | null>;
  /**
   * Live rules per managed phase, keyed by resource.
   *
   * A keyed record rather than one named field per phase, so adding a phase is
   * a one-place change: the read fills this by iterating MANAGED_RULE_PHASES
   * rather than naming fields, and ALL_PHASES_REGISTERED below fails the build
   * if a resource is declared without a registry entry to fetch it.
   *
   * A phase with no entrypoint ruleset yet reads as an empty array — common on
   * the rate-limit phase for a zone that has never had one.
   */
  rules: Record<ManagedRuleResource, RulesetRule[]>;
  /**
   * Phases this token could not read, and which must therefore be planned as
   * "unknown" rather than "empty".
   *
   * Only ever populated for phases the registry marks `optional`. Without this,
   * a 403 would read as an empty phase, the diff would say "will create", and
   * the apply would then PUT into the same phase and 403 again — turning a
   * missing scope into a failed production deploy instead of a warning.
   */
  unavailableRulePhases?: ReadonlySet<ManagedRuleResource>;
  sslMode: string;
  /** Zone-wide flattening overrides per-record settings and breaks Tigris CNAME verification. */
  flattenAllCnames: boolean;
}

/** One planned-change kind per managed ruleset phase. */
export type ManagedRuleResource =
  | 'cache-rule'
  | 'waf-rule'
  | 'rate-limit-rule'
  | 'redirect-rule'
  | 'request-header-rule'
  | 'response-header-rule'
  | 'compression-rule'
  | 'configuration-rule';

/**
 * Every ruleset phase this tool owns, in one place.
 *
 * This exists because the read, the diff and the apply each used to name the
 * phases independently — two `fetchPhaseRules` calls, two `diffManagedRules`
 * calls, and an `if/else if` chain with no `else`. Adding a third phase to two
 * of those three and forgetting the third produced a dry-run that reported
 * drift and an apply that silently wrote nothing. Driving all three from this
 * array means a new phase is one entry, and `resolveRulePhase` throws rather
 * than falling through if anything ever gets out of step.
 */
export interface ManagedRulePhase {
  readonly resource: ManagedRuleResource;
  /** Cloudflare rulesets phase name, used for both the GET and the PUT. */
  readonly phase: string;
  /** How the phase is named in dry-run output. */
  readonly label: string;
  readonly selectLive: (live: LiveState) => RulesetRule[];
  readonly selectDesired: (desired: DesiredRuleSets) => readonly ManagedRuleDesired[];
  /**
   * Whether a token that cannot read this phase should be tolerated.
   *
   * False for every phase that predates the scope it needs, so a token losing a
   * long-held scope still fails loudly. True only while a NEW scope is being
   * rolled out: `cf:apply --apply` runs on every production deploy, so a phase
   * added before its scope exists would take www off the deploy train. This is
   * the same "skip it and say so" concession the R2 read makes, and for the same
   * reason — the two can then be granted in either order.
   */
  readonly optional?: boolean;
}

/** The subset of the desired state that the phase registry selects from. */
export interface DesiredRuleSets {
  cacheRules: CacheRuleDesired[];
  wafRules: WafRuleDesired[];
  rateLimitRules: RateLimitRuleDesired[];
  redirectRules: RedirectRuleDesired[];
  requestHeaderRules: RequestHeaderRuleDesired[];
  responseHeaderRules: ResponseHeaderRuleDesired[];
  compressionRules: CompressionRuleDesired[];
  configurationRules: ConfigurationRuleDesired[];
}

export const MANAGED_RULE_PHASES = [
  {
    resource: 'cache-rule',
    phase: CACHE_RULE_PHASE,
    label: 'Cache rule',
    selectLive: (live) => live.rules['cache-rule'],
    selectDesired: (desired) => desired.cacheRules,
    // Long-standing scope: a token that loses it must fail, not degrade.
    optional: false,
  },
  {
    resource: 'waf-rule',
    phase: WAF_RULE_PHASE,
    label: 'WAF rule',
    selectLive: (live) => live.rules['waf-rule'],
    selectDesired: (desired) => desired.wafRules,
    // Long-standing scope: a token that loses it must fail, not degrade.
    optional: false,
  },
  {
    resource: 'rate-limit-rule',
    phase: RATE_LIMIT_RULE_PHASE,
    label: 'Rate-limit rule',
    selectLive: (live) => live.rules['rate-limit-rule'],
    selectDesired: (desired) => desired.rateLimitRules,
    // Long-standing scope: a token that loses it must fail, not degrade.
    optional: false,
  },
  {
    resource: 'redirect-rule',
    phase: DYNAMIC_REDIRECT_RULE_PHASE,
    label: 'Redirect rule',
    selectLive: (live) => live.rules['redirect-rule'],
    selectDesired: (desired) => desired.redirectRules,
    // Long-standing scope: a token that loses it must fail, not degrade.
    optional: false,
  },
  {
    resource: 'request-header-rule',
    phase: REQUEST_HEADER_RULE_PHASE,
    label: 'Request header rule',
    selectLive: (live) => live.rules['request-header-rule'],
    selectDesired: (desired) => desired.requestHeaderRules,
    // Observe country attribution depends on this rule. Missing scope must fail
    // loudly rather than silently deploying an origin that records no country.
    optional: false,
  },
  {
    resource: 'response-header-rule',
    phase: RESPONSE_HEADER_RULE_PHASE,
    label: 'Response header rule',
    selectLive: (live) => live.rules['response-header-rule'],
    selectDesired: (desired) => desired.responseHeaderRules,
    // Confirmed alongside the request-header transform: both phases use the
    // production token's Zone.Transform Rules Edit scope.
    optional: false,
  },
  {
    resource: 'compression-rule',
    phase: COMPRESSION_RULE_PHASE,
    label: 'Compression rule',
    selectLive: (live) => live.rules['compression-rule'],
    selectDesired: (desired) => desired.compressionRules,
    // The production token's Zone.Response Compression Edit scope was
    // confirmed by the apply that wrote this rule on 2026-10-05. Without the
    // rule every OTA bundle goes out uncompressed, so losing the scope must
    // fail loudly.
    optional: false,
  },
  {
    resource: 'configuration-rule',
    phase: CONFIGURATION_RULE_PHASE,
    label: 'Configuration rule',
    selectLive: (live) => live.rules['configuration-rule'],
    selectDesired: (desired) => desired.configurationRules,
    // Production returned 403 on 2026-11-26: Config Rules Edit is separate
    // from the existing Transform Rules / Zone WAF scopes. Bootstrap it
    // without blocking unrelated deploys, then require it after a live apply.
    optional: true,
  },
] as const satisfies readonly ManagedRulePhase[];

/**
 * Build-time proof that every declared resource has a registry entry.
 *
 * Without this the `as` cast in `fetchLiveState` would be a lie: a resource
 * added to ManagedRuleResource but not to MANAGED_RULE_PHASES would never be
 * fetched, and its key would simply be missing from the record at runtime
 * while the cast asserted otherwise. Adding the resource alone stops compiling
 * here, which is the whole point of the registry.
 */
type UnregisteredResource = Exclude<ManagedRuleResource, (typeof MANAGED_RULE_PHASES)[number]['resource']>;
const ALL_PHASES_REGISTERED: UnregisteredResource extends never ? true : never = true;
void ALL_PHASES_REGISTERED;

/**
 * The registry entry for a planned change, or a loud failure.
 *
 * The apply loop routes through this instead of a ternary so that an
 * unregistered resource stops the run rather than skipping the write — the
 * difference between "the deploy failed" and "the deploy said applied and the
 * zone never changed".
 */
export function resolveRulePhase(resource: ManagedRuleResource): ManagedRulePhase {
  const entry = MANAGED_RULE_PHASES.find((candidate) => candidate.resource === resource);
  if (!entry) {
    throw new Error(
      `No managed ruleset phase registered for resource "${resource}". ` +
        `Add it to MANAGED_RULE_PHASES in infra/cloudflare/plan.ts.`,
    );
  }
  return entry;
}

export interface ZonePlanCheck {
  /** `error` stops the run before any write. */
  level: 'info' | 'warn' | 'error';
  lines: string[];
  /** The plan whose quotas the live rule counts are held to: the live plan when readable, else the declared one. */
  effectivePlan: ZonePlan;
}

function describeWithheldRule(rule: WithheldCloudflareRule): string {
  const kind = rule.phase === RATE_LIMIT_RULE_PHASE ? 'Rate-limit rule' : 'WAF rule';
  return `${kind} "${rule.description}" needs the ${rule.minimumPlan} plan`;
}

/**
 * Compare the plan the config declares with the one Cloudflare reports.
 *
 * - Live plan cheaper than declared: an error. Rules gated on the declared plan
 *   would be refused, and a refused phase write fails the deploy halfway.
 * - Live plan dearer: a warning naming the withheld rules it would allow, so
 *   an upgrade that nobody followed with a config change shows up in the log.
 * - Unreadable or unknown: a warning; the declared plan is used.
 *
 * Withheld rules are listed in every case, so the deploy log always says
 * which declared rules are not live.
 */
export function checkZonePlan(
  declaredPlan: ZonePlan,
  livePlanId: string | null,
  withheld: readonly WithheldCloudflareRule[],
): ZonePlanCheck {
  const withheldLines = withheld.map((rule) => `  withheld: ${describeWithheldRule(rule)}`);
  const livePlan = ZONE_PLANS.find((plan) => plan === livePlanId);
  if (!livePlan) {
    return {
      level: 'warn',
      lines: [
        `[cf-apply] Could not read the zone's plan (got ${livePlanId ?? 'nothing'}); ` +
          `using CLOUDFLARE_ZONE_PLAN = '${declaredPlan}'.`,
        ...withheldLines,
      ],
      effectivePlan: declaredPlan,
    };
  }
  if (!zonePlanAllows(livePlan, declaredPlan)) {
    return {
      level: 'error',
      // No `[cf-apply]` prefix: the run throws this, and the CLI adds one.
      lines: [
        `The zone is on the ${livePlan} plan, but CLOUDFLARE_ZONE_PLAN in infra/cloudflare/config.ts ` +
          `says '${declaredPlan}'. Cloudflare would refuse the rules that plan allows. Set it to '${livePlan}'.`,
      ],
      effectivePlan: livePlan,
    };
  }
  const allowedNow = withheld.filter((rule) => zonePlanAllows(livePlan, rule.minimumPlan));
  if (allowedNow.length > 0) {
    return {
      level: 'warn',
      lines: [
        `[cf-apply] The zone is on the ${livePlan} plan, which has room for ${allowedNow.length} withheld ` +
          `rule(s). Set CLOUDFLARE_ZONE_PLAN in infra/cloudflare/config.ts to '${livePlan}' to apply them.`,
        ...withheldLines,
      ],
      effectivePlan: livePlan,
    };
  }
  return { level: 'info', lines: [`[cf-apply] Plan: ${livePlan}`, ...withheldLines], effectivePlan: livePlan };
}

/**
 * The phases where a plan caps the rule count, checked against the LIVE
 * phase: the rules the apply would PUT are every rule already there that this
 * tool does not own (dashboard rules, or a withheld rule someone created by
 * hand) plus every desired one. The config-time check in
 * `resolveCloudflareStateForPlan` sees only the declared rules.
 *
 * Returns one line per phase that would not fit, empty when all fit. A phase
 * this token could not read is skipped, as everywhere else.
 */
export function ruleQuotaProblems(desired: CloudflareDesiredState, live: LiveState, plan: ZonePlan): string[] {
  const quota = ZONE_PLAN_RULE_QUOTAS[plan];
  const cappedPhases = [
    { resource: 'cache-rule', rules: desired.cacheRules, limit: quota.cacheRules, label: 'cache rules' },
    { resource: 'waf-rule', rules: desired.wafRules, limit: quota.customRules, label: 'WAF custom rules' },
    {
      resource: 'rate-limit-rule',
      rules: desired.rateLimitRules,
      limit: quota.rateLimitRules,
      label: 'rate-limit rules',
    },
  ] as const;
  const problems: string[] = [];
  for (const { resource, rules, limit, label } of cappedPhases) {
    if (live.unavailableRulePhases?.has(resource)) {
      continue;
    }
    const merged = upsertCacheRule(live.rules[resource], [...rules]).rules;
    if (merged.length <= limit) {
      continue;
    }
    const { phase } = resolveRulePhase(resource);
    problems.push(
      `${phase} would hold ${merged.length} ${label} (${merged.length - rules.length} not managed here, ` +
        `${rules.length} declared), but the ${plan} plan allows ${limit}. Nothing was written. Remove a rule ` +
        (resource === 'cache-rule'
          ? 'in the dashboard or fold compatible cache rules together.'
          : 'in the dashboard, fold one into another, or gate one in MINIMUM_PLAN_BY_RULE.'),
    );
  }
  return problems;
}

export interface PlanOptions {
  /** Permit the (opt-in) zone-wide SSL mutation. When false, a weaker SSL mode is reported but not applied. */
  allowZoneSsl: boolean;
}

export interface PlannedChange {
  resource: 'dns' | ManagedRuleResource | 'ssl' | 'r2-bucket';
  /** One-line human-readable summary of what would change. */
  summary: string;
  /** Optional extra context printed under the summary. */
  detail?: string;
  /** Present for DNS changes so the apply layer can select the right desired/live record. */
  dnsName?: string;
  /** Present for R2 changes so the apply layer knows which bucket to act on. */
  r2BucketName?: string;
  /**
   * true = a change that is NOT auto-applied: the zone-wide SSL mutation
   * requires an explicit opt-in flag (it affects every host on the zone), and
   * the proxied flip is held back while a required SSL change is blocked.
   */
  blocked?: boolean;
}

/** Deep structural equality for plain JSON values (objects, arrays, primitives). Key order independent. */
export function jsonEqual(left: unknown, right: unknown): boolean {
  if (left === right) {
    return true;
  }
  if (typeof left !== typeof right) {
    return false;
  }
  if (left === null || right === null) {
    return left === right;
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((item, index) => jsonEqual(item, right[index]));
  }

  if (typeof left === 'object' && typeof right === 'object') {
    const leftRecord = left as Record<string, unknown>;
    const rightRecord = right as Record<string, unknown>;
    const leftKeys = Object.keys(leftRecord);
    const rightKeys = Object.keys(rightRecord);
    if (leftKeys.length !== rightKeys.length) {
      return false;
    }
    return leftKeys.every(
      (key) => Object.prototype.hasOwnProperty.call(rightRecord, key) && jsonEqual(leftRecord[key], rightRecord[key]),
    );
  }

  return false;
}

/** True when a live rule already matches the fields we manage (identity is by description, checked by the caller). */
export function cacheRuleMatches(liveRule: RulesetRule, desiredRule: ManagedRuleDesired): boolean {
  return (
    liveRule.expression === desiredRule.expression &&
    liveRule.action === desiredRule.action &&
    (liveRule.enabled ?? true) === desiredRule.enabled &&
    // Both payload fields are per-variant: cache and WAF rules carry
    // action_parameters, rate-limit rules carry ratelimit instead. Compare each
    // only where it exists, and treat absent as undefined so a rule that should
    // have neither cannot match one that has one.
    jsonEqual(
      liveRule.action_parameters,
      'action_parameters' in desiredRule ? desiredRule.action_parameters : undefined,
    ) &&
    // Without this a rate-limit rule is write-once: its threshold, window and
    // characteristics all live under `ratelimit`, so re-tuning the number
    // would diff clean and never reach the zone.
    jsonEqual(liveRule.ratelimit, 'ratelimit' in desiredRule ? desiredRule.ratelimit : undefined)
  );
}

/** Element-wise comparison used to decide whether an upsert actually changed anything. */
function sameRule(liveRule: RulesetRule | undefined, nextRule: RulesetRule): boolean {
  if (liveRule === nextRule) {
    return true;
  }
  if (!liveRule) {
    return false;
  }
  return (
    liveRule.description === nextRule.description &&
    liveRule.expression === nextRule.expression &&
    liveRule.action === nextRule.action &&
    (liveRule.enabled ?? true) === (nextRule.enabled ?? true) &&
    jsonEqual(liveRule.action_parameters, nextRule.action_parameters) &&
    jsonEqual(liveRule.ratelimit, nextRule.ratelimit)
  );
}

export interface CacheRuleUpsertResult {
  /** The rules array to PUT back. Foreign rules keep their order and every field verbatim. */
  rules: RulesetRule[];
  /** Whether the phase needs a write. */
  changed: boolean;
  /** Owned rules replaced in the same phase write. */
  retired: RulesetRule[];
}

/**
 * Merge our desired rules into an existing phase's rules array. Ours are identified
 * only by their description markers, so:
 *   - none present → append the whole group, in declared order, at the end.
 *   - some present → rewrite them as one contiguous group at the position of the
 *     first one we own, keeping each rule's Cloudflare-assigned id.
 *   - already in the desired state → return the array unchanged (no-op).
 *
 * Every rule we do NOT own is preserved verbatim, by reference, in its original
 * relative order.
 *
 * The contiguous-group rewrite is what makes WAF ordering safe. Upserting rule by
 * rule would append a newly-added allow rule AFTER an already-present block rule,
 * which reverses their precedence and blocks the search engines the allow rule
 * exists to protect. Declared order in the group always wins.
 *
 * What this deliberately does not do is reorder our group relative to foreign
 * rules — a pre-existing foreign block rule that runs before ours keeps running
 * first. Cloudflare's own AI-crawler block is exactly such a rule and must stay
 * ahead of us.
 */
export function upsertCacheRule(
  existingRules: RulesetRule[],
  desiredRules: ManagedRuleDesired | ManagedRuleDesired[],
): CacheRuleUpsertResult {
  const desired = Array.isArray(desiredRules) ? desiredRules : [desiredRules];
  const managedDescriptions = new Set(desired.map((rule) => rule.description));
  const isManaged = (rule: RulesetRule) => rule.description !== undefined && managedDescriptions.has(rule.description);
  const foldsPartnerImages =
    !managedDescriptions.has(LEGACY_PARTNER_IMAGES_CACHE_RULE_DESCRIPTION) &&
    desired.some(
      (rule) =>
        rule.action === 'set_cache_settings' &&
        rule.description === CACHE_RULE_DESCRIPTION &&
        rule.expression === OG_PARTNER_IMAGES_AND_GYM_MAP_CACHE_EXPRESSION,
    );
  const retired = foldsPartnerImages
    ? existingRules.filter((rule) => rule.description === LEGACY_PARTNER_IMAGES_CACHE_RULE_DESCRIPTION)
    : [];
  const retainedRules = retired.length > 0 ? existingRules.filter((rule) => !retired.includes(rule)) : existingRules;

  const idByDescription = new Map<string, string>();
  for (const rule of retainedRules) {
    if (isManaged(rule) && rule.id) {
      idByDescription.set(rule.description as string, rule.id);
    }
  }

  const managedBlock: RulesetRule[] = desired.map((rule) => {
    const existingId = idByDescription.get(rule.description);
    return existingId ? { id: existingId, ...rule } : { ...rule };
  });

  const foreignRules = retainedRules.filter((rule) => !isManaged(rule));
  const firstManagedIndex = retainedRules.findIndex(isManaged);
  const insertAt =
    firstManagedIndex === -1
      ? foreignRules.length
      : retainedRules.slice(0, firstManagedIndex).filter((rule) => !isManaged(rule)).length;

  const rules = [...foreignRules.slice(0, insertAt), ...managedBlock, ...foreignRules.slice(insertAt)];
  const changed =
    rules.length !== existingRules.length || rules.some((rule, index) => !sameRule(existingRules[index], rule));

  return { rules: changed ? rules : existingRules, changed, retired };
}

/** Render Cloudflare's special automatic-TTL value without mislabelling future explicit TTLs. */
function describeDnsTtl(ttl: number): string {
  return ttl === 1 ? 'automatic' : String(ttl);
}

/** Plan creation or owned-field convergence for one DNS record. */
export function diffDnsRecord(desired: DnsRecordDesired, liveRecord: LiveDnsRecord | null): PlannedChange | null {
  if (!liveRecord) {
    if (desired.management === 'proxied-only') {
      throw new Error(
        `DNS record "${desired.name}" is missing. It is proxy-only managed and must be created outside this tool.`,
      );
    }
    const createdFields = [
      `${desired.type} ${desired.name} → ${desired.content}`,
      `ttl ${describeDnsTtl(desired.ttl)}`,
      `proxied ${desired.proxied}`,
    ];
    // Only reported when we actually own the field — a proxied record has no
    // per-record flattening to disable.
    if (desired.settings) {
      createdFields.push('CNAME flattening disabled');
    }
    return {
      resource: 'dns',
      dnsName: desired.name,
      summary: `DNS ${desired.name}: missing — will create`,
      detail: createdFields.join(', '),
    };
  }

  if (desired.management === 'proxied-only') {
    if (liveRecord.proxied === desired.proxied) {
      return null;
    }
    return {
      resource: 'dns',
      dnsName: desired.name,
      summary: `DNS ${desired.name}: set proxied ${liveRecord.proxied} → ${desired.proxied}`,
      detail: `record ${liveRecord.type} ${liveRecord.name} → ${liveRecord.content} (target unchanged; only the proxied flag is managed)`,
    };
  }

  const driftedFields: string[] = [];
  if (liveRecord.type !== desired.type) {
    driftedFields.push(`type ${liveRecord.type} → ${desired.type}`);
  }
  // Cloudflare returns TXT content wrapped in double quotes; the config holds the bare value.
  const liveContent = desired.type === 'TXT' ? liveRecord.content.replace(/^"(.*)"$/, '$1') : liveRecord.content;
  if (liveContent !== desired.content) {
    driftedFields.push(`content ${liveContent} → ${desired.content}`);
  }
  if (liveRecord.ttl !== desired.ttl) {
    driftedFields.push(`ttl ${describeDnsTtl(liveRecord.ttl)} → ${describeDnsTtl(desired.ttl)}`);
  }
  if (liveRecord.proxied !== desired.proxied) {
    driftedFields.push(`proxied ${liveRecord.proxied} → ${desired.proxied}`);
  }
  if (desired.settings && (liveRecord.settings?.flatten_cname ?? false) !== desired.settings.flatten_cname) {
    driftedFields.push(
      `flatten_cname ${liveRecord.settings?.flatten_cname ?? false} → ${desired.settings.flatten_cname}`,
    );
  }
  if (driftedFields.length === 0) {
    return null;
  }

  return {
    resource: 'dns',
    dnsName: desired.name,
    summary: `DNS ${desired.name}: managed fields differ — will update`,
    detail: driftedFields.join(', '),
  };
}

/**
 * Plan the changes for one ruleset phase — one PlannedChange per rule that is
 * missing or has drifted. Returns an empty array when the phase already matches.
 *
 * Reported per rule rather than per phase so a dry-run says which rule drifted;
 * the apply itself still PUTs the phase once, because that is the only write the
 * rulesets API offers.
 */
export function diffManagedRules(
  existingRules: RulesetRule[],
  desiredRules: readonly ManagedRuleDesired[],
  resource: ManagedRuleResource,
): PlannedChange[] {
  const { changed, retired } = upsertCacheRule(existingRules, [...desiredRules]);
  if (!changed) {
    return [];
  }

  const managedDescriptions = new Set(desiredRules.map((rule) => rule.description));
  const foreignCount = existingRules.filter(
    (rule) => !retired.includes(rule) && (rule.description === undefined || !managedDescriptions.has(rule.description)),
  ).length;
  const { label } = resolveRulePhase(resource);

  const changes: PlannedChange[] = [];
  for (const desiredRule of desiredRules) {
    const liveRule = existingRules.find((rule) => rule.description === desiredRule.description);
    if (liveRule && cacheRuleMatches(liveRule, desiredRule)) {
      continue;
    }
    changes.push({
      resource,
      summary: liveRule
        ? `${label} "${desiredRule.description}" differs from desired — will update`
        : `${label} "${desiredRule.description}" missing — will create`,
      detail: `${desiredRule.action}: ${desiredRule.expression}`,
    });
  }
  for (const retiredRule of retired) {
    changes.push({
      resource,
      summary: `${label} "${retiredRule.description}" replaced by "${CACHE_RULE_DESCRIPTION}" — will remove standalone rule`,
      detail: `${retiredRule.action}: ${retiredRule.expression}`,
    });
  }

  // Every rule matches individually but the array still changed: our group is in
  // the wrong order. For WAF that is the difference between allowing Googlebot and
  // blocking it, so it must surface as its own planned change rather than silently.
  if (changes.length === 0) {
    changes.push({
      resource,
      summary: `${label}s are present but out of order — will reorder`,
      detail: `desired order: ${desiredRules.map((rule) => rule.description).join(' → ')}`,
    });
  }

  if (foreignCount > 0) {
    changes[changes.length - 1] = {
      ...changes[changes.length - 1],
      detail: `${changes[changes.length - 1].detail}\n    (${foreignCount} other rule(s) in this phase left untouched)`,
    };
  }

  return changes;
}

/** Back-compat single-rule wrapper. Returns the first planned change, or null when in sync. */
export function diffCacheRule(existingRules: RulesetRule[], desiredRule: CacheRuleDesired): PlannedChange | null {
  return diffManagedRules(existingRules, [desiredRule], 'cache-rule')[0] ?? null;
}

/** Index of a mode in the weakest→strongest order, or -1 for an unknown mode. */
function sslModeStrength(mode: string): number {
  return SSL_MODE_STRENGTH.indexOf(mode as SslMode);
}

/**
 * Plan the SSL mode change, or null when the live mode already meets the requirement.
 * We only ever upgrade toward the desired mode — never downgrade — and we never
 * silently mutate a zone-wide setting: when the live mode is weaker and allowZoneSsl
 * is false the change is returned `blocked`, so dry-run reports drift but --apply
 * leaves the zone-wide setting alone.
 */
export function diffSslMode(desiredMode: SslMode, liveMode: string, allowZoneSsl: boolean): PlannedChange | null {
  if (liveMode === desiredMode) {
    return null;
  }

  const liveStrength = sslModeStrength(liveMode);
  const desiredStrength = sslModeStrength(desiredMode);
  // Don't touch a zone that's already at least as strict as we require (or stricter).
  if (liveStrength >= 0 && liveStrength >= desiredStrength) {
    return null;
  }

  return {
    resource: 'ssl',
    blocked: !allowZoneSsl,
    summary: `Zone SSL mode "${liveMode}" is weaker than required "${desiredMode}"`,
    detail: allowZoneSsl
      ? `Will set the zone-wide SSL/TLS mode to "${desiredMode}" (--allow-zone-ssl given).`
      : `Left unchanged: the zone-wide SSL/TLS setting affects every hostname on ${ZONE_NAME}. ` +
        `Re-run with --allow-zone-ssl to set it, or change it in the Cloudflare dashboard.`,
  };
}

/** Full desired-vs-live diff: the ordered list of changes --apply would attempt. Empty = in sync. */
/** What the R2 API reports for one bucket, reduced to what this tool owns. */
export interface LiveR2Bucket {
  name: string;
  exists: boolean;
  customDomains: { domain: string; enabled: boolean }[];
  /** Whether Cloudflare's independent public `r2.dev` URL is enabled. */
  r2DevDomainEnabled: boolean;
  /**
   * The bucket's CORS rules, or null when they could not be read (the token
   * lacks the scope, or the account 404s a bucket that has never had a policy).
   * Null means "unknown", never "empty" — the difference decides whether a diff
   * can be trusted.
   */
  cors: R2Cors | null;
  /**
   * How many CORS rules the bucket actually has.
   *
   * Tracked separately because `cors` above carries only the first one, and a
   * converge that compared one rule and then wrote one rule would silently
   * delete the rest. See diffR2Bucket.
   */
  corsRuleCount?: number;
  /** Null/absent means unreadable, never permission to replace the policy. */
  lifecycleRules?: R2LifecycleRule[] | null;
}

/** A policy read/ownership block must not prevent unrelated bucket security changes. */
export class R2LifecyclePolicyBlockedError extends Error {
  override readonly name = 'R2LifecyclePolicyBlockedError';
}

/** Merge one owned ID, preserving foreign rules that cannot shorten export retention. */
export function mergeR2LifecycleRule(
  existing: readonly R2LifecycleRule[],
  desired: R2LifecycleRule,
): R2LifecycleRule[] {
  const matching = existing.filter((rule) => rule.id === desired.id);
  if (matching.length > 1 || matching.some((rule) => rule.conditions.prefix !== desired.conditions.prefix)) {
    throw new R2LifecyclePolicyBlockedError(`Lifecycle rule ${desired.id} has conflicting ownership`);
  }
  if (desired.enabled && desired.deleteObjectsTransition) {
    const conflicting = existing.find(
      (rule) =>
        rule.id !== desired.id &&
        rule.enabled &&
        rule.deleteObjectsTransition &&
        (rule.conditions.prefix.startsWith(desired.conditions.prefix) ||
          desired.conditions.prefix.startsWith(rule.conditions.prefix)),
    );
    if (conflicting) {
      throw new R2LifecyclePolicyBlockedError(
        `Lifecycle deletion rule ${conflicting.id} overlaps the prefix owned by ${desired.id}`,
      );
    }
  }
  if (!matching.length) {
    return [...existing, desired];
  }
  return existing.map((rule) => (rule.id === desired.id ? desired : rule));
}

export function r2LifecycleRuleMatches(existing: readonly R2LifecycleRule[], desired: R2LifecycleRule): boolean {
  const matching = existing.filter((rule) => rule.id === desired.id);
  return matching.length === 1 && jsonEqual(matching[0], desired);
}

/** What a managed rule does, for the plan line: read from the rule so it cannot name another bucket's. */
function describeR2LifecycleRule(rule: R2LifecycleRule): string {
  const maxAgeSeconds = rule.deleteObjectsTransition?.condition?.maxAge;
  const scope = rule.conditions.prefix ? `objects under ${rule.conditions.prefix}` : 'every object';
  // Whole days read as days. Anything else is printed in seconds, exactly as
  // declared, so the plan never shows a rounded or fractional age.
  const age = (seconds: number): string =>
    seconds % 86_400 === 0 ? `${String(seconds / 86_400)} days` : `${String(seconds)} seconds`;
  const expiry = typeof maxAgeSeconds === 'number' ? `after ${age(maxAgeSeconds)}` : 'on its own schedule';
  return `Delete ${scope} ${expiry}; preserve other lifecycle rules.`;
}

/**
 * True when the bucket carries CORS rules this repo does not describe.
 *
 * The write is a whole-policy PUT, so converging such a bucket would delete the
 * rules it does not know about. Exported and used by BOTH the diff and the apply
 * on purpose: the apply re-derives what to do from (desired, live) rather than
 * from the plan, so a blocked CORS change is not enough on its own — a
 * non-blocked change on the same bucket (an unattached custom domain, say) still
 * routes through `applyR2Bucket` and would perform the write the block exists to
 * prevent. One predicate, both callers, no way for them to disagree.
 */
export function r2CorsHasUnmanagedRules(desired: R2BucketDesired, live: LiveR2Bucket): boolean {
  return Boolean(desired.cors) && (live.corsRuleCount ?? 0) > 1;
}

/** Same policy, ignoring order within each list. */
export function r2CorsMatches(live: R2Cors | null, desired: R2Cors): boolean {
  if (!live) {
    return false;
  }
  const sameList = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',');
  return (
    sameList(live.allowedOrigins, desired.allowedOrigins) &&
    sameList(live.allowedMethods, desired.allowedMethods) &&
    live.maxAgeSeconds === desired.maxAgeSeconds
  );
}

/**
 * Diff one declared R2 bucket against the account.
 *
 * Four outcomes, and the last two are the point of this function:
 *  - the bucket is missing            → create it
 *  - it is public and lacks its domain → attach it
 *  - its public r2.dev URL is enabled → disable it
 *  - it is declared private but HAS a domain → BLOCKED, never auto-removed
 *
 * Detaching a domain is left to a human because the tool cannot tell an
 * accident from a deliberate change made under incident pressure, and because
 * the safe direction is to shout rather than to silently take a hostname
 * offline. Attaching one to a bucket declared private is a data exposure: R2
 * has no prefix-level privacy, so the domain publishes every object in it.
 */
export function diffR2Bucket(desired: R2BucketDesired, live: LiveR2Bucket | null): PlannedChange[] {
  const changes: PlannedChange[] = [];

  if (!live || !live.exists) {
    changes.push({
      resource: 'r2-bucket',
      r2BucketName: desired.name,
      summary: `R2 ${desired.name}: missing — will create`,
      detail: desired.locationHint ? `location hint: ${desired.locationHint}` : undefined,
    });
    // Nothing else is knowable until it exists; the domain lands on the re-run.
    return changes;
  }

  const enabledDomains = live.customDomains.filter((entry) => entry.enabled).map((entry) => entry.domain);

  if (desired.customDomain === null && enabledDomains.length > 0) {
    return [
      {
        resource: 'r2-bucket',
        r2BucketName: desired.name,
        summary: `R2 ${desired.name}: declared PRIVATE but serves ${enabledDomains.join(', ')}`,
        detail:
          'R2 has no object ACLs and no bucket policies, so a custom domain publishes every object in the bucket. ' +
          'Remove the domain in the Cloudflare dashboard, or change the ' +
          'declaration if it is now meant to be public.',
        blocked: true,
      },
    ];
  }

  if (!desired.r2DevDomainEnabled && live.r2DevDomainEnabled) {
    changes.push({
      resource: 'r2-bucket',
      r2BucketName: desired.name,
      summary: `R2 ${desired.name}: will disable public r2.dev URL`,
      detail: 'The managed development URL bypasses the custom-domain cache and access rules.',
    });
  }

  if (desired.lifecycleRule) {
    let conflict: string | undefined;
    if (!live.lifecycleRules) {
      conflict = 'Lifecycle policy could not be read; existing rules must be preserved.';
    } else {
      try {
        mergeR2LifecycleRule(live.lifecycleRules, desired.lifecycleRule);
      } catch (error) {
        conflict = error instanceof Error ? error.message : 'Conflicting lifecycle rule ownership';
      }
    }
    if (conflict || !r2LifecycleRuleMatches(live.lifecycleRules ?? [], desired.lifecycleRule)) {
      changes.push({
        resource: 'r2-bucket',
        r2BucketName: desired.name,
        summary: `R2 ${desired.name}: ${conflict ? 'cannot update' : 'will set'} lifecycle rule ${desired.lifecycleRule.id}`,
        detail: conflict ?? describeR2LifecycleRule(desired.lifecycleRule),
        blocked: Boolean(conflict),
      });
    }
  }

  if (desired.customDomain === null) {
    return changes;
  }

  const desiredDomain = live.customDomains.find((entry) => entry.domain === desired.customDomain);
  if (!desiredDomain) {
    changes.push({
      resource: 'r2-bucket',
      r2BucketName: desired.name,
      summary: `R2 ${desired.name}: will attach ${desired.customDomain}`,
      detail: enabledDomains.length > 0 ? `already serves: ${enabledDomains.join(', ')}` : undefined,
    });
  } else if (!desiredDomain.enabled) {
    changes.push({
      resource: 'r2-bucket',
      r2BucketName: desired.name,
      summary: `R2 ${desired.name}: will enable ${desired.customDomain}`,
    });
  }

  // CORS is only converged where it is declared. An undeclared policy is left
  // exactly as it is: this tool should not be able to clear a policy that was
  // deliberately set somewhere else.
  if (r2CorsHasUnmanagedRules(desired, live)) {
    // The write is a whole-policy PUT, so converging a bucket that carries rules
    // this repo does not know about would delete them. Shout instead — the same
    // choice the private-bucket check above makes.
    changes.push({
      resource: 'r2-bucket',
      r2BucketName: desired.name,
      summary: `R2 ${desired.name}: has ${live.corsRuleCount} CORS rules; this tool manages a single-rule policy`,
      detail:
        'Converging would replace all of them with the declared rule and drop the others. Reconcile them in the ' +
        'Cloudflare dashboard, or fold what they allow into PUBLIC_READ_CORS.',
      blocked: true,
    });
  } else if (desired.cors && !r2CorsMatches(live.cors, desired.cors)) {
    changes.push({
      resource: 'r2-bucket',
      r2BucketName: desired.name,
      summary: `R2 ${desired.name}: will set CORS (${desired.cors.allowedMethods.join(',')} from ${desired.cors.allowedOrigins.join(',')})`,
      detail:
        live.cors === null
          ? 'no CORS policy read back from the bucket'
          : `live: ${live.cors.allowedMethods.join(',')} from ${live.cors.allowedOrigins.join(',')}, max-age ${live.cors.maxAgeSeconds}`,
    });
  }

  return changes;
}

export function buildPlan(
  desired: DesiredRuleSets & {
    dnsRecords: DnsRecordDesired[];
    ssl: SslDesired;
  },
  live: LiveState,
  options: PlanOptions,
): PlannedChange[] {
  // Only a DNS-only CNAME whose literal answer we own is at risk here. A proxied
  // CNAME is always flattened by Cloudflare, so the zone-wide switch cannot
  // change anything about it and must not fail its apply.
  const requiresLiteralCname = desired.dnsRecords.some(
    (record) =>
      record.management === 'full' &&
      record.type === 'CNAME' &&
      !record.proxied &&
      record.settings?.flatten_cname === false,
  );
  if (requiresLiteralCname && live.flattenAllCnames) {
    throw new Error(
      `Cloudflare zone-wide CNAME flattening is enabled for ${ZONE_NAME}. ` +
        `Disable "Flatten all CNAMEs" before applying: it overrides the per-record setting and hides the literal ` +
        `CNAME required for Tigris custom-domain verification.`,
    );
  }

  const changes: PlannedChange[] = [];

  const dnsChanges = desired.dnsRecords.flatMap((desiredRecord) => {
    const change = diffDnsRecord(desiredRecord, live.dnsRecords[desiredRecord.name] ?? null);
    return change ? [change] : [];
  });

  // Driven by MANAGED_RULE_PHASES so the plan can never cover fewer phases than
  // the apply writes, or vice versa.
  const ruleChanges = MANAGED_RULE_PHASES.flatMap((phase) =>
    live.unavailableRulePhases?.has(phase.resource)
      ? []
      : diffManagedRules(phase.selectLive(live), phase.selectDesired(desired), phase.resource),
  );

  const sslChange = diffSslMode(desired.ssl.mode, live.sslMode, options.allowZoneSsl);
  // Order matters on cutover: SSL and the cache rule must be live BEFORE the
  // proxied flip, or traffic transits Cloudflare without them (Flexible-SSL
  // redirect loops would take the WebSocket host down).
  if (sslChange) {
    changes.push(sslChange);
  }
  changes.push(...ruleChanges);
  for (const dnsChange of dnsChanges) {
    const desiredRecord = desired.dnsRecords.find((record) => record.name === dnsChange.dnsName);
    if (!desiredRecord) {
      throw new Error(`No desired DNS record found for planned change "${dnsChange.dnsName}"`);
    }
    if (desiredRecord.proxied && sslChange?.blocked) {
      // Never turn the proxy on while the required SSL mode can't be applied:
      // Flexible SSL against the origin causes redirect loops on every host.
      changes.push({
        ...dnsChange,
        blocked: true,
        detail: 'Held back: zone SSL must be strict first (re-run with --allow-zone-ssl or fix the zone setting).',
      });
    } else {
      changes.push(dnsChange);
    }
  }

  return changes;
}
