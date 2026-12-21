import { and, eq, exists, isNotNull, like, sql } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { auroraWallSources, kilterWallSources, locationSyncGymSources, userBoards } from '@boardsesh/db/schema';
import { resolveDefaultAuroraLocationConfig } from '@boardsesh/location-sync';
import { AURORA_BOARDS, SYSTEM_BOARD_OWNER_ID, type AuroraBoardName } from '@boardsesh/shared-schema';
import type { BoardSetupSourceCode } from '@boardsesh/gym-finder';

/**
 * Where a board's setup (layout, size, sets, angle) came from, decided from the
 * board row and the sync provenance tables with joins only. The gym map
 * snapshot and `UserBoard.setupSource` both read it, so the two can never
 * disagree. See docs/data/gym-map-snapshot.md for what each source promises.
 */

/** Aurora boards whose gyms the authenticated wall crawl reads (docs/data/aurora-location-sync.md). Kilter has its own importer. */
type CrawledBoardType = Exclude<AuroraBoardName, 'kilter'>;

const CRAWLED_BOARD_TYPES: readonly string[] = AURORA_BOARDS.filter((boardType) => boardType !== 'kilter');

function isCrawledBoardType(boardType: string): boardType is CrawledBoardType {
  return CRAWLED_BOARD_TYPES.includes(boardType);
}

/** The facts {@link classifyBoardSetupSource} needs. Select them with {@link boardSetupSourceColumns}. */
export type BoardSetupSourceFacts = {
  boardType: string;
  ownerId: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  isAngleAdjustable: boolean;
  /** A `kilter_wall_sources` row points at this board. */
  hasKilterSource: boolean;
  /** A listed `aurora_wall_sources` row of the same board type points at this board. */
  hasAuroraWallSource: boolean;
  /** The board's gym has a source alias for this board type whose walls the crawl has read. */
  gymWallsCrawled: boolean;
};

/**
 * The board's setup plus correlated EXISTS columns over `user_boards`, one row
 * per board. Each probe hits an index: `kilter_wall_sources_board_idx`,
 * `aurora_wall_sources_board_idx` and `location_sync_gym_sources_gym_idx`.
 */
export function boardSetupSourceColumns() {
  const subquery = new QueryBuilder();
  return {
    boardType: userBoards.boardType,
    ownerId: userBoards.ownerId,
    layoutId: userBoards.layoutId,
    sizeId: userBoards.sizeId,
    setIds: userBoards.setIds,
    angle: userBoards.angle,
    isAngleAdjustable: userBoards.isAngleAdjustable,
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

type BoardSetup = Pick<BoardSetupSourceFacts, 'layoutId' | 'sizeId' | 'setIds' | 'angle' | 'isAngleAdjustable'>;

/** A setup as one comparable string; set ids sorted, so `13,12` matches `12,13`. */
function setupKey(setup: BoardSetup): string {
  const setIds = setup.setIds
    .split(',')
    .map((setId) => Number(setId.trim()))
    .sort((left, right) => left - right)
    .join(',');
  return [setup.layoutId, setup.sizeId, setIds, setup.angle, setup.isAngleAdjustable].join('|');
}

const pinSyncDefaultKeys = new Map<CrawledBoardType, string | null>();

/** The hourly pin sync's guessed setup for this board type as a {@link setupKey}; null when it has none. */
function pinSyncDefaultKey(boardType: CrawledBoardType): string | null {
  if (!pinSyncDefaultKeys.has(boardType)) {
    const defaultSetup = resolveDefaultAuroraLocationConfig(boardType);
    pinSyncDefaultKeys.set(boardType, defaultSetup ? setupKey(defaultSetup) : null);
  }
  return pinSyncDefaultKeys.get(boardType) ?? null;
}

/**
 * A synced board at a crawled gym whose setup is no longer the pin sync's
 * guess, so the crawl changed it. A crawled setup that happens to equal the
 * guess cannot be told apart from it and stays unconfirmed: understated, never
 * overstated, until the crawl records per-board provenance.
 */
function crawlChangedSetup(facts: BoardSetupSourceFacts): boolean {
  if (!facts.gymWallsCrawled || !isCrawledBoardType(facts.boardType)) {
    return false;
  }
  const defaultKey = pinSyncDefaultKey(facts.boardType);
  return defaultKey !== null && defaultKey !== setupKey(facts);
}

/**
 * - `k`: a Kilter wall import names this exact board.
 * - `m` / `o` for MoonBoard: the daily sync's rows are synthetic, so only a board
 *   a person set up counts as theirs.
 * - `a`: a listed Aurora wall source names the board, or the gym's walls were
 *   crawled for this board type and the setup is no longer the pin sync's
 *   guess. A crawl stamp alone is not enough: a crawl that found no listed
 *   wall leaves the guessed board in place.
 * - `o`: a person set it up on Boardsesh and no wall source names it.
 * - `d`: any other synced board, on the pin sync's guess as far as we can tell.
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
  return crawlChangedSetup(facts) ? 'a' : 'd';
}
