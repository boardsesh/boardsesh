/**
 * Guards: pure predicates over facts. Every planner runs the shared guards
 * first, then its kind guards. Guarded activity writes no row. Plan 5.3.
 */
import { climbSourceId, type ContributionKind } from './kinds';
import { compareTicks, compareTimeThenKey, DAY_MS, utcDay, utcMonth } from './time';
import type { AccountFact, BetaFact, ClimbFact, ContentAudience, ContributionOverride, TickFact } from './types';

/** Shared age gate: a fact counts only from 14 days after each account's `created_at`. */
export const ACCOUNT_AGE_GATE_DAYS = 14;
/** Catch-up batch: this many native sends… */
export const CATCH_UP_MIN_SENDS = 8;
/** …within this span of server `created_at`, with `climbed_at` spanning under it too (or day precision). */
export const CATCH_UP_WINDOW_MS = 120_000;
/** A sender counts once they have sent Boardsesh climbs by this many setters. */
export const SENDER_DIVERSITY_SETTERS = 3;
/** Counted climbs per (sender, setter) pair per server UTC month… */
export const SETTER_PAIR_MONTH_CAP = 5;
/** …and for life. */
export const SETTER_PAIR_LIFETIME_CAP = 20;
/** Senders ranked by their first send who get `setting_early`. */
export const SETTING_EARLY_RANKS = 10;
/** `setting_star` needs this many stars on the sender's latest send. */
export const SETTING_STAR_MIN_QUALITY = 4;
/** Rated sends per rater per server UTC day that can earn. */
export const RATING_DAILY_CAP = 10;
/** A rated send earns nothing while this many rated sends before it all share one value. */
export const RATING_SAME_VALUE_STREAK = 20;
/** `help_rating_scarce` while the climb-angle had fewer than this many earlier rated sends. */
export const RATING_SCARCE_BELOW = 10;
/** First-beta rows per poster per server UTC day. */
export const FIRST_BETA_DAILY_CAP = 2;
/** Referral vesting: this many qualifying rows… */
export const REFERRAL_MIN_QUALIFYING_ROWS = 3;
/** …on this many server UTC days. */
export const REFERRAL_MIN_DAYS = 2;
/** Codex's privacy floor: referral rows vest only from this many counted signups. */
export const REFERRAL_SIGNUP_FLOOR = 5;
/** Vested referral rows per inviter per server UTC month. */
export const REFERRAL_MONTHLY_CAP = 10;

// ── Shared guards ────────────────────────────────────────────────────────────

export function ageGateEndsAt(account: AccountFact): Date {
  return new Date(account.createdAt.getTime() + ACCOUNT_AGE_GATE_DAYS * DAY_MS);
}

/** Strict: `at` must be at least 14 days after `created_at`. A missing (deleted) account fails. */
export function isAccountOldEnough(account: AccountFact | undefined, at: Date): boolean {
  return account !== undefined && at.getTime() >= ageGateEndsAt(account).getTime();
}

/** Only one climber per side: the sender is not the setter, the rater not the setter, the referred not the referrer. */
export function isNotSelf(contributorId: string, ownerId: string | null): boolean {
  return contributorId !== ownerId;
}

/**
 * The shared climb filter: not a draft, listed, not hidden, not a spray wall.
 * `publicClimbCondition` ignores `is_hidden`, and spray climbs are listed, so
 * this is its own rule.
 */
export function passesClimbFilter(climb: ClimbFact | undefined): climb is ClimbFact {
  return (
    climb !== undefined &&
    climb.isDraft !== true &&
    climb.isListed === true &&
    climb.isHidden !== true &&
    climb.boardType !== 'spray'
  );
}

export function isVisibleAudience(audience: ContentAudience | null): boolean {
  return audience !== 'only_me';
}

/** A native flash or send, whatever its audience. */
export function isNativeSend(tick: TickFact): boolean {
  return tick.origin === 'native' && (tick.status === 'flash' || tick.status === 'send');
}

/** A native flash or send whose audience is not `only_me`. */
export function isCountedSend(tick: TickFact): boolean {
  return isNativeSend(tick) && isVisibleAudience(tick.audience);
}

export type SharedGuardInput = {
  accountsById: ReadonlyMap<string, AccountFact>;
  /** Earner and actor; each must pass the age gate at `at`. */
  accountIds: readonly string[];
  /** The climber doing the thing, and the climber they must not be. */
  contributorId: string;
  ownerId: string | null;
  /** The fact's server time. */
  at: Date;
  climb: ClimbFact | undefined;
  audiences: readonly (ContentAudience | null)[];
};

/** The shared guard set every planner calls first. */
export function passesSharedGuards(input: SharedGuardInput): boolean {
  return (
    input.accountIds.every((accountId) => isAccountOldEnough(input.accountsById.get(accountId), input.at)) &&
    isNotSelf(input.contributorId, input.ownerId) &&
    passesClimbFilter(input.climb) &&
    input.audiences.every(isVisibleAudience)
  );
}

// ── Setting guards ───────────────────────────────────────────────────────────

/**
 * Tick uuids in a catch-up batch: 8 or more native sends within 120 s of
 * server `created_at` whose `climbed_at` values span under 120 s or include a
 * day-precision value. Every window starting at a send is checked, and inside
 * it any 8 sends whose `climbed_at` fall within 120 s form a batch, so one
 * outlier can't hide one. The answer depends only on the sender's facts.
 */
export function catchUpBatchTickUuids(senderTicks: readonly TickFact[]): Set<string> {
  const sends = senderTicks.filter(isNativeSend).sort(compareTicks);
  const batchTickUuids = new Set<string>();
  let windowEnd = -1;
  for (let windowStart = 0; windowStart < sends.length; windowStart++) {
    windowEnd = Math.max(windowEnd, windowStart);
    const startMs = sends[windowStart].createdAt.getTime();
    while (windowEnd + 1 < sends.length && sends[windowEnd + 1].createdAt.getTime() - startMs <= CATCH_UP_WINDOW_MS) {
      windowEnd++;
    }
    const windowSends = sends.slice(windowStart, windowEnd + 1);
    if (windowSends.length < CATCH_UP_MIN_SENDS) {
      continue;
    }
    const batchSends = windowSends.some((send) => send.precision === 'day')
      ? windowSends
      : sendsWithCloseClimbedAt(windowSends);
    for (const send of batchSends) {
      batchTickUuids.add(send.tickUuid);
    }
  }
  return batchTickUuids;
}

/** Sends in any run of 8 whose `climbed_at` values span under 120 s. */
function sendsWithCloseClimbedAt(windowSends: readonly TickFact[]): TickFact[] {
  const byClimbedAt = [...windowSends].sort(
    (left, right) => left.climbedAt.getTime() - right.climbedAt.getTime() || compareTicks(left, right),
  );
  const closeSends = new Set<TickFact>();
  for (let runStart = 0; runStart + CATCH_UP_MIN_SENDS <= byClimbedAt.length; runStart++) {
    const runEnd = runStart + CATCH_UP_MIN_SENDS - 1;
    const climbedSpan = byClimbedAt[runEnd].climbedAt.getTime() - byClimbedAt[runStart].climbedAt.getTime();
    if (climbedSpan < CATCH_UP_WINDOW_MS) {
      byClimbedAt.slice(runStart, runEnd + 1).forEach((send) => closeSends.add(send));
    }
  }
  return [...closeSends];
}

/**
 * When a sender starts counting: the server time of their native send that
 * reaches Boardsesh climbs by 3 different setters (their own climbs excluded),
 * over all their sends whatever the climb's state. Null while below 3.
 */
export function senderDiversityVestsAt(
  senderTicks: readonly TickFact[],
  climbsByKey: ReadonlyMap<string, ClimbFact>,
): Date | null {
  const setterIds = new Set<string>();
  for (const send of senderTicks.filter(isNativeSend).sort(compareTicks)) {
    const setterId = climbsByKey.get(climbSourceId(send.boardType, send.climbUuid))?.setterId;
    if (!setterId || setterId === send.userId) {
      continue;
    }
    setterIds.add(setterId);
    if (setterIds.size >= SENDER_DIVERSITY_SETTERS) {
      return send.createdAt;
    }
  }
  return null;
}

export type CapCandidate = { earnedAt: Date; tieKey: string };

/**
 * Keep the candidates within a per-bucket cap and an optional lifetime cap,
 * walking them by `earnedAt` then `tieKey`. Only kept candidates use up a cap.
 */
export function withinCaps<Candidate extends CapCandidate>(
  candidates: readonly Candidate[],
  bucketOf: (earnedAt: Date) => string,
  bucketCap: number,
  lifetimeCap = Number.POSITIVE_INFINITY,
): Candidate[] {
  const ordered = [...candidates].sort((left, right) =>
    compareTimeThenKey(left.earnedAt, left.tieKey, right.earnedAt, right.tieKey),
  );
  const keptPerBucket = new Map<string, number>();
  const kept: Candidate[] = [];
  for (const candidate of ordered) {
    const bucket = bucketOf(candidate.earnedAt);
    const bucketCount = keptPerBucket.get(bucket) ?? 0;
    if (bucketCount >= bucketCap || kept.length >= lifetimeCap) {
      continue;
    }
    keptPerBucket.set(bucket, bucketCount + 1);
    kept.push(candidate);
  }
  return kept;
}

/** The setter caps: 5 counted climbs per (sender, setter) per server UTC month, 20 for life. */
export function withinSetterPairCaps<Candidate extends CapCandidate>(
  pairCandidates: readonly Candidate[],
): Candidate[] {
  return withinCaps(pairCandidates, utcMonth, SETTER_PAIR_MONTH_CAP, SETTER_PAIR_LIFETIME_CAP);
}

// ── Rating guards ────────────────────────────────────────────────────────────

/** A rated send that counts toward the daily cap, the streak and scarcity. Climb state never matters here. */
export function isRatedSend(tick: TickFact): boolean {
  return isCountedSend(tick) && tick.quality !== null;
}

/**
 * Tick uuids of a rater's rated sends that can't earn: past the 10th rated
 * send of their server UTC day, or with the 20 rated sends before them all
 * sharing one value.
 */
export function ratingWindowBlockedTickUuids(raterTicks: readonly TickFact[]): Set<string> {
  const ratedSends = raterTicks.filter(isRatedSend).sort(compareTicks);
  const blockedTickUuids = new Set<string>();
  const ratedPerDay = new Map<string, number>();
  ratedSends.forEach((ratedSend, index) => {
    const day = utcDay(ratedSend.createdAt);
    const indexInDay = ratedPerDay.get(day) ?? 0;
    ratedPerDay.set(day, indexInDay + 1);
    const pastDailyCap = indexInDay >= RATING_DAILY_CAP;
    const previous = index >= RATING_SAME_VALUE_STREAK ? ratedSends.slice(index - RATING_SAME_VALUE_STREAK, index) : [];
    const sameValueStreak = previous.length > 0 && previous.every((earlier) => earlier.quality === previous[0].quality);
    if (pastDailyCap || sameValueStreak) {
      blockedTickUuids.add(ratedSend.tickUuid);
    }
  });
  return blockedTickUuids;
}

// ── First-beta guards ────────────────────────────────────────────────────────

/** A parsed `board_beta_links.created_at`: the instant, plus microseconds for ordering. */
export type BetaTimestamp = { at: Date; epochMicros: number };

const BETA_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}(?::?\d{2})?)?$/;

/**
 * Parse both stored formats: ISO (`…T…Z`) from native writes and
 * `YYYY-MM-DD HH:MM:SS.ffffff` from Aurora, which has no zone and is UTC.
 */
export function parseBetaTimestamp(stored: string | null): BetaTimestamp | null {
  const match = stored ? BETA_TIMESTAMP_PATTERN.exec(stored.trim()) : null;
  if (!match) {
    return null;
  }
  const [, year, month, day, hour, minute, second, fraction = '', zone = 'Z'] = match;
  let offsetMinutes = 0;
  if (zone !== 'Z') {
    const zoneDigits = zone.slice(1).replace(':', '');
    const zoneHours = Number(zoneDigits.slice(0, 2));
    const zoneMinutes = Number(zoneDigits.slice(2, 4) || '0');
    offsetMinutes = (zone.startsWith('-') ? -1 : 1) * (zoneHours * 60 + zoneMinutes);
  }
  const wholeSecondsMs =
    Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)) -
    offsetMinutes * 60_000;
  const micros = Number(fraction.padEnd(6, '0').slice(0, 6));
  return { at: new Date(wholeSecondsMs + Math.floor(micros / 1000)), epochMicros: wholeSecondsMs * 1000 + micros };
}

/**
 * Only verified identities compete for first beta: Aurora rows, and Instagram
 * rows that passed `validateInstagramBetaLink` (thumbnail or username set).
 * `raw:` and TikTok rows neither earn nor block.
 */
export function isVerifiedBeta(beta: BetaFact): boolean {
  if (beta.origin === 'aurora') {
    return true;
  }
  const isInstagram = beta.videoIdentity?.startsWith('instagram:') ?? false;
  return isInstagram && (Boolean(beta.thumbnail) || Boolean(beta.foreignUsername));
}

/** The audience legs of `betaPrivacyCondition`: the beta and its attached tick are not `only_me`. */
export function isBetaVisible(beta: BetaFact): boolean {
  return isVisibleAudience(beta.audience) && isVisibleAudience(beta.tickAudience);
}

// ── Referral guards ──────────────────────────────────────────────────────────

/**
 * When an invitee's qualifying rows first reach 3 rows on 2 different server
 * UTC days: the `earned_at` of the row that completes both. Null before.
 */
export function referralVestsAt(qualifyingRows: readonly CapCandidate[]): Date | null {
  const ordered = [...qualifyingRows].sort((left, right) =>
    compareTimeThenKey(left.earnedAt, left.tieKey, right.earnedAt, right.tieKey),
  );
  const days = new Set<string>();
  for (const [index, row] of ordered.entries()) {
    days.add(utcDay(row.earnedAt));
    if (index + 1 >= REFERRAL_MIN_QUALIFYING_ROWS && days.size >= REFERRAL_MIN_DAYS) {
      return row.earnedAt;
    }
  }
  return null;
}

// ── Admin vetoes ─────────────────────────────────────────────────────────────

function overrideKey(userId: string, kind: ContributionKind, sourceId: string): string {
  return `${userId}\u0000${kind}\u0000${sourceId}`;
}

/** A lookup of `contribution_overrides`. */
export function overrideSet(overrides: readonly ContributionOverride[] = []): ReadonlySet<string> {
  return new Set(overrides.map((override) => overrideKey(override.userId, override.kind, override.sourceId)));
}

export function isOverridden(
  vetoes: ReadonlySet<string>,
  userId: string,
  kind: ContributionKind,
  sourceId: string,
): boolean {
  return vetoes.has(overrideKey(userId, kind, sourceId));
}
