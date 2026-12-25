/**
 * Reads the facts the contribution planners take (`@boardsesh/contribution-points`)
 * from Postgres, one narrow query at a time, inside the worker's page
 * transaction. Which facts each planner needs is decided in closures.ts; this
 * file only knows how to read them. Beta rows are read in beta-reader.ts and
 * current grades in grade-reader.ts.
 *
 * Every climb here is the canonical climb: the facts and blockers store it
 * (`canonical_climb_uuid`), and every ref a caller passes names it. Every time
 * comes back as an instant: both tables store timestamptz.
 */
import { and, eq, gte, inArray, isNotNull, lt, or, type SQL } from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  boardClimbs,
  boardseshTicks,
  contentPrivacy,
  contributionOverrides,
  contributionSendBlockers,
  contributionTickFacts,
  users,
} from '@boardsesh/db/schema';
import {
  climbAngleSourceId,
  climbSourceId,
  DAY_MS,
  isContributionKind,
  isoWeekStart,
  type ClimbFact,
  type ContributionOverride,
  type TickFact,
} from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { afterUuid, inUuidOrder, ownedAudience, tickInstant } from './fact-selection';

export type ClimbRef = { boardType: string; climbUuid: string };
export type ClimbAngleRef = ClimbRef & { angle: number };
/** One climber's history on one canonical climb. */
export type ClimberClimbRef = ClimbRef & { userId: string };
/** One earner's bucket: an ISO week. */
export type UserWeekRef = { userId: string; week: string };

const facts = contributionTickFacts;
const blockers = contributionSendBlockers;
const tickPrivacy = alias(contentPrivacy, 'contribution_tick_privacy');

export function unique<Value>(values: Iterable<Value>): Value[] {
  return [...new Set(values)];
}

export function climbKeyOf(ref: ClimbRef): string {
  return climbSourceId(ref.boardType, ref.climbUuid);
}

export function climbAngleKeyOf(ref: ClimbAngleRef): string {
  return climbAngleSourceId(ref.boardType, ref.climbUuid, ref.angle);
}

export function climberClimbKeyOf(ref: ClimberClimbRef): string {
  return `${ref.userId}\u0000${climbKeyOf(ref)}`;
}

/** A fact or blocker's canonical climb as a ref. */
export function canonicalRefOf(tick: Pick<TickFact, 'boardType' | 'canonicalClimbUuid'>): ClimbRef {
  return { boardType: tick.boardType, climbUuid: tick.canonicalClimbUuid };
}

/** Monday 00:00 UTC to the next Monday, the range of an ISO week. */
export function weekRange(week: string): { start: Date; end: Date } {
  const start = isoWeekStart(week);
  return { start, end: new Date(start.getTime() + 7 * DAY_MS) };
}

/** Board type and climb are matched separately for the index; callers then keep exact matches. */
function onCanonicalClimbs(
  columns: { boardType: AnyPgColumn; canonicalClimbUuid: AnyPgColumn },
  refs: readonly ClimbRef[],
): SQL | undefined {
  return and(
    inArray(columns.boardType, unique(refs.map((ref) => ref.boardType))),
    inArray(columns.canonicalClimbUuid, unique(refs.map((ref) => ref.climbUuid))),
  );
}

export function createFactReader(transaction: FeedTransaction) {
  const climbCache = new Map<string, ClimbFact | null>();
  let overrideCache: ContributionOverride[] | null = null;

  /** With `limit`, the first rows by tick uuid: a page of a paged read. */
  async function readTicks(where: SQL | undefined, limit?: number): Promise<TickFact[]> {
    const query = transaction
      .select({
        tickId: facts.tickId,
        tickUuid: facts.tickUuid,
        userId: facts.userId,
        boardType: facts.boardType,
        climbUuid: facts.climbUuid,
        canonicalClimbUuid: facts.canonicalClimbUuid,
        layoutId: facts.layoutId,
        boardId: facts.boardId,
        gymId: facts.gymId,
        angle: facts.angle,
        status: facts.status,
        quality: facts.quality,
        difficulty: facts.difficulty,
        opinionManaged: facts.opinionManaged,
        createdAt: facts.createdAt,
        climbedAt: facts.climbedAt,
        privacyOwnerId: tickPrivacy.ownerId,
        audience: tickPrivacy.audience,
      })
      .from(facts)
      .leftJoin(tickPrivacy, and(eq(tickPrivacy.entityType, 'tick'), eq(tickPrivacy.entityId, facts.tickUuid)))
      .where(where)
      .$dynamic();
    const rows = limit === undefined ? await query : await query.orderBy(inUuidOrder(facts.tickUuid)).limit(limit);
    return rows.map(({ privacyOwnerId, audience, ...tick }) => ({
      ...tick,
      origin: 'native',
      audience: ownedAudience(privacyOwnerId, audience, tick.userId),
    }));
  }

  /** Native facts of these climbers on these canonical climbs, any angle and status. */
  async function ticksOfClimbers(refs: readonly ClimberClimbRef[]): Promise<TickFact[]> {
    if (refs.length === 0) {
      return [];
    }
    const wanted = new Set(refs.map(climberClimbKeyOf));
    const ticks = await readTicks(
      and(inArray(facts.userId, unique(refs.map((ref) => ref.userId))), onCanonicalClimbs(facts, refs)),
    );
    return ticks.filter((tick) => wanted.has(climberClimbKeyOf({ ...canonicalRefOf(tick), userId: tick.userId })));
  }

  /** Every native fact on these canonical climbs. */
  async function ticksOnClimbs(refs: readonly ClimbRef[]): Promise<TickFact[]> {
    if (refs.length === 0) {
      return [];
    }
    const wanted = new Set(refs.map(climbKeyOf));
    const ticks = await readTicks(onCanonicalClimbs(facts, refs));
    return ticks.filter((tick) => wanted.has(climbKeyOf(canonicalRefOf(tick))));
  }

  /** One page of the facts on a canonical climb, after a tick uuid: a `climb_state` expansion reads them in pages. */
  async function ticksOnClimbPage(ref: ClimbRef, afterTickUuid: string | null, limit: number): Promise<TickFact[]> {
    return readTicks(
      and(
        eq(facts.boardType, ref.boardType),
        eq(facts.canonicalClimbUuid, ref.climbUuid),
        afterUuid(facts.tickUuid, afterTickUuid),
      ),
      limit,
    );
  }

  /** Rated facts (a quality or a grade opinion) at the climb-angles: what scarcity counts. */
  async function ratedTicksAtClimbAngles(refs: readonly ClimbAngleRef[]): Promise<TickFact[]> {
    if (refs.length === 0) {
      return [];
    }
    const wanted = new Set(refs.map(climbAngleKeyOf));
    const ticks = await readTicks(
      and(
        onCanonicalClimbs(facts, refs),
        inArray(facts.angle, unique(refs.map((ref) => ref.angle))),
        or(isNotNull(facts.quality), isNotNull(facts.difficulty)),
      ),
    );
    return ticks.filter((tick) => wanted.has(climbAngleKeyOf({ ...canonicalRefOf(tick), angle: tick.angle })));
  }

  /** Each climber's facts logged (server time) in the given ISO weeks. */
  async function ticksInUserWeeks(refs: readonly UserWeekRef[]): Promise<TickFact[]> {
    if (refs.length === 0) {
      return [];
    }
    return readTicks(
      or(
        ...refs.map((ref) => {
          const { start, end } = weekRange(ref.week);
          return and(eq(facts.userId, ref.userId), gte(facts.createdAt, start), lt(facts.createdAt, end));
        }),
      ),
    );
  }

  /** Every fact of these climbers: a rebuild plans each climber whole. */
  async function ticksOfUsers(userIds: readonly string[]): Promise<TickFact[]> {
    return userIds.length === 0 ? [] : readTicks(inArray(facts.userId, unique(userIds)));
  }

  async function ticksByUuid(tickUuids: readonly string[]): Promise<TickFact[]> {
    return tickUuids.length === 0 ? [] : readTicks(inArray(facts.tickUuid, unique(tickUuids)));
  }

  /**
   * Stored blockers as ticks, with the import's own origin, status and angle.
   * One whose tick is gone no longer blocks, so the inner join drops it.
   */
  async function readBlockers(where: SQL | undefined): Promise<TickFact[]> {
    const rows = await transaction
      .select({
        tickId: blockers.tickId,
        tickUuid: blockers.tickUuid,
        userId: blockers.userId,
        boardType: blockers.boardType,
        climbUuid: boardseshTicks.climbUuid,
        canonicalClimbUuid: blockers.canonicalClimbUuid,
        angle: boardseshTicks.angle,
        status: boardseshTicks.status,
        origin: boardseshTicks.origin,
        createdAt: tickInstant(boardseshTicks.createdAt).mapWith(facts.createdAt),
        climbedAt: blockers.climbedAt,
      })
      .from(blockers)
      .innerJoin(boardseshTicks, eq(boardseshTicks.uuid, blockers.tickUuid))
      .where(where);
    return rows.map((row) => ({
      ...row,
      layoutId: null,
      boardId: null,
      gymId: null,
      quality: null,
      difficulty: null,
      opinionManaged: false,
      // Blockers never earn, so their audience is never read.
      audience: 'public',
    }));
  }

  async function blockersOfClimbers(refs: readonly ClimberClimbRef[]): Promise<TickFact[]> {
    if (refs.length === 0) {
      return [];
    }
    const wanted = new Set(refs.map(climberClimbKeyOf));
    const rows = await readBlockers(
      and(inArray(blockers.userId, unique(refs.map((ref) => ref.userId))), onCanonicalClimbs(blockers, refs)),
    );
    return rows.filter((tick) => wanted.has(climberClimbKeyOf({ ...canonicalRefOf(tick), userId: tick.userId })));
  }

  async function blockersOnClimbs(refs: readonly ClimbRef[]): Promise<TickFact[]> {
    if (refs.length === 0) {
      return [];
    }
    const wanted = new Set(refs.map(climbKeyOf));
    const rows = await readBlockers(onCanonicalClimbs(blockers, refs));
    return rows.filter((tick) => wanted.has(climbKeyOf(canonicalRefOf(tick))));
  }

  /** Climbs authored by each setter with a fact logged in that setter's week: every climb a setting candidate sits on. */
  async function authoredClimbsInWeeks(refs: readonly UserWeekRef[]): Promise<ClimbRef[]> {
    if (refs.length === 0) {
      return [];
    }
    return transaction
      .selectDistinct({ boardType: facts.boardType, climbUuid: facts.canonicalClimbUuid })
      .from(facts)
      .innerJoin(
        boardClimbs,
        and(eq(boardClimbs.uuid, facts.canonicalClimbUuid), eq(boardClimbs.boardType, facts.boardType)),
      )
      .where(
        or(
          ...refs.map((ref) => {
            const { start, end } = weekRange(ref.week);
            return and(eq(boardClimbs.userId, ref.userId), gte(facts.createdAt, start), lt(facts.createdAt, end));
          }),
        ),
      );
  }

  /** `board_climbs` rows by canonical key, read once per page. A missing climb is absent from the map. */
  async function climbs(refs: Iterable<ClimbRef>): Promise<Map<string, ClimbFact>> {
    const wanted = new Map<string, ClimbRef>();
    for (const ref of refs) {
      wanted.set(climbKeyOf(ref), ref);
    }
    const missing = [...wanted].filter(([key]) => !climbCache.has(key));
    if (missing.length > 0) {
      const rows = await transaction
        .select({
          boardType: boardClimbs.boardType,
          climbUuid: boardClimbs.uuid,
          setterId: boardClimbs.userId,
          isDraft: boardClimbs.isDraft,
          isListed: boardClimbs.isListed,
          isHidden: boardClimbs.isHidden,
        })
        .from(boardClimbs)
        .where(inArray(boardClimbs.uuid, unique(missing.map(([, ref]) => ref.climbUuid))));
      for (const [key] of missing) {
        climbCache.set(key, null);
      }
      for (const climb of rows) {
        if (wanted.has(climbKeyOf(climb))) {
          climbCache.set(climbKeyOf(climb), climb);
        }
      }
    }
    const found = new Map<string, ClimbFact>();
    for (const key of wanted.keys()) {
      const climb = climbCache.get(key);
      if (climb) {
        found.set(key, climb);
      }
    }
    return found;
  }

  /** The accounts among these that still exist. */
  async function liveAccountIds(userIds: Iterable<string>): Promise<Set<string>> {
    const wanted = unique(userIds);
    if (wanted.length === 0) {
      return new Set();
    }
    const rows = await transaction.select({ id: users.id }).from(users).where(inArray(users.id, wanted));
    return new Set(rows.map((row) => row.id));
  }

  /** Every admin veto. The table holds a handful of rows, so one read per page is cheaper than a filter. */
  async function overrides(): Promise<ContributionOverride[]> {
    if (!overrideCache) {
      const rows = await transaction
        .select({
          userId: contributionOverrides.userId,
          kind: contributionOverrides.kind,
          sourceId: contributionOverrides.sourceId,
        })
        .from(contributionOverrides);
      overrideCache = rows.flatMap(({ userId, kind, sourceId }) =>
        isContributionKind(kind) ? [{ userId, kind, sourceId }] : [],
      );
    }
    return overrideCache;
  }

  return {
    ticksOfClimbers,
    ticksOnClimbs,
    ticksOnClimbPage,
    ratedTicksAtClimbAngles,
    ticksInUserWeeks,
    ticksOfUsers,
    ticksByUuid,
    blockersOfClimbers,
    blockersOnClimbs,
    authoredClimbsInWeeks,
    climbs,
    liveAccountIds,
    overrides,
  };
}

export type FactReader = ReturnType<typeof createFactReader>;
