import { and, eq, exists, isNotNull, like, sql } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { auroraWallSources, kilterWallSources, locationSyncGymSources, userBoards } from '@boardsesh/db/schema';
import { AURORA_BOARDS, SYSTEM_BOARD_OWNER_ID } from '@boardsesh/shared-schema';
import type { BoardSetupSourceCode } from '@boardsesh/gym-finder';

/**
 * Where a board's setup (layout, size, sets, angle) came from, decided from the
 * board row and the sync provenance tables with joins only. The gym map
 * snapshot and `UserBoard.setupSource` both read it, so the two can never
 * disagree. See docs/data/gym-map-snapshot.md for what each source promises.
 */

/** Aurora boards whose gyms the authenticated wall crawl reads (docs/data/aurora-location-sync.md). Kilter has its own importer. */
const CRAWLED_BOARD_TYPES: ReadonlySet<string> = new Set(AURORA_BOARDS.filter((boardType) => boardType !== 'kilter'));

/** The facts {@link classifyBoardSetupSource} needs. Select them with {@link boardSetupSourceColumns}. */
export type BoardSetupSourceFacts = {
  boardType: string;
  ownerId: string;
  /** A `kilter_wall_sources` row points at this board. */
  hasKilterSource: boolean;
  /** A listed `aurora_wall_sources` row of the same board type points at this board. */
  hasAuroraWallSource: boolean;
  /** The board's gym has a source alias for this board type whose walls the crawl has read. */
  gymWallsCrawled: boolean;
};

/**
 * Correlated EXISTS columns over `user_boards`, one row per board. Each probe
 * hits an index: `kilter_wall_sources_board_idx`, `aurora_wall_sources_board_idx`
 * and `location_sync_gym_sources_gym_idx`.
 */
export function boardSetupSourceColumns() {
  const subquery = new QueryBuilder();
  return {
    boardType: userBoards.boardType,
    ownerId: userBoards.ownerId,
    hasKilterSource: sql<boolean>`${exists(
      subquery
        .select({ one: sql`1` })
        .from(kilterWallSources)
        .where(eq(kilterWallSources.sourceBoardUuid, userBoards.uuid)),
    )}`,
    hasAuroraWallSource: sql<boolean>`${exists(
      subquery
        .select({ one: sql`1` })
        .from(auroraWallSources)
        .where(
          and(
            eq(auroraWallSources.sourceBoardUuid, userBoards.uuid),
            eq(auroraWallSources.boardType, userBoards.boardType),
            eq(auroraWallSources.isListed, true),
          ),
        ),
    )}`,
    // Aurora gym source keys are `{board}:{pin id}` (one alias per provider), so
    // the prefix ties the crawl stamp to the provider this board came from.
    gymWallsCrawled: sql<boolean>`${exists(
      subquery
        .select({ one: sql`1` })
        .from(locationSyncGymSources)
        .where(
          and(
            eq(locationSyncGymSources.gymId, userBoards.gymId),
            isNotNull(locationSyncGymSources.wallsCrawledAt),
            like(locationSyncGymSources.sourceKey, sql`${userBoards.boardType} || ':%'`),
          ),
        ),
    )}`,
  };
}

/**
 * - `k`: a Kilter wall import names this exact board.
 * - `m` / `o` for MoonBoard: the daily sync's rows are synthetic, so only a board
 *   a person set up counts as theirs.
 * - `a`: a listed Aurora wall source names the board, or a synced board sits on
 *   a gym whose walls the crawl has read for that board type.
 * - `o`: a person set it up on Boardsesh and no wall source names it.
 * - `d`: a synced board nobody has read: the hourly pin sync's default config.
 */
export function classifyBoardSetupSource(facts: BoardSetupSourceFacts): BoardSetupSourceCode {
  if (facts.hasKilterSource) {
    return 'k';
  }
  const synced = facts.ownerId === SYSTEM_BOARD_OWNER_ID;
  if (facts.boardType === 'moonboard') {
    return synced ? 'm' : 'o';
  }
  if (facts.hasAuroraWallSource) {
    return 'a';
  }
  if (!synced) {
    return 'o';
  }
  return CRAWLED_BOARD_TYPES.has(facts.boardType) && facts.gymWallsCrawled ? 'a' : 'd';
}
