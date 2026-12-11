/**
 * Counts of partner requests refused because the database, an admission queue
 * or a gym MCP client metadata fetch was busy. State only, no logging: request
 * paths import this, and `public-api-usage.ts` reports the counts once a minute
 * (docs/integrations/integration-platform.md "Partner alerts").
 */

/**
 * What a partner request was refused for, other than its own limits.
 * - `metadata_unavailable`: 503, no fresh client metadata document and no stored record it may use.
 * - `metadata_rate_limited`: 429, the caller's address already had a metadata fetch in flight, or 30 this
 *   minute. Counted and logged at warn only: anyone can cause it, so it never pages.
 * - `app_share`: 503 under `PARTNER_API_LIMITS_MODE=enforce`, the app or climber already held its share
 *   of heavy-read turns or workout body slots. The caller's own limit, so warn only, like the one above.
 *   Never recorded in `observe`, where nothing is refused.
 */
export type PartnerBusyReason =
  | 'lock_timeout'
  | 'statement_timeout'
  | 'deadlock'
  | 'admission_queue'
  | 'metadata_unavailable'
  | 'metadata_rate_limited'
  | 'app_share';
export type PartnerRouteFamily = 'oauth' | 'api' | 'mcp';
export type PartnerBusyCounts = Record<PartnerBusyReason, number>;

const BUSY_REASON_BY_POSTGRES_CODE: Readonly<Record<string, PartnerBusyReason>> = {
  '55P03': 'lock_timeout',
  '57014': 'statement_timeout',
  '40P01': 'deadlock',
};

let refusals = new Map<PartnerRouteFamily, PartnerBusyCounts>();

/** The busy reason a Postgres error code stands for, or undefined for any other code. */
export function partnerBusyReason(postgresCode: string | undefined): PartnerBusyReason | undefined {
  return postgresCode === undefined ? undefined : BUSY_REASON_BY_POSTGRES_CODE[postgresCode];
}

export function emptyPartnerBusyCounts(): PartnerBusyCounts {
  return {
    lock_timeout: 0,
    statement_timeout: 0,
    deadlock: 0,
    admission_queue: 0,
    metadata_unavailable: 0,
    metadata_rate_limited: 0,
    app_share: 0,
  };
}

/**
 * A partner request refused because a lock wait, statement timeout or deadlock
 * ended its transaction, because no admission permit came free in time, or
 * because client metadata could not be fetched. Counted only; the next
 * per-minute report names the counts.
 */
export function recordPartnerBusyRefusal(family: PartnerRouteFamily, reason: PartnerBusyReason): void {
  const counts = refusals.get(family) ?? emptyPartnerBusyCounts();
  counts[reason] += 1;
  refusals.set(family, counts);
}

/** The counts since the last call, which start again from zero. */
export function takePartnerBusyRefusals(): ReadonlyMap<PartnerRouteFamily, PartnerBusyCounts> {
  const taken = refusals;
  refusals = new Map();
  return taken;
}
