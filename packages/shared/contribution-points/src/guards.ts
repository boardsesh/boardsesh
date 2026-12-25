/**
 * Guards: pure predicates over facts, and the deterministic caps. A guard may
 * decide whether a fact is real or usable, as the science assumes upstream;
 * it may never change what the science pays a real fact
 * (`science-alignment.md` section 3). The #8409 age gate, catch-up batches,
 * sender diversity, pair caps, daily rating cap, same-value streak, first-beta
 * daily cap, beta own-send gate and referral vesting are gone.
 */
import type { ContributionKind } from './kinds';
import { comparePickOrder } from './time';
import type { BetaFact, ClimbFact, ContentAudience, ContributionOverride, GradeSource, TickFact } from './types';

/** A rating dimension is scarce while fewer than this many distinct other raters came first (`users.sql:127-128`). */
export const RATING_SCARCE_BELOW = 10;
/** `help_beta_wanted` needs this many distinct senders before the video (`users.sql:158`). */
export const BETA_WANTED_MIN_SENDERS = 5;
/** Senders ranked 1 to this earn their setter `setting_early`. */
export const SETTING_EARLY_RANKS = 10;
/** Senders past this rank earn their setter nothing (`users.sql:182`). */
export const SETTING_LAST_RANK = 50;
/** Codex's privacy floor: community points show only from this many counted signups. Display only. */
export const REFERRAL_DISPLAY_FLOOR = 5;

// ── Facts ────────────────────────────────────────────────────────────────────

/**
 * Which ticks become `contribution_tick_facts` rows: native ticks of any
 * status, plus non-native sends (they only block first sends), never a
 * Kilter-detached tick (`users.sql:30,68`).
 */
export function isContributionFactTick(tick: {
  origin: string;
  status: string;
  kilterDetachedAt: Date | null;
}): boolean {
  if (tick.kilterDetachedAt !== null) {
    return false;
  }
  return tick.origin === 'native' || tick.status === 'send' || tick.status === 'flash';
}

// ── Shared eligibility (1.2) ─────────────────────────────────────────────────

/** Only one climber per side: the sender is not the setter, the poster not the setter. */
export function isNotSelf(contributorId: string, ownerId: string | null): boolean {
  return contributorId !== ownerId;
}

/**
 * The climb filter: not a draft, listed, not hidden, not a spray wall
 * (`users.sql:33-34`). `publicClimbCondition` ignores `is_hidden`, and spray
 * climbs are listed, so this is its own rule.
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

/** Only `only_me` never earns. Followers-only content earns (deviation D1). */
export function isVisibleAudience(audience: ContentAudience | null): boolean {
  return audience !== 'only_me';
}

export function isSend(tick: Pick<TickFact, 'status'>): boolean {
  return tick.status === 'flash' || tick.status === 'send';
}

/** A native tick of any status whose audience is not `only_me`: it may earn. */
export function isEligibleTick(tick: TickFact): boolean {
  return tick.origin === 'native' && isVisibleAudience(tick.audience);
}

/** A native flash or send whose audience is not `only_me`. */
export function isCountedSend(tick: TickFact): boolean {
  return isEligibleTick(tick) && isSend(tick);
}

/**
 * A counted send whose `quality` and `difficulty` are the climber's own. A
 * managed tick's fields may be untouched prefills, so it carries no opinion:
 * it earns no rating field and counts as no earlier rater (deviation D13).
 */
function carriesOwnOpinion(tick: TickFact): boolean {
  return isCountedSend(tick) && !tick.opinionManaged;
}

/** A counted send carrying a quality opinion (1-5 stars). */
export function hasQualityOpinion(tick: TickFact): boolean {
  return carriesOwnOpinion(tick) && tick.quality !== null && tick.quality >= 1 && tick.quality <= 5;
}

/** A counted send carrying a grade opinion. */
export function hasGradeOpinion(tick: TickFact): boolean {
  return carriesOwnOpinion(tick) && tick.difficulty !== null;
}

/** `rated` everywhere in the DAG: the tick carries a quality or a grade opinion. */
export function isRated(tick: Pick<TickFact, 'quality' | 'difficulty'>): boolean {
  return tick.quality !== null || tick.difficulty !== null;
}

// ── First send (1.3) ─────────────────────────────────────────────────────────

/**
 * A climber's first send of a canonical climb: the earliest of their sends
 * there by pick order `(climbed_at, ticks.id)`, whatever its origin or
 * audience. Exactly one, as in `first_sends` (`users.sql:70-73`).
 */
export function firstSendOf(climberTicksOnClimb: readonly TickFact[]): TickFact | undefined {
  let first: TickFact | undefined;
  for (const tick of climberTicksOnClimb) {
    if (isSend(tick) && (!first || comparePickOrder(tick, first) < 0)) {
      first = tick;
    }
  }
  return first;
}

/** True when `tick` is that first send. A private or imported earlier send blocks a later one. */
export function isFirstSend(tick: TickFact, climberTicksOnClimb: readonly TickFact[]): boolean {
  return firstSendOf(climberTicksOnClimb)?.tickId === tick.tickId;
}

// ── Deterministic caps (1.4) ─────────────────────────────────────────────────

/** The first `cap` candidates in the given total order. Callers drop vetoed candidates first. */
export function withinWeeklyCap<Candidate>(
  candidates: readonly Candidate[],
  compare: (left: Candidate, right: Candidate) => number,
  cap: number,
): Candidate[] {
  return [...candidates].sort(compare).slice(0, Math.max(0, cap));
}

/**
 * A points cap (setting only): walk the ranked candidates, pay
 * `min(points, cap − paid)` and drop any left at 0. Reproduces the science's
 * `min(cap, total)` (`model.py:288-292`).
 */
export function withinPointsCap<Candidate extends { points: number }>(
  candidates: readonly Candidate[],
  compare: (left: Candidate, right: Candidate) => number,
  cap: number,
): Candidate[] {
  let paid = 0;
  const kept: Candidate[] = [];
  for (const candidate of [...candidates].sort(compare)) {
    const points = Math.min(candidate.points, Math.max(0, cap - paid));
    if (points > 0) {
      kept.push({ ...candidate, points });
      paid += points;
    }
  }
  return kept;
}

// ── Strength grade (2.1.1) ───────────────────────────────────────────────────

/** The grade inputs at one canonical climb and angle, as the fact reader finds them. */
export type GradeInputs = {
  boardType: string;
  /** `board_climb_grades.local_grade`. */
  localGrade: number | null;
  /** `board_climb_grades.confidence`. */
  confidence: string | null;
  /** `board_climb_stats.benchmark_difficulty` (may be `NaN`). */
  benchmarkDifficulty: number | null;
};

/**
 * The trusted difficulty and where it came from: a confirmed or provisional
 * crowd grade, else (MoonBoard only) a real catalogue benchmark. `NaN`,
 * zero and negative benchmarks are not real (`realBenchmarkCondition`, D11).
 *
 * A trusted confidence settles it, as the science's `CASE` does
 * (`users.sql:95-97`): with no usable `local_grade` there the answer is no
 * grade, never the catalogue benchmark.
 */
export function trustedDifficulty(inputs: GradeInputs): { difficulty: number; source: GradeSource } | null {
  const crowdTrusted = inputs.confidence === 'confirmed' || inputs.confidence === 'provisional';
  if (crowdTrusted) {
    const localGrade = inputs.localGrade;
    return localGrade !== null && Number.isFinite(localGrade) ? { difficulty: localGrade, source: 'crowd' } : null;
  }
  const benchmark = inputs.benchmarkDifficulty;
  if (inputs.boardType === 'moonboard' && benchmark !== null && Number.isFinite(benchmark) && benchmark > 0) {
    return { difficulty: benchmark, source: 'catalogue' };
  }
  return null;
}

const V_GRADE = /\/V(\d+)/;

/** The V number in a `board_difficulty_grades.boulder_name` such as `6a/V3`; null when unmapped. */
export function vGradeOf(boulderName: string | null): number | null {
  const match = boulderName ? V_GRADE.exec(boulderName) : null;
  return match ? Number(match[1]) : null;
}

/** `least(5, greatest(0, floor(V / 2)))`; 0 when there is no V grade. */
export function gradeBonusForV(vGrade: number | null): number {
  return vGrade === null ? 0 : Math.min(5, Math.max(0, Math.floor(vGrade / 2)));
}

/**
 * Postgres `round(double precision)`, which the science looks the grade up
 * with (`users.sql:107`): it calls `rint`, so a tie goes to the even integer
 * (20.5 → 20, 21.5 → 22). `Math.round` would send every tie up.
 */
export function roundHalfToEven(value: number): number {
  const floor = Math.floor(value);
  const fraction = value - floor;
  if (fraction !== 0.5) {
    return Math.round(value);
  }
  return floor % 2 === 0 ? floor : floor + 1;
}

/**
 * The strength grade at one climb and angle. `boulderNameAt` looks up
 * `board_difficulty_grades.boulder_name` at `round(difficulty)` for the board,
 * rounded the way Postgres rounds a double.
 */
export function strengthGradeFor(
  inputs: GradeInputs,
  boulderNameAt: (boardType: string, difficulty: number) => string | null,
): { gradeBonus: number; gradeSource: GradeSource } {
  const trusted = trustedDifficulty(inputs);
  if (!trusted) {
    return { gradeBonus: 0, gradeSource: 'none' };
  }
  const vGrade = vGradeOf(boulderNameAt(inputs.boardType, roundHalfToEven(trusted.difficulty)));
  return { gradeBonus: gradeBonusForV(vGrade), gradeSource: vGrade === null ? 'none' : trusted.source };
}

// ── Beta (2.2.3) ─────────────────────────────────────────────────────────────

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
 * Verified video identity (kept guard 10): Aurora rows, and Instagram rows
 * that passed `validateInstagramBetaLink` (thumbnail or username set).
 * `raw:` and TikTok rows can't earn, but they still block "first".
 */
export function isVerifiedBetaLink(link: {
  origin: 'aurora' | 'user';
  videoIdentity: string | null;
  thumbnail: string | null;
  foreignUsername: string | null;
}): boolean {
  if (link.origin === 'aurora') {
    return true;
  }
  const isInstagram = link.videoIdentity?.startsWith('instagram:') ?? false;
  return isInstagram && (Boolean(link.thumbnail) || Boolean(link.foreignUsername));
}

/** The beta and its attached tick are not `only_me` (deviation D5). */
export function isBetaVisible(beta: BetaFact): boolean {
  return isVisibleAudience(beta.audience) && isVisibleAudience(beta.attachedTick?.audience ?? null);
}

/** A row competes for "first" unless it is unlisted (`is_listed IS DISTINCT FROM false`). */
export function isCompetingBeta(beta: BetaFact): boolean {
  return beta.isListed !== false;
}

/** Equal angles, or either angle null (`users.sql:153`). */
export function anglesCompatible(left: number | null, right: number | null): boolean {
  return left === null || right === null || left === right;
}

// ── Admin vetoes ─────────────────────────────────────────────────────────────

function overrideKey(userId: string, kind: ContributionKind, sourceId: string): string {
  return `${userId}\u0000${kind}\u0000${sourceId}`;
}

/** A lookup of `contribution_overrides`. */
export function overrideSet(overrides: readonly ContributionOverride[] = []): ReadonlySet<string> {
  return new Set(overrides.map((override) => overrideKey(override.userId, override.kind, override.sourceId)));
}

/** A veto drops a candidate before cap ranking and frees its cap slot, nothing else. */
export function isOverridden(
  vetoes: ReadonlySet<string>,
  userId: string,
  kind: ContributionKind,
  sourceId: string,
): boolean {
  return vetoes.has(overrideKey(userId, kind, sourceId));
}

/**
 * A veto on any kind of a mutually exclusive set vetoes the row whatever kind
 * it is computed as now. Beta first/wanted/alternative and setting
 * early/later can move as later facts arrive, so a veto stored under the old
 * kind must still hold. The stored key stays (user_id, kind, source_id).
 */
export function isFamilyOverridden(
  vetoes: ReadonlySet<string>,
  userId: string,
  exclusiveKinds: readonly ContributionKind[],
  sourceId: string,
): boolean {
  return exclusiveKinds.some((kind) => isOverridden(vetoes, userId, kind, sourceId));
}
