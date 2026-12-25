/**
 * Where a rebuild and its dry run read ticks from (#8409,
 * `science-alignment.md` 8, PR 5):
 *
 * - `facts`: `contribution_tick_facts` and `contribution_send_blockers`, the
 *   worker's copies (fact-reader.ts). The rebuild's plan phase reads them.
 * - `ticks`: `boardsesh_ticks` itself, through the filters the copies are made
 *   with (fact-selection.ts). The dry run reads it on the read-only standby,
 *   where the copies may be empty or partial and can't be written.
 *
 * The live reader keeps the fact reader's other reads (climbs, accounts,
 * vetoes) and replaces its tick reads. It never filters on the resolved
 * canonical climb in SQL, which no index serves: it lists each canonical
 * climb's members (`climbMembers`), reads the ticks on them through
 * `boardsesh_ticks_climb_idx`, resolves each row's canonical climb and keeps
 * exact matches, as the blocker sync does (send-blockers.ts). Per-climber
 * reads go through `boardsesh_ticks_user_board_idx`.
 *
 * Both readers come wrapped for planning a climber whole (`planningReader`):
 * the closures ask for one climber's weeks, and a rebuild wants every week,
 * so a climber's ticks are read once by climber instead of as one range per
 * week, and a setter's climbs are every climb they authored.
 */
import { and, eq, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { boardClimbs, boardseshTicks, contentPrivacy, contributionTickFacts } from '@boardsesh/db/schema';
import { isoWeek, type TickFact } from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { canonicalClimbsOf, climbMembers } from './canonical-climb';
import { uniqueRefs } from './closures';
import {
  canonicalRefOf,
  climbAngleKeyOf,
  climberClimbKeyOf,
  climbKeyOf,
  createFactReader,
  unique,
  type ClimbAngleRef,
  type ClimberClimbRef,
  type ClimbRef,
  type FactReader,
  type UserWeekRef,
} from './fact-reader';
import {
  contributionFactFilter,
  ownedAudience,
  sendBlockerFilter,
  tickCanonicalClimb,
  tickClimbJoin,
  tickInstant,
} from './fact-selection';

export type TickSourceName = 'facts' | 'ticks';

const ticks = boardseshTicks;
const liveTickPrivacy = alias(contentPrivacy, 'contribution_live_tick_privacy');

/** The columns a fact and a blocker share, each tick's canonical climb resolved. */
function sharedColumns() {
  return {
    tickId: sql<number>`${ticks.id}`.mapWith(Number),
    tickUuid: ticks.uuid,
    userId: ticks.userId,
    boardType: ticks.boardType,
    climbUuid: ticks.climbUuid,
    canonicalClimbUuid: tickCanonicalClimb(),
    angle: ticks.angle,
    status: ticks.status,
    createdAt: tickInstant(ticks.createdAt).mapWith(contributionTickFacts.createdAt),
    climbedAt: tickInstant(ticks.climbedAt).mapWith(contributionTickFacts.climbedAt),
  };
}

/** A setter's climbs that are their own canonical climb: every climb a setting row can sit on. */
export async function authoredClimbsOf(transaction: FeedTransaction, setterIds: readonly string[]) {
  if (setterIds.length === 0) {
    return [];
  }
  const authored = await transaction
    .select({ boardType: boardClimbs.boardType, climbUuid: boardClimbs.uuid, setterId: boardClimbs.userId })
    .from(boardClimbs)
    .where(inArray(boardClimbs.userId, unique(setterIds)));
  const canonical = await canonicalClimbsOf(transaction, authored);
  return authored.filter((climb) => canonical.get(climbKeyOf(climb)) === climb.climbUuid);
}

/** The ticks among these logged (server time) in one of the climbers' wanted weeks. */
function inWeeks(refs: readonly UserWeekRef[], climberTicks: readonly TickFact[]): TickFact[] {
  const wanted = new Set(refs.map((ref) => `${ref.userId}\u0000${ref.week}`));
  return climberTicks.filter((tick) => wanted.has(`${tick.userId}\u0000${isoWeek(tick.createdAt)}`));
}

/** The fact reader over `boardsesh_ticks`, for the dry run. */
export function liveTickReader(transaction: FeedTransaction): FactReader {
  async function readFacts(where: SQL | undefined): Promise<TickFact[]> {
    const rows = await transaction
      .select({
        ...sharedColumns(),
        layoutId: boardClimbs.layoutId,
        boardId: ticks.reportingBoardId,
        gymId: ticks.reportingGymId,
        quality: ticks.quality,
        difficulty: ticks.difficulty,
        opinionManaged: ticks.opinionManaged,
        privacyOwnerId: liveTickPrivacy.ownerId,
        audience: liveTickPrivacy.audience,
      })
      .from(ticks)
      .leftJoin(boardClimbs, tickClimbJoin())
      .leftJoin(liveTickPrivacy, and(eq(liveTickPrivacy.entityType, 'tick'), eq(liveTickPrivacy.entityId, ticks.uuid)))
      .where(and(contributionFactFilter(), where));
    return rows.map(({ privacyOwnerId, audience, ...tick }) => ({
      ...tick,
      origin: 'native',
      audience: ownedAudience(privacyOwnerId, audience, tick.userId),
    }));
  }

  /** Imported sends as blockers; they never earn, so their place, opinions and audience are never read. */
  async function readBlockers(where: SQL | undefined): Promise<TickFact[]> {
    const rows = await transaction
      .select({ ...sharedColumns(), origin: ticks.origin })
      .from(ticks)
      .where(and(sendBlockerFilter(), where));
    return rows.map((row) => ({
      ...row,
      layoutId: null,
      boardId: null,
      gymId: null,
      quality: null,
      difficulty: null,
      opinionManaged: false,
      audience: 'public',
    }));
  }

  /** Ticks on any member of the canonical climbs, kept only where they resolve to one of them. */
  async function onClimbs(
    read: (where: SQL | undefined) => Promise<TickFact[]>,
    refs: readonly ClimbRef[],
    where?: SQL,
  ): Promise<TickFact[]> {
    if (refs.length === 0) {
      return [];
    }
    const members = await climbMembers(transaction, uniqueRefs(refs, climbKeyOf));
    const wanted = new Set(refs.map(climbKeyOf));
    const rows = await read(
      and(
        inArray(ticks.boardType, unique(refs.map((ref) => ref.boardType))),
        inArray(ticks.climbUuid, unique([...members.values()].flat())),
        where,
      ),
    );
    return rows.filter((tick) => wanted.has(climbKeyOf(canonicalRefOf(tick))));
  }

  async function ofClimbers(read: (where: SQL | undefined) => Promise<TickFact[]>, refs: readonly ClimberClimbRef[]) {
    const wanted = new Set(refs.map(climberClimbKeyOf));
    const rows = await onClimbs(read, refs, inArray(ticks.userId, unique(refs.map((ref) => ref.userId))));
    return rows.filter((tick) => wanted.has(climberClimbKeyOf({ ...canonicalRefOf(tick), userId: tick.userId })));
  }

  async function ticksOfUsers(userIds: readonly string[]): Promise<TickFact[]> {
    return userIds.length === 0 ? [] : readFacts(inArray(ticks.userId, unique(userIds)));
  }

  async function ticksOnClimbs(refs: readonly ClimbRef[]): Promise<TickFact[]> {
    return onClimbs(readFacts, refs);
  }

  return {
    ...createFactReader(transaction),
    ticksOfUsers,
    ticksOnClimbs,
    ticksOfClimbers: (refs) => ofClimbers(readFacts, refs),
    async ticksOnClimbPage(ref, afterTickUuid, limit) {
      // Byte order, as the facts walk pages (fact-selection.ts `inUuidOrder`).
      const climbTicks = await ticksOnClimbs([ref]);
      return climbTicks
        .filter((tick) => afterTickUuid === null || tick.tickUuid > afterTickUuid)
        .sort((left, right) => (left.tickUuid < right.tickUuid ? -1 : 1))
        .slice(0, limit);
    },
    async ratedTicksAtClimbAngles(refs: readonly ClimbAngleRef[]) {
      const wanted = new Set(refs.map(climbAngleKeyOf));
      const rated = await onClimbs(
        readFacts,
        refs,
        and(
          inArray(ticks.angle, unique(refs.map((ref) => ref.angle))),
          or(isNotNull(ticks.quality), isNotNull(ticks.difficulty)),
        ),
      );
      return rated.filter((tick) => wanted.has(climbAngleKeyOf({ ...canonicalRefOf(tick), angle: tick.angle })));
    },
    ticksInUserWeeks: async (refs) => inWeeks(refs, await ticksOfUsers(unique(refs.map((ref) => ref.userId)))),
    ticksByUuid: async (tickUuids) => (tickUuids.length === 0 ? [] : readFacts(inArray(ticks.uuid, unique(tickUuids)))),
    blockersOfClimbers: (refs) => ofClimbers(readBlockers, refs),
    blockersOnClimbs: (refs) => onClimbs(readBlockers, refs),
    authoredClimbsInWeeks: (refs) => authoredClimbsOf(transaction, unique(refs.map((ref) => ref.userId))),
  };
}

/**
 * A reader for planning climbers whole: each climber's weeks are read as all
 * their ticks, and a setter's climbs as all they authored. A closure may then
 * hold more than its buckets need; the planner's scope drops what it would
 * produce outside them, so the rows are the same.
 */
export function planningReader(transaction: FeedTransaction, source: TickSourceName): FactReader {
  const base = source === 'facts' ? createFactReader(transaction) : liveTickReader(transaction);
  return {
    ...base,
    ticksInUserWeeks: async (refs) => inWeeks(refs, await base.ticksOfUsers(unique(refs.map((ref) => ref.userId)))),
    authoredClimbsInWeeks: (refs) => authoredClimbsOf(transaction, unique(refs.map((ref) => ref.userId))),
  };
}
