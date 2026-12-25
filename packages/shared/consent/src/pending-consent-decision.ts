import {
  CONSENT_VERSION,
  isAnalyticsConsentChoice,
  isConsentCopyVersion,
  isConsentSource,
  type AnalyticsConsentChoice,
  type ConsentRecord,
  type ConsentSource,
} from './consent-record';

export type ConsentSyncInput = {
  analytics: AnalyticsConsentChoice;
  version: number;
  source: ConsentSource;
  basedOnDecidedAt: string | null;
  /** The text the climber said Allow to. Left out for a denial and for a text that has no number. */
  copyVersion?: number;
  /**
   * Sent only for a recovered decision (see {@link PendingConsentDecision}): the
   * server writes it, grant or denial, only while the account still holds
   * exactly `basedOnDecidedAt` (no answer when null), and otherwise returns the
   * account's answer without writing.
   */
  conditional?: true;
};
/**
 * A decision waiting to reach the account, with the account answer it was made
 * against. `conditional` marks one this device recovered after an account read
 * (a lost write of its own, found still based on the account's current answer)
 * rather than one the climber just made. It keeps that guard on every retry and
 * after a restart, because a retry does not read the account again and another
 * device may have answered in between. An explicit decision has no marker: its
 * denial is always written, so a climber's own "No thanks" always lands.
 */
export type PendingConsentDecision = { record: ConsentRecord; basedOnDecidedAt: string | null; conditional?: true };
/**
 * Validate a stored pending decision. The record carries no owner on purpose:
 * pending decisions are stored per account, and a restored one is bound to the
 * account it was loaded for. A newer local denial that is not that account's
 * (signed out, or the shared cookie) still wins on this device and drops the
 * restored grant without writing either; see the restore step in
 * `createConsentSyncCoordinator` and "Whose answer is it" in
 * docs/analytics/analytics-consent.md.
 */
export function parsePendingConsentDecision(candidate: unknown): PendingConsentDecision | null {
  if (typeof candidate !== 'object' || candidate === null) {
    return null;
  }
  const pendingDecision = candidate as Record<string, unknown>;
  if (typeof pendingDecision.record !== 'object' || pendingDecision.record === null) {
    return null;
  }
  const record = pendingDecision.record as Record<string, unknown>;
  if (
    !isAnalyticsConsentChoice(record.analytics) ||
    !isConsentSource(record.source) ||
    typeof record.version !== 'number' ||
    !Number.isInteger(record.version) ||
    record.version < CONSENT_VERSION ||
    typeof record.decidedAt !== 'string' ||
    !Number.isFinite(Date.parse(record.decidedAt)) ||
    // Only an explicit answer is ever pending; a region default must never reach the account.
    (record.basis !== undefined && record.basis !== 'explicit')
  ) {
    return null;
  }
  const stamp = pendingDecision.basedOnDecidedAt;
  if (stamp !== null && (typeof stamp !== 'string' || !Number.isFinite(Date.parse(stamp)))) {
    return null;
  }
  const { copyVersion } = record;
  // A garbled marker could turn a recovered write unconditional: reject it.
  if (pendingDecision.conditional !== undefined && pendingDecision.conditional !== true) {
    return null;
  }
  return {
    record: {
      analytics: record.analytics,
      source: record.source,
      version: record.version,
      decidedAt: record.decidedAt,
      // Without a number we can read, their Allow counts as one to the oldest text.
      ...(isConsentCopyVersion(copyVersion) ? { copyVersion } : {}),
    },
    basedOnDecidedAt: stamp,
    ...(pendingDecision.conditional === true ? { conditional: true } : {}),
  };
}

/**
 * The wire input for a pending decision. A recovered decision asks the server
 * to compare-and-set on its token whatever its answer. An explicit withdrawal
 * carries no token and is always written. An explicit grant keeps its token,
 * which the server checks for every grant.
 */
export function syncInput(decision: PendingConsentDecision): ConsentSyncInput {
  const { analytics, version, source, copyVersion } = decision.record;
  const answer = { analytics, version, source, ...(analytics === 'granted' && copyVersion ? { copyVersion } : {}) };
  if (decision.conditional) {
    return { ...answer, basedOnDecidedAt: decision.basedOnDecidedAt, conditional: true };
  }
  return { ...answer, basedOnDecidedAt: analytics === 'denied' ? null : decision.basedOnDecidedAt };
}
