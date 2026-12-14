import { and, asc, eq, inArray, not, or } from 'drizzle-orm';
import {
  STATIC_BOARD_RENDER_NAMES,
  getDefaultRenderBoard,
  resolveRenderBoard,
  supportsStaticBoardRender,
  toBoardName,
  type RenderBoardCandidate,
  type RenderBoardConfig,
} from '@boardsesh/board-config';
import { toFlatFrames, type BoardName } from '@boardsesh/board-constants';
import { isValidFramesString, resolveRenderMirrored } from '@boardsesh/board-render';
import { boardClimbAliases, boardClimbStats, boardClimbs, boardseshTicks, userBoards } from '@boardsesh/db/schema';
import { unavailableCatalogClimbCondition } from '@boardsesh/db/queries';
import { db, type Database } from '../../db/client';
import { fetchOwnerBoards, toTickBoardCandidate } from '../../graphql/resolvers/shared/render-board';
import {
  LOGBOOK_TICK_ID,
  boundLogbookReadTransaction,
  logbookFeedAliasJoin,
  logbookFeedTickColumns,
  logbookVisibleTicksFilter,
  type FeedTransaction,
} from '../logbook-feed';
import { isRenderableConfig, resolveCardGrade } from '../og-family/card-model';
import type { PartnerCardText, PartnerClimbArt, PartnerImagePreset, PartnerRenderSubject } from '../partner-render';

/**
 * From a climber's tick ids to what `partner-render.ts` draws, for the partner
 * image API. A partner asks by tick, never by climb, so the catalogue cannot be
 * walked through it.
 *
 * Which ticks: the ones `GET /v1/logbook/ticks/{id}` serves, by the same id rule
 * and the same lookup (`logbookVisibleTicksFilter`). An unknown id or another
 * climber's tick is `not_found`, never told apart.
 *
 * Which climbs may be drawn, the rule `/api/v1` serves climbs by
 * (packages/web/app/lib/data/queries.ts):
 *   - not a draft, including the climber's own;
 *   - not on a spray wall, or any board with no static render;
 *   - available under the board's supplier-withdrawal and Quantum model-release
 *     rules, after `board_climb_aliases` resolves a merge;
 *   - with holds the renderer can read.
 * Unlisted and community-hidden climbs are drawn, as `/api/v1` serves them.
 * Anything else is `not_renderable`.
 *
 * Where: the tick's angle and mirrored flag; mirrored only where the board
 * mirrors (`resolveRenderMirrored`). The board is `resolveRenderBoard` over the
 * tick's own board and the climber's boards (`fetchOwnerBoards`); MoonBoard
 * takes its one default board.
 *
 * Woods is stricter than the app's thumbnails. The two Woods boards number
 * their holds from their own origins, so a climb drawn on the other size draws
 * different holds, not a crop. `resolveRenderBoard` treats a Woods climb with
 * no `compatible_size_ids` as fitting any size, which is the right guess for a
 * thumbnail but not for an image credited to Boardsesh. Here a Woods climb is
 * drawn only on a size its `compatible_size_ids` names; with none it is
 * `not_renderable`, whatever boards the climber has.
 */

/** Ticks one request may name: the route's bound. */
export const MAX_TICK_IMAGE_IDS = 50;

export type TickImageUnavailable = 'not_found' | 'not_renderable';

/** A tick that can be drawn. */
export type TickImageInputs = PartnerRenderSubject & {
  /** The climb drawn: the tick's climb after catalogue merges. */
  climbUuid: string;
  /** The wall angle the tick was logged at. */
  angle: number;
};

export type TickImageResolution =
  | { tickId: string; inputs: TickImageInputs }
  | { tickId: string; unavailable: TickImageUnavailable };

/** A climb a partner may see drawn. */
export type RenderableClimb = {
  /** After catalogue merges. */
  climbUuid: string;
  boardName: BoardName;
  layoutId: number;
  /** Flat frames, non-empty and readable by the renderer. */
  frames: string;
  /** The card's words at the asked angle, when an angle was given. */
  card: PartnerCardText | null;
};

type DatabaseOption = { database?: Database };

const climbRenderColumns = {
  uuid: boardClimbs.uuid,
  boardType: boardClimbs.boardType,
  layoutId: boardClimbs.layoutId,
  name: boardClimbs.name,
  frames: boardClimbs.frames,
  isDraft: boardClimbs.isDraft,
  compatibleSizeIds: boardClimbs.compatibleSizeIds,
  requiredSetIds: boardClimbs.requiredSetIds,
};

type ClimbRenderRow = {
  uuid: string;
  boardType: string;
  layoutId: number;
  name: string | null;
  frames: string | null;
  isDraft: boolean | null;
  compatibleSizeIds: number[] | null;
  requiredSetIds: number[] | null;
};

type DrawableClimb = { row: ClimbRenderRow; boardName: BoardName; frames: string };

/**
 * The climb half of the rule, shared by the tick path and the URL re-check: the
 * row exists on the expected board, is no draft, sits on a board with a static
 * render (never a spray wall), has holds to draw and, on Woods, names the sizes
 * it fits.
 */
function drawableClimb(row: ClimbRenderRow | undefined, boardType: string): DrawableClimb | null {
  if (!row || row.boardType !== boardType) {
    return null;
  }
  // `/api/v1`'s `is_draft IS NOT TRUE`: a NULL is not a draft.
  if (row.isDraft === true) {
    return null;
  }
  if (row.boardType === 'spray' || !supportsStaticBoardRender(row.boardType)) {
    return null;
  }
  const boardName = toBoardName(row.boardType);
  if (!boardName) {
    return null;
  }
  if (boardName === 'woods' && knownWoodsSizes(row).length === 0) {
    return null;
  }
  const frames = toFlatFrames(row.frames, boardName);
  if (frames === '' || !isValidFramesString(frames)) {
    return null;
  }
  return { row, boardName, frames };
}

/** The Woods sizes a climb is known to fit. Empty means none is known. */
function knownWoodsSizes(row: ClimbRenderRow): readonly number[] {
  return row.compatibleSizeIds ?? [];
}

async function readClimbs(
  executor: FeedTransaction | Database,
  climbUuids: readonly string[],
): Promise<Map<string, ClimbRenderRow>> {
  if (climbUuids.length === 0) {
    return new Map();
  }
  const rows = await executor
    .select(climbRenderColumns)
    .from(boardClimbs)
    .where(and(inArray(boardClimbs.uuid, [...new Set(climbUuids)]), not(unavailableCatalogClimbCondition())));
  return new Map(rows.map((row) => [row.uuid, row]));
}

const statsKey = (boardType: string, climbUuid: string, angle: number) =>
  `${boardType}\u0000${climbUuid}\u0000${angle}`;

/** `board_climb_stats.display_difficulty` for each (board, climb, angle), in one read. */
async function readCommunityDifficulty(
  executor: FeedTransaction | Database,
  wanted: readonly { boardType: string; climbUuid: string; angle: number }[],
): Promise<Map<string, number | null>> {
  const difficulty = new Map<string, number | null>();
  const unique = new Map(wanted.map((entry) => [statsKey(entry.boardType, entry.climbUuid, entry.angle), entry]));
  if (unique.size === 0) {
    return difficulty;
  }
  const rows = await executor
    .select({
      boardType: boardClimbStats.boardType,
      climbUuid: boardClimbStats.climbUuid,
      angle: boardClimbStats.angle,
      displayDifficulty: boardClimbStats.displayDifficulty,
    })
    .from(boardClimbStats)
    .where(
      or(
        ...[...unique.values()].map((entry) =>
          and(
            eq(boardClimbStats.boardType, entry.boardType),
            eq(boardClimbStats.climbUuid, entry.climbUuid),
            eq(boardClimbStats.angle, entry.angle),
          ),
        ),
      ),
    );
  for (const row of rows) {
    difficulty.set(statsKey(row.boardType, row.climbUuid, row.angle), row.displayDifficulty);
  }
  return difficulty;
}

/** The card's words: the climb's name and its community grade at the angle, as the share cards label it. */
function cardText(
  climb: DrawableClimb,
  angle: number,
  communityDifficulty: ReadonlyMap<string, number | null>,
): PartnerCardText {
  const difficulty = communityDifficulty.get(statsKey(climb.row.boardType, climb.row.uuid, angle)) ?? null;
  const grade =
    difficulty === null || !Number.isFinite(difficulty)
      ? null
      : (resolveCardGrade(climb.boardName, Math.round(difficulty))?.label ?? null);
  const name = climb.row.name?.trim() ? climb.row.name : null;
  return { name, grade, angle };
}

/** The board a climb is drawn on, or null when there is none to draw it on. */
function renderBoardFor(
  climb: DrawableClimb,
  tickBoard: RenderBoardCandidate | null,
  ownerBoards: readonly RenderBoardCandidate[],
): RenderBoardConfig | null {
  const config =
    climb.boardName === 'moonboard'
      ? getDefaultRenderBoard(climb.boardName, climb.row.layoutId)
      : resolveRenderBoard({
          boardType: climb.boardName,
          climbLayoutId: climb.row.layoutId,
          compatibleSizeIds: climb.row.compatibleSizeIds,
          requiredSetIds: climb.row.requiredSetIds,
          tickBoard,
          ownerBoards,
        });
  if (!config) {
    return null;
  }
  // `resolveRenderBoard` lets an owned Woods board through when the climb names
  // no sizes; only a size the climb is known to fit draws its holds.
  if (climb.boardName === 'woods' && !knownWoodsSizes(climb.row).includes(config.sizeId)) {
    return null;
  }
  const setIds = [...config.setIds].sort((first, second) => first - second);
  const renderable = isRenderableConfig({
    boardName: climb.boardName,
    layoutId: config.layoutId,
    sizeId: config.sizeId,
    setIds: setIds.join(','),
  });
  return renderable ? { layoutId: config.layoutId, sizeId: config.sizeId, setIds } : null;
}

type TickRow = {
  uuid: string;
  boardType: string;
  canonicalClimbUuid: string;
  angle: number;
  isMirror: boolean | null;
  boardLayoutId: number | null;
  boardSizeId: number | null;
  boardSetIds: string | null;
};

/**
 * Resolve up to `MAX_TICK_IMAGE_IDS` of a climber's tick ids to what can be
 * drawn for each, in the order asked, one entry per id. The ticks, their climbs,
 * (for the card) their grades and the climber's boards are read in one bounded
 * read-only snapshot on `database`, one query per table however many ids there
 * are. The boards are read only when a board has to be chosen.
 *
 * `database` is the partner pool (`logbook.feed`) when the API calls this.
 */
export async function resolveTickImages(
  userId: string,
  tickIds: readonly string[],
  preset: PartnerImagePreset,
  { database = db }: DatabaseOption = {},
): Promise<TickImageResolution[]> {
  if (tickIds.length > MAX_TICK_IMAGE_IDS) {
    throw new RangeError(`At most ${MAX_TICK_IMAGE_IDS} ticks per request, got ${tickIds.length}`);
  }
  const wellFormedIds = [...new Set(tickIds.filter((tickId) => LOGBOOK_TICK_ID.test(tickId)))];

  const { ticks, drawable, ownerBoards, communityDifficulty } = await database.transaction(
    async (transaction) => {
      await boundLogbookReadTransaction(transaction);
      const tickRows: TickRow[] =
        wellFormedIds.length === 0
          ? []
          : await transaction
              .select({
                uuid: boardseshTicks.uuid,
                boardType: boardseshTicks.boardType,
                canonicalClimbUuid: logbookFeedTickColumns.canonicalClimbUuid,
                angle: boardseshTicks.angle,
                isMirror: boardseshTicks.isMirror,
                // The board the tick was logged on: the first rung of `resolveRenderBoard`.
                boardLayoutId: userBoards.layoutId,
                boardSizeId: userBoards.sizeId,
                boardSetIds: userBoards.setIds,
              })
              .from(boardseshTicks)
              .leftJoin(boardClimbAliases, logbookFeedAliasJoin)
              .leftJoin(userBoards, eq(userBoards.id, boardseshTicks.boardId))
              .where(and(logbookVisibleTicksFilter(userId), inArray(boardseshTicks.uuid, wellFormedIds)));
      const climbRows = await readClimbs(
        transaction,
        tickRows.map((tick) => tick.canonicalClimbUuid),
      );
      const drawableByTick = new Map<string, DrawableClimb>();
      for (const tick of tickRows) {
        const climb = drawableClimb(climbRows.get(tick.canonicalClimbUuid), tick.boardType);
        if (climb) {
          drawableByTick.set(tick.uuid, climb);
        }
      }
      // Read in this transaction, so the boards share its connection, its time
      // bound and its snapshot. MoonBoard needs none: it has one board.
      const needsOwnerBoards = [...drawableByTick.values()].some((climb) => climb.boardName !== 'moonboard');
      const boards = needsOwnerBoards ? ((await fetchOwnerBoards([userId], transaction)).get(userId) ?? []) : [];
      const difficulty =
        preset === 'card'
          ? await readCommunityDifficulty(
              transaction,
              tickRows
                .filter((tick) => drawableByTick.has(tick.uuid))
                .map((tick) => ({
                  boardType: tick.boardType,
                  climbUuid: tick.canonicalClimbUuid,
                  angle: tick.angle,
                })),
            )
          : new Map<string, number | null>();
      return {
        ticks: new Map(tickRows.map((tick) => [tick.uuid, tick])),
        drawable: drawableByTick,
        ownerBoards: boards,
        communityDifficulty: difficulty,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );

  return tickIds.map((tickId): TickImageResolution => {
    const tick = ticks.get(tickId);
    if (!tick) {
      return { tickId, unavailable: 'not_found' };
    }
    const climb = drawable.get(tickId);
    if (!climb) {
      return { tickId, unavailable: 'not_renderable' };
    }
    const tickBoard = toTickBoardCandidate({
      boardType: tick.boardType,
      layoutId: tick.boardLayoutId,
      sizeId: tick.boardSizeId,
      setIds: tick.boardSetIds,
    });
    const board = renderBoardFor(climb, tickBoard, ownerBoards);
    if (!board) {
      return { tickId, unavailable: 'not_renderable' };
    }
    const art: PartnerClimbArt = {
      boardName: climb.boardName,
      layoutId: board.layoutId,
      sizeId: board.sizeId,
      setIds: board.setIds,
      frames: climb.frames,
      mirrored: resolveRenderMirrored({
        boardName: climb.boardName,
        layoutId: board.layoutId,
        mirrored: tick.isMirror,
      }),
    };
    return {
      tickId,
      inputs: {
        climbUuid: climb.row.uuid,
        angle: tick.angle,
        climb: art,
        card: preset === 'card' ? cardText(climb, tick.angle, communityDifficulty) : null,
      },
    };
  });
}

/**
 * The canonical climb for a uuid that may have been merged since an image URL
 * was minted. Probed per board type so the read stays on the alias table's
 * primary key. An alias wins over a row of the same uuid, as in the logbook feed.
 */
async function resolveCanonicalUuid(
  executor: Database,
  climbUuid: string,
  boardType: string | undefined,
): Promise<string | null> {
  const aliases = await executor
    .select({ canonicalUuid: boardClimbAliases.canonicalUuid })
    .from(boardClimbAliases)
    .where(
      and(
        boardType === undefined
          ? inArray(boardClimbAliases.boardType, [...STATIC_BOARD_RENDER_NAMES])
          : eq(boardClimbAliases.boardType, boardType),
        eq(boardClimbAliases.aliasUuid, climbUuid),
      ),
    )
    .orderBy(asc(boardClimbAliases.boardType));
  const canonicalUuids = new Set(aliases.map((alias) => alias.canonicalUuid));
  if (canonicalUuids.size === 0) {
    return climbUuid;
  }
  // One uuid aliased on two boards names no single climb.
  return canonicalUuids.size === 1 ? [...canonicalUuids][0] : null;
}

/**
 * Load a climb for drawing, under the same rule as `resolveTickImages` but with
 * no climber: the re-check an image URL gets when the edge cache misses, so a
 * climb that became a draft or left the catalogue stops being served.
 *
 * `boardType`, when the caller knows it, pins the board. `angle` also reads the
 * card's words at that angle.
 */
export async function loadRenderableClimb(
  climbUuid: string,
  { boardType, angle, database = db }: { boardType?: string; angle?: number } & DatabaseOption = {},
): Promise<RenderableClimb | null> {
  const canonicalUuid = await resolveCanonicalUuid(database, climbUuid, boardType);
  if (canonicalUuid === null) {
    return null;
  }
  const row = (await readClimbs(database, [canonicalUuid])).get(canonicalUuid);
  const climb = drawableClimb(row, boardType ?? row?.boardType ?? '');
  if (!climb) {
    return null;
  }
  const card =
    angle === undefined
      ? null
      : cardText(
          climb,
          angle,
          await readCommunityDifficulty(database, [{ boardType: climb.boardName, climbUuid: climb.row.uuid, angle }]),
        );
  return {
    climbUuid: climb.row.uuid,
    boardName: climb.boardName,
    layoutId: climb.row.layoutId,
    frames: climb.frames,
    card,
  };
}

/** Whether a climb may still be drawn for partners. See `loadRenderableClimb`. */
export async function isClimbStillRenderable(
  climbUuid: string,
  options: { boardType?: string } & DatabaseOption = {},
): Promise<boolean> {
  return (await loadRenderableClimb(climbUuid, options)) !== null;
}
