/**
 * The dry run's deviation counts (#8409, `science-alignment.md` section 7):
 * for each place the ledger departs from the karma reward model on purpose,
 * how much it moves on the real logbook, so the owner can judge each
 * departure before launch. The figures come from the rows a page planned and
 * the facts its planners read (`recordingReader` keeps them), never from a
 * second database walk:
 *
 * - D1: points from rows a followers-only tick or video caused, by category
 *   (the model pays public ticks only);
 * - D2: points earned by accounts with a private profile, by category (the
 *   model leaves them out);
 * - D3: rows whose cap week (server `created_at`) is not the week of the
 *   tick's `climbed_at`, which the model bins on. A rating row compares its
 *   bundle's opportunity, as the bucket does;
 * - D4: rating fields whose scarce bonus differs from the model's count of
 *   current public raters (award time against current state);
 * - D5: videos that would earn but for an `only_me` video or tick;
 * - D6: pairs of beta rows on one climb whose stored-text order
 *   (`created_at`, `link`, compared by code unit) and parsed order disagree;
 * - D7: first videos whose "wanted" flag flips when earlier senders are
 *   counted by `climbed_at`, as the model does, instead of `created_at`;
 * - D12: earning videos withheld because an earlier copy that cannot earn won
 *   their identity, by that copy's reason; and videos withheld only for being
 *   unverified;
 * - D13: managed counted sends carrying quality or a grade, whose fields earn
 *   nothing here until the opinion is read from `board_climb_ratings`;
 * - the worst `climb_state` expansion: the most distinct (climber, ISO week)
 *   pairs with a fact on one canonical climb (6.3).
 *
 * What it cannot measure from one snapshot is named in `notMeasured`.
 */
import {
  betaSourceId,
  climbSourceId,
  compareBetaOrder,
  compareKeys,
  comparePickOrder,
  isBetaVisible,
  isCompetingBeta,
  isCountedSend,
  isIsoWeek,
  isNotSelf,
  isoWeek,
  isSend,
  parseBetaTimestamp,
  passesClimbFilter,
  sendersBefore,
  tickClimbAngleKey,
  tickClimbKey,
  BETA_WANTED_MIN_SENDERS,
  RATING_SCARCE_BELOW,
  type BetaFact,
  type ClimbFact,
  type ContributionCategory,
  type DesiredRow,
  type TickFact,
} from '@boardsesh/contribution-points';
import type { FactReader } from './fact-reader';

/** The `climb_state` walk writes this many keys a page (6.3); a climb past it takes several pages. */
export const CLIMB_STATE_PAGE_KEYS = 10_000;

/** Why a video cannot earn, in the order the reasons are checked. */
export type BetaWithheldReason = 'climb' | 'unattributed' | 'setter' | 'only_me' | 'unverified' | 'no_time';

export type CategoryPoints = Record<ContributionCategory, number>;

export type DeviationReport = {
  /** D1. */
  followersOnlyPoints: CategoryPoints;
  /** D2. */
  privateProfilePoints: CategoryPoints;
  /** D3. */
  climbedWeekDiffers: { rows: number; points: number };
  /** D4: `awardOnly` is paid scarce here but not by the model's current count; `currentOnly` the reverse. */
  scarcityFlips: { awardOnly: number; currentOnly: number };
  /** D5. */
  onlyMeBetaWithheld: number;
  /** D6. */
  betaOrderDisagreements: number;
  /** D7: `serverOnly` is wanted here but not by `climbed_at`; `climbedOnly` the reverse. */
  wantedFlips: { serverOnly: number; climbedOnly: number };
  /** D12, by the winning copy's reason. */
  dedupWithheld: Record<BetaWithheldReason, number>;
  /** Earning videos withheld only because they are unverified. */
  unverifiedWithheld: number;
  /** D13: page climbers' managed counted sends, and how many carry each field. */
  managedOpinionWithheld: { ticks: number; quality: number; grade: number };
  climbStateFanOut: { worstClimb: number; climbsOverOnePage: number };
  notMeasured: Record<string, string>;
};

/** One page's planned rows and the facts its planners read. */
export type DeviationPage = {
  pageUserIds: readonly string[];
  desired: readonly DesiredRow[];
  ticks: ReadonlyMap<string, TickFact>;
  climbs: ReadonlyMap<string, ClimbFact>;
  betas: readonly BetaFact[];
  privateProfiles: ReadonlySet<string>;
};

/** A fact reader that keeps every tick and climb it hands out, for one page. */
export function recordingReader(reader: FactReader) {
  const ticks = new Map<string, TickFact>();
  const climbs = new Map<string, ClimbFact>();
  const keep = (rows: TickFact[]) => {
    for (const tick of rows) {
      ticks.set(tick.tickUuid, tick);
    }
    return rows;
  };
  const recorded: FactReader = {
    ...reader,
    ticksOfClimbers: async (refs) => keep(await reader.ticksOfClimbers(refs)),
    ticksOnClimbs: async (refs) => keep(await reader.ticksOnClimbs(refs)),
    ticksOnClimbPage: async (ref, after, limit) => keep(await reader.ticksOnClimbPage(ref, after, limit)),
    ratedTicksAtClimbAngles: async (refs) => keep(await reader.ratedTicksAtClimbAngles(refs)),
    ticksInUserWeeks: async (refs) => keep(await reader.ticksInUserWeeks(refs)),
    ticksOfUsers: async (userIds) => keep(await reader.ticksOfUsers(userIds)),
    ticksByUuid: async (tickUuids) => keep(await reader.ticksByUuid(tickUuids)),
    blockersOfClimbers: async (refs) => keep(await reader.blockersOfClimbers(refs)),
    blockersOnClimbs: async (refs) => keep(await reader.blockersOnClimbs(refs)),
    async climbs(refs) {
      const found = await reader.climbs(refs);
      for (const [climbKey, climb] of found) {
        climbs.set(climbKey, climb);
      }
      return found;
    },
  };
  return { reader: recorded, ticks, climbs };
}

function pushTo<Value>(map: Map<string, Value[]>, key: string, value: Value): void {
  const values = map.get(key);
  if (values) {
    values.push(value);
  } else {
    map.set(key, [value]);
  }
}

function emptyCategoryPoints(): CategoryPoints {
  return { climbing: 0, setting: 0, help: 0, community: 0 };
}

const RATING_DIMENSIONS = {
  help_rating_quality: {
    scarceKind: 'help_rating_quality_scarce',
    hasOpinion: (tick: TickFact) =>
      !tick.opinionManaged && tick.quality !== null && tick.quality >= 1 && tick.quality <= 5,
  },
  help_rating_grade: {
    scarceKind: 'help_rating_grade_scarce',
    hasOpinion: (tick: TickFact) => !tick.opinionManaged && tick.difficulty !== null,
  },
} as const;

function isRatingFieldKind(kind: string): kind is keyof typeof RATING_DIMENSIONS {
  return kind in RATING_DIMENSIONS;
}

type TimedBeta = { beta: BetaFact; epochMicros: number | null; at: Date | null };

/** Every reason a video cannot earn; none means it earns (the beta planner's `isEarningRow`). */
export function betaWithheldReasons(timed: TimedBeta, climb: ClimbFact | undefined): BetaWithheldReason[] {
  const { beta } = timed;
  const reasons: BetaWithheldReason[] = [];
  if (!passesClimbFilter(climb)) {
    reasons.push('climb');
  }
  if (beta.createdByUserId === null) {
    reasons.push('unattributed');
  } else if (!isNotSelf(beta.createdByUserId, climb?.setterId ?? null)) {
    reasons.push('setter');
  }
  if (!isBetaVisible(beta)) {
    reasons.push('only_me');
  }
  if (!beta.verified) {
    reasons.push('unverified');
  }
  if (timed.at === null) {
    reasons.push('no_time');
  }
  return reasons;
}

function compareTimed(left: TimedBeta, right: TimedBeta): number {
  return compareBetaOrder(
    { ...left.beta, epochMicros: left.epochMicros },
    { ...right.beta, epochMicros: right.epochMicros },
  );
}

/** Each video's winning copy by beta source id: the earliest competing copy in beta order, as the planner awards. */
function winningCopies(betas: readonly BetaFact[]): Map<string, BetaFact> {
  const winners = new Map<string, BetaFact>();
  const competing = betas
    .filter(isCompetingBeta)
    .map((beta) => ({ beta, epochMicros: parseBetaTimestamp(beta.createdAt)?.epochMicros ?? null, at: null }))
    .sort(compareTimed);
  for (const { beta } of competing) {
    const sourceId =
      beta.videoIdentity === null ? null : betaSourceId(beta.boardType, beta.canonicalClimbUuid, beta.videoIdentity);
    if (sourceId !== null && !winners.has(sourceId)) {
      winners.set(sourceId, beta);
    }
  }
  return winners;
}

/** The model's order: the stored text, then the link (`users.sql:154`). */
function compareStoredText(left: BetaFact, right: BetaFact): number {
  return compareKeys(left.createdAt ?? '', right.createdAt ?? '') || compareKeys(left.link, right.link);
}

export function createDeviationAccumulator() {
  const followersOnlyPoints = emptyCategoryPoints();
  const privateProfilePoints = emptyCategoryPoints();
  const climbedWeekDiffers = { rows: 0, points: 0 };
  const scarcityFlips = { awardOnly: 0, currentOnly: 0 };
  const wantedFlips = { serverOnly: 0, climbedOnly: 0 };
  const dedupWithheld: Record<BetaWithheldReason, number> = {
    climb: 0,
    unattributed: 0,
    setter: 0,
    only_me: 0,
    unverified: 0,
    no_time: 0,
  };
  let onlyMeBetaWithheld = 0;
  let unverifiedWithheld = 0;
  let betaOrderDisagreements = 0;
  const betaClimbsSeen = new Set<string>();
  const fanOutByClimb = new Map<string, number>();
  const managedTicks = new Map<string, TickFact>();

  /** Each climb's betas once, however many pages read them: dedup, D5, D6 and the verification count. */
  function addBetaClimbs(betas: readonly BetaFact[], climbs: ReadonlyMap<string, ClimbFact>): void {
    const byClimb = new Map<string, TimedBeta[]>();
    for (const beta of betas) {
      const climbKey = climbSourceId(beta.boardType, beta.canonicalClimbUuid);
      const timestamp = parseBetaTimestamp(beta.createdAt);
      const timed = { beta, epochMicros: timestamp?.epochMicros ?? null, at: timestamp?.at ?? null };
      pushTo(byClimb, climbKey, timed);
    }
    for (const [climbKey, climbBetas] of byClimb) {
      if (betaClimbsSeen.has(climbKey)) {
        continue;
      }
      betaClimbsSeen.add(climbKey);
      const climb = climbs.get(climbKey);
      const competing = climbBetas.filter((timed) => isCompetingBeta(timed.beta)).sort(compareTimed);
      const winners = new Map<string, TimedBeta>();
      for (const timed of competing) {
        const identity = timed.beta.videoIdentity;
        if (identity === null) {
          continue;
        }
        const winner = winners.get(identity);
        if (!winner) {
          winners.set(identity, timed);
          const reasons = betaWithheldReasons(timed, climb);
          onlyMeBetaWithheld += reasons.length === 1 && reasons[0] === 'only_me' ? 1 : 0;
          unverifiedWithheld += reasons.length === 1 && reasons[0] === 'unverified' ? 1 : 0;
          continue;
        }
        const winnerReasons = betaWithheldReasons(winner, climb);
        if (winnerReasons.length > 0 && betaWithheldReasons(timed, climb).length === 0) {
          dedupWithheld[winnerReasons[0]] += 1;
        }
      }
      const dated = competing.filter((timed) => timed.epochMicros !== null);
      for (let leftIndex = 0; leftIndex < dated.length; leftIndex++) {
        for (let rightIndex = leftIndex + 1; rightIndex < dated.length; rightIndex++) {
          // Parsed order puts the left row first; the model's text order may not.
          betaOrderDisagreements += compareStoredText(dated[leftIndex].beta, dated[rightIndex].beta) > 0 ? 1 : 0;
        }
      }
    }
  }

  function addPage(page: DeviationPage): void {
    const ticks = [...page.ticks.values()];
    const ticksByClimbAngle = new Map<string, TickFact[]>();
    const ticksByClimb = new Map<string, TickFact[]>();
    for (const tick of ticks) {
      pushTo(ticksByClimbAngle, tickClimbAngleKey(tick), tick);
      pushTo(ticksByClimb, tickClimbKey(tick), tick);
    }
    const scarceRows = new Set(page.desired.map((row) => `${row.userId}\u0000${row.kind}\u0000${row.sourceId}`));
    const betaBySource = winningCopies(page.betas);

    for (const row of page.desired) {
      const tick = row.tickUuid === null ? undefined : page.ticks.get(row.tickUuid);
      const winningCopy = row.kind.startsWith('help_beta_') ? betaBySource.get(row.sourceId) : undefined;
      const beta = winningCopy?.createdByUserId === row.userId ? winningCopy : undefined;
      if (tick?.audience === 'followers' || beta?.audience === 'followers') {
        followersOnlyPoints[row.category] += row.points;
      }
      if (page.privateProfiles.has(row.userId)) {
        privateProfilePoints[row.category] += row.points;
      }
      const binnedBy =
        isRatingFieldKind(row.kind) || row.kind.endsWith('_scarce') ? opportunityOf(row, ticksByClimbAngle) : tick;
      if (binnedBy && isIsoWeek(row.bucket) && !beta && isoWeek(binnedBy.climbedAt) !== row.bucket) {
        climbedWeekDiffers.rows += 1;
        climbedWeekDiffers.points += row.points;
      }
      if (isRatingFieldKind(row.kind)) {
        const dimension = RATING_DIMENSIONS[row.kind];
        const paidScarce = scarceRows.has(`${row.userId}\u0000${dimension.scarceKind}\u0000${row.sourceId}`);
        const climbKey =
          row.boardType !== null && row.climbUuid !== null ? climbSourceId(row.boardType, row.climbUuid) : '';
        const setterId = page.climbs.get(climbKey)?.setterId ?? null;
        const currentRaters = new Set(
          (ticksByClimbAngle.get(row.sourceId) ?? [])
            .filter(
              (rated) =>
                rated.origin === 'native' &&
                isSend(rated) &&
                rated.audience === 'public' &&
                dimension.hasOpinion(rated) &&
                isNotSelf(rated.userId, setterId),
            )
            .map((rated) => rated.userId),
        );
        const currentScarce = currentRaters.size < RATING_SCARCE_BELOW;
        scarcityFlips.awardOnly += paidScarce && !currentScarce ? 1 : 0;
        scarcityFlips.currentOnly += !paidScarce && currentScarce ? 1 : 0;
      }
      if (beta && (row.kind === 'help_beta_first' || row.kind === 'help_beta_wanted')) {
        const at = parseBetaTimestamp(beta.createdAt)?.at;
        const climbTicks = ticksByClimb.get(climbSourceId(beta.boardType, beta.canonicalClimbUuid)) ?? [];
        const setterId = page.climbs.get(climbSourceId(beta.boardType, beta.canonicalClimbUuid))?.setterId ?? null;
        if (at) {
          const byClimbedAt = climbTicks.map((climbTick) => ({ ...climbTick, createdAt: climbTick.climbedAt }));
          const wantedByClimbedAt = sendersBefore(at, beta.angle, byClimbedAt, setterId) >= BETA_WANTED_MIN_SENDERS;
          const wantedHere = row.kind === 'help_beta_wanted';
          wantedFlips.serverOnly += wantedHere && !wantedByClimbedAt ? 1 : 0;
          wantedFlips.climbedOnly += !wantedHere && wantedByClimbedAt ? 1 : 0;
        }
      }
    }

    addBetaClimbs(page.betas, page.climbs);
    const pageUsers = new Set(page.pageUserIds);
    addFanOut(ticks, pageUsers);
    for (const tick of ticks) {
      if (pageUsers.has(tick.userId) && tick.opinionManaged && isCountedSend(tick)) {
        managedTicks.set(tick.tickUuid, tick);
      }
    }
  }

  /** Distinct (climber, ISO week) pairs per canonical climb, from the page's own climbers' facts only. */
  function addFanOut(ticks: readonly TickFact[], pageUsers: ReadonlySet<string>): void {
    const pairs = new Map<string, Set<string>>();
    for (const tick of ticks) {
      if (tick.origin !== 'native' || !pageUsers.has(tick.userId)) {
        continue;
      }
      const climbKey = tickClimbKey(tick);
      const climbPairs = pairs.get(climbKey) ?? new Set<string>();
      climbPairs.add(`${tick.userId}\u0000${isoWeek(tick.createdAt)}`);
      pairs.set(climbKey, climbPairs);
    }
    for (const [climbKey, climbPairs] of pairs) {
      fanOutByClimb.set(climbKey, (fanOutByClimb.get(climbKey) ?? 0) + climbPairs.size);
    }
  }

  function finish(): DeviationReport {
    const fanOuts = [...fanOutByClimb.values()];
    return {
      followersOnlyPoints,
      privateProfilePoints,
      climbedWeekDiffers,
      scarcityFlips,
      onlyMeBetaWithheld,
      betaOrderDisagreements,
      wantedFlips,
      dedupWithheld,
      unverifiedWithheld,
      managedOpinionWithheld: {
        ticks: managedTicks.size,
        quality: [...managedTicks.values()].filter((tick) => tick.quality !== null).length,
        grade: [...managedTicks.values()].filter((tick) => tick.difficulty !== null).length,
      },
      climbStateFanOut: {
        worstClimb: fanOuts.reduce((worst, pairs) => Math.max(worst, pairs), 0),
        climbsOverOnePage: fanOuts.filter((pairs) => pairs > CLIMB_STATE_PAGE_KEYS).length,
      },
      notMeasured: {
        D3: 'capped weeks whose kept set differs: needs a replan binned by climbed_at',
        D8: 'referral slots under each activation definition: no referral planner until PR 8',
        D9: 'inviters with hidden referral points: no referral planner until PR 8',
        D11: 'NaN catalogue fallbacks: the grade reader drops them before planning',
        referralSlots: 'no referral planner until PR 8',
        gradeBucketChurn: 'needs two replica days: compare the first-send grade bonuses of two dry runs',
      },
    };
  }

  return { addPage, finish };
}

/** A rating row's bundle opportunity: the rater's earliest counted send at the climb-angle, in pick order. */
function opportunityOf(row: DesiredRow, ticksByClimbAngle: ReadonlyMap<string, readonly TickFact[]>) {
  return (ticksByClimbAngle.get(row.sourceId) ?? [])
    .filter((tick) => tick.userId === row.userId && isCountedSend(tick))
    .sort(comparePickOrder)[0];
}
