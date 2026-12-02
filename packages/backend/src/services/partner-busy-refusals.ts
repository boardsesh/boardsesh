/**
 * Counts of partner requests answered 503 because the database or an admission
 * queue was busy. State only, no logging: request paths import this, and
 * `public-api-usage.ts` reports the counts once a minute (docs/integrations/
 * integration-platform.md "Partner alerts").
 */

/** What a partner request was refused for, other than its own limits. */
export type PartnerBusyReason = 'lock_timeout' | 'statement_timeout' | 'deadlock' | 'admission_queue';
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

/**
 * A partner request answered 503 because a lock wait, statement timeout or
 * deadlock ended its transaction, or because no admission permit came free in
 * time. Counted only; the next per-minute report names the counts.
 */
export function recordPartnerBusyRefusal(family: PartnerRouteFamily, reason: PartnerBusyReason): void {
  const counts = refusals.get(family) ?? { lock_timeout: 0, statement_timeout: 0, deadlock: 0, admission_queue: 0 };
  counts[reason] += 1;
  refusals.set(family, counts);
}

/** The counts since the last call, which start again from zero. */
export function takePartnerBusyRefusals(): ReadonlyMap<PartnerRouteFamily, PartnerBusyCounts> {
  const taken = refusals;
  refusals = new Map();
  return taken;
}
