import { and, desc, eq, ilike, lt, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { z } from 'zod';
import { playlistVisibilityCondition } from '@boardsesh/db/queries';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { requireGymPicksAccess } from '../../../services/gym-picks-flag';
import { escapeLikePattern } from '../../../utils/like-pattern';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { selectableGymBoard } from './gym-grade-comparison';
import {
  countRawInventoryRows,
  GYM_INVENTORY_MAX_REFS,
  inventoryScopeTooLarge,
  validCollectionHeader,
} from './gym-inventory';
import {
  fitKey,
  playlistColumns,
  playlistObjects,
  readFits,
  readGymPicks,
  viewerPlaylistJoins,
  type PickBoard,
} from './gym-picks-read';
import { requireReportingUser, type GymReportingTransaction } from './gym-reporting';
import { lockGymSettings } from './gym-reporting-settings';
import { requireGymEditAccess, resolveCanonicalGymByUuid, userCanEditGym } from './gyms';

/** Caps from docs/product/gym-picks.md#rules. */
export const GYM_PICKS_PER_GYM = 6;
export const GYM_PICKS_PER_BOARD = 2;
const OPTIONS_PAGE = 20;

const uuid = z.string().uuid();
const optionsInput = z.object({
  gymUuid: uuid,
  boardUuid: uuid,
  search: z.string().trim().max(100).nullish(),
  cursor: z
    .string()
    .regex(/^[1-9][0-9]{0,17}$/)
    .nullish(),
});
const saveInput = z.object({
  gymUuid: uuid,
  picks: z.array(z.object({ boardUuid: uuid, playlistUuid: z.string().trim().min(1).max(128) })).max(50),
});

const pickError = (message: string, code: string, extensions: Record<string, string> = {}) =>
  new GraphQLError(message, { extensions: { code, ...extensions } });

/** Lock and statement timeouts read as "try again", like the grade comparison. */
function boundedError(error: unknown): never {
  const failure = error as { code?: string; cause?: { code?: string } } | null;
  const code = failure?.code ?? failure?.cause?.code;
  if (code === '57014' || code === '55P03' || code === '40001') {
    throw pickError('Gym picks are busy. Try again in a moment.', 'TEMPORARILY_UNAVAILABLE');
  }
  throw error;
}

/** The fit check reads numbers; drizzle hands some board columns back as strings. */
function toPickBoard(board: Awaited<ReturnType<typeof selectableGymBoard>>): PickBoard {
  return { ...board, layoutId: Number(board.layoutId), sizeId: Number(board.sizeId), angle: Number(board.angle) };
}

async function setTimeouts(tx: GymReportingTransaction): Promise<void> {
  await tx.execute(
    sql`SELECT set_config('statement_timeout', '2000ms', true), set_config('lock_timeout', '500ms', true)`,
  );
}

function assertCaps(picks: { boardUuid: string; playlistUuid: string }[]): void {
  const perBoard = new Map<string, number>();
  const pairs = new Set<string>();
  for (const { boardUuid, playlistUuid } of picks) {
    const pair = `${boardUuid}:${playlistUuid}`;
    if (pairs.has(pair)) {
      throw pickError('That list is already picked for this board.', 'BAD_USER_INPUT', { boardUuid, playlistUuid });
    }
    pairs.add(pair);
    perBoard.set(boardUuid, (perBoard.get(boardUuid) ?? 0) + 1);
  }
  const crowded = [...perBoard].find(([, count]) => count > GYM_PICKS_PER_BOARD);
  if (picks.length > GYM_PICKS_PER_GYM || crowded) {
    throw pickError(
      `Pick up to ${GYM_PICKS_PER_GYM} lists, at most ${GYM_PICKS_PER_BOARD} per board.`,
      'GYM_PICKS_LIMIT',
      crowded ? { boardUuid: crowded[0] } : {},
    );
  }
}

type PickedPlaylist = {
  id: bigint;
  uuid: string;
  name: string;
  boardType: string;
  layoutId: number | null;
  publicNow: boolean;
};

/**
 * The lists a save names: those the staffer can see, plus any this gym already
 * picks (a list made private later stays pickable, docs rule 1). A uuid that is
 * neither reads as missing, so a save cannot probe for private lists.
 */
async function readPickedPlaylists(tx: GymReportingTransaction, gymId: number, viewerId: string, uuids: string[]) {
  const picks = dbSchema.gymFeaturedPlaylists;
  const alreadyPicked = sql`EXISTS (SELECT 1 FROM ${picks} WHERE ${picks.gymId} = ${gymId}
    AND ${picks.playlistId} = ${dbSchema.playlists.id})`;
  const rows = await tx
    .select({
      id: dbSchema.playlists.id,
      uuid: dbSchema.playlists.uuid,
      name: dbSchema.playlists.name,
      boardType: dbSchema.playlists.boardType,
      layoutId: dbSchema.playlists.layoutId,
      publicNow: sql<boolean>`${playlistVisibilityCondition(null)}`,
    })
    .from(dbSchema.playlists)
    .where(
      and(
        sql`${dbSchema.playlists.uuid} IN (${sql.join(
          uuids.map((value) => sql`${value}`),
          sql`, `,
        )})`,
        sql`(${playlistVisibilityCondition(viewerId)} OR ${alreadyPicked})`,
      ),
    );
  return new Map<string, PickedPlaylist>(rows.map((row) => [row.uuid, row]));
}

/** Checks a newly added list: public, the board's type and layout, not oversized, and at least one climb lights. */
async function assertNewPickFits(tx: GymReportingTransaction, board: PickBoard, playlist: PickedPlaylist) {
  const extensions = { boardUuid: board.uuid, playlistUuid: playlist.uuid };
  if (!playlist.publicNow) {
    throw pickError(
      'Only public lists can be gym picks. Make it public from its page.',
      'PLAYLIST_NOT_PUBLIC',
      extensions,
    );
  }
  const header = { ...playlist, id: playlist.id.toString() };
  const doesNotFit = () => pickError("Those climbs don't fit this board.", 'PLAYLIST_DOES_NOT_FIT', extensions);
  if (!validCollectionHeader(header, board)) {
    throw doesNotFit();
  }
  const raw = await countRawInventoryRows(
    tx,
    sql`SELECT 1 FROM playlist_climbs WHERE playlist_id = ${header.id}::bigint`,
  );
  if (raw > GYM_INVENTORY_MAX_REFS) {
    throw inventoryScopeTooLarge();
  }
  const fits = await readFits(tx, [{ board, playlistId: header.id }]);
  if ((fits.get(fitKey(board.id, header.id))?.fitCount ?? 0) < 1) {
    throw doesNotFit();
  }
}

async function savePicks(viewerId: string, request: z.infer<typeof saveInput>): Promise<number> {
  return db.transaction(async (tx) => {
    await setTimeouts(tx);
    // One save at a time per gym: the second waits, then replaces what the first wrote.
    // Access is checked again under the lock, so a staffer removed meanwhile cannot save.
    const gym = await lockGymSettings(tx, request.gymUuid, viewerId, requireGymEditAccess);
    const boards = new Map<string, PickBoard>();
    for (const boardUuid of new Set(request.picks.map((pick) => pick.boardUuid))) {
      boards.set(boardUuid, toPickBoard(await selectableGymBoard(tx, gym.id, boardUuid, viewerId, true)));
    }
    const picks = dbSchema.gymFeaturedPlaylists;
    const existing = await tx.select().from(picks).where(eq(picks.gymId, gym.id));
    const existingByPair = new Map(existing.map((row) => [fitKey(row.boardId, row.playlistId), row]));
    const playlists = request.picks.length
      ? await readPickedPlaylists(tx, gym.id, viewerId, [...new Set(request.picks.map((pick) => pick.playlistUuid))])
      : new Map<string, PickedPlaylist>();
    const rows: (typeof picks.$inferInsert)[] = [];
    for (const [position, pick] of request.picks.entries()) {
      const board = boards.get(pick.boardUuid)!;
      const playlist = playlists.get(pick.playlistUuid);
      if (!playlist) {
        throw pickError('That list is not available.', 'PLAYLIST_NOT_FOUND', { playlistUuid: pick.playlistUuid });
      }
      const kept = existingByPair.get(fitKey(board.id, playlist.id));
      if (!kept) {
        await assertNewPickFits(tx, board, playlist);
      }
      rows.push({
        gymId: gym.id,
        boardId: board.id,
        playlistId: playlist.id,
        position,
        addedByUserId: kept ? kept.addedByUserId : viewerId,
        createdAt: kept?.createdAt,
      });
    }
    await tx.delete(picks).where(eq(picks.gymId, gym.id));
    if (rows.length > 0) {
      await tx.insert(picks).values(rows);
    }
    return gym.id;
  });
}

export const gymPicksQueries = {
  gymPicks: async (_: unknown, { gymUuid }: { gymUuid: string }, ctx: ConnectionContext) => {
    await applyRateLimit(ctx, 30, 'gymPicks');
    validateInput(uuid, gymUuid, 'gymUuid');
    const viewerId = ctx.isAuthenticated && ctx.userId ? ctx.userId : null;
    const gym = await resolveCanonicalGymByUuid(gymUuid);
    if (!gym) {
      return [];
    }
    const canEdit = viewerId ? await userCanEditGym(gym, viewerId) : false;
    if (!gym.isPublic && !canEdit) {
      return [];
    }
    try {
      return await readGymPicks(gym.id, viewerId, canEdit);
    } catch (error) {
      return boundedError(error);
    }
  },

  gymPickOptions: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    const viewerId = requireReportingUser(ctx);
    await applyRateLimit(ctx, 30, 'gym-pick-options');
    const request = validateInput(optionsInput, input, 'input');
    await requireGymPicksAccess(viewerId);
    const joins = viewerPlaylistJoins(viewerId);
    try {
      const { board, choices, hasMore, fits } = await db.transaction(
        async (tx) => {
          await setTimeouts(tx);
          const gym = await requireGymEditAccess(request.gymUuid, viewerId, tx);
          const selected = toPickBoard(await selectableGymBoard(tx, gym.id, request.boardUuid, viewerId, false));
          const page = await tx
            .select(playlistColumns())
            .from(dbSchema.playlists)
            .leftJoin(dbSchema.playlistOwnership, joins.ownership)
            .leftJoin(dbSchema.userPlaylistPins, joins.pin)
            .where(
              and(
                eq(dbSchema.playlists.boardType, selected.boardType),
                sql`(${dbSchema.playlists.layoutId} = ${selected.layoutId} OR ${dbSchema.playlists.layoutId} IS NULL)`,
                playlistVisibilityCondition(null),
                playlistVisibilityCondition(viewerId),
                request.cursor ? lt(dbSchema.playlists.id, BigInt(request.cursor)) : undefined,
                request.search ? ilike(dbSchema.playlists.name, `%${escapeLikePattern(request.search)}%`) : undefined,
              ),
            )
            .orderBy(desc(dbSchema.playlists.id))
            .limit(OPTIONS_PAGE + 1);
          const pageChoices = page.slice(0, OPTIONS_PAGE);
          return {
            board: selected,
            choices: pageChoices,
            hasMore: page.length > OPTIONS_PAGE,
            fits: await readFits(
              tx,
              pageChoices.map((choice) => ({ board: selected, playlistId: choice.id.toString() })),
            ),
          };
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      );
      const playlists = await playlistObjects(choices, viewerId);
      return {
        options: playlists.map((playlist) => ({
          playlist,
          ...(fits.get(fitKey(board.id, playlist.id)) ?? { fitCount: 0, angle: null }),
        })),
        nextCursor: hasMore ? choices.at(-1)!.id.toString() : null,
      };
    } catch (error) {
      return boundedError(error);
    }
  },
};

export const gymPicksMutations = {
  setGymPicks: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    const viewerId = requireReportingUser(ctx);
    await applyRateLimit(ctx, 10, 'gym-picks-save');
    const request = validateInput(saveInput, input, 'input');
    await requireGymPicksAccess(viewerId);
    assertCaps(request.picks);
    try {
      const gymId = await savePicks(viewerId, request);
      return await readGymPicks(gymId, viewerId, true);
    } catch (error) {
      return boundedError(error);
    }
  },
};
