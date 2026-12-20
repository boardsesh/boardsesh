import { inArray } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { resolveRenderBoard } from '@boardsesh/board-config';
import { climbAngleKeyOf, climbKeyOf, tickTimeMs, type ProfileTopSend } from '@boardsesh/profile-stats';
import type { RenderBoardConfig } from '@boardsesh/shared-schema';
import { db } from '../../../../db/client';
import { fetchOwnerBoards, toTickBoardCandidate } from '../../shared/render-board';
import type { ProfileFactRow } from './tick-facts';

/** What a board thumbnail needs beside the climb identity a top send carries. */
export type TopSendArt = {
  frames: string | null;
  renderBoard: RenderBoardConfig | null;
};

const NO_ART: TopSendArt = { frames: null, renderBoard: null };

/** One send shown: the climb at its angle, at the instant of the send. */
function sendKey(climbAngleKey: string, climbedAtIso: string): string {
  return `${climbAngleKey}\u0000${climbedAtIso}`;
}

export function topSendArtKey(send: ProfileTopSend): string {
  return sendKey(climbAngleKeyOf(send), send.climbedAt);
}

function isoOf(climbedAt: string): string | null {
  const epochMs = tickTimeMs(climbedAt);
  return Number.isNaN(epochMs) ? null : new Date(epochMs).toISOString();
}

/**
 * Frames and the board to draw them on, for the few sends the summary puts
 * forward (at most 12, the recap's top climb and the year recap's three),
 * never for every tick.
 *
 * Frames come only for climbs the fact select joined, so a climb the viewer may
 * not see (a draft, a hidden wall) gets none here either. The board follows the
 * logbook's `renderBoard` ladder (`resolveRenderBoard`): the wall the send was
 * logged on, else the climber's own board it fits — the climber's boards, not
 * the viewer's. Three small reads: the climbs, the logged walls, the climber's
 * boards.
 */
export async function loadTopSendArt(
  userId: string,
  sends: readonly ProfileTopSend[],
  rows: readonly ProfileFactRow[],
): Promise<Map<string, TopSendArt>> {
  const art = new Map<string, TopSendArt>();
  if (sends.length === 0) {
    return art;
  }

  // Only the shown sends' rows need their time parsed: a heavy logbook has
  // thousands of rows for at most 16 sends, and parsing is the costly part.
  const shownClimbAngles = new Set(sends.map((send) => climbAngleKeyOf(send)));
  const visibleClimbs = new Set<string>();
  const boardIdBySend = new Map<string, number>();
  for (const { fact, boardId, climbVisible } of rows) {
    if (climbVisible) {
      visibleClimbs.add(climbKeyOf(fact));
    }
    if (boardId === null) {
      continue;
    }
    const climbAngleKey = climbAngleKeyOf(fact);
    const climbedAtIso = shownClimbAngles.has(climbAngleKey) ? isoOf(fact.climbedAt) : null;
    if (climbedAtIso !== null) {
      boardIdBySend.set(sendKey(climbAngleKey, climbedAtIso), boardId);
    }
  }

  const shownSends = sends.filter((send) => visibleClimbs.has(climbKeyOf(send)));
  const climbUuids = [...new Set(shownSends.map((send) => send.climbUuid))];
  const boardIds = [...new Set(shownSends.flatMap((send) => boardIdBySend.get(topSendArtKey(send)) ?? []))];
  const [climbRows, boardRows, ownerBoardsByUserId] = await Promise.all([
    climbUuids.length === 0
      ? []
      : db
          .select({
            uuid: dbSchema.boardClimbs.uuid,
            boardType: dbSchema.boardClimbs.boardType,
            layoutId: dbSchema.boardClimbs.layoutId,
            frames: dbSchema.boardClimbs.frames,
            compatibleSizeIds: dbSchema.boardClimbs.compatibleSizeIds,
            requiredSetIds: dbSchema.boardClimbs.requiredSetIds,
          })
          .from(dbSchema.boardClimbs)
          .where(inArray(dbSchema.boardClimbs.uuid, climbUuids)),
    boardIds.length === 0
      ? []
      : db
          .select({
            id: dbSchema.userBoards.id,
            boardType: dbSchema.userBoards.boardType,
            layoutId: dbSchema.userBoards.layoutId,
            sizeId: dbSchema.userBoards.sizeId,
            setIds: dbSchema.userBoards.setIds,
          })
          .from(dbSchema.userBoards)
          .where(inArray(dbSchema.userBoards.id, boardIds)),
    fetchOwnerBoards([userId]),
  ]);

  const climbByKey = new Map(
    climbRows.map((climb) => [climbKeyOf({ boardType: climb.boardType, climbUuid: climb.uuid }), climb]),
  );
  const boardById = new Map(boardRows.map((board) => [board.id, board]));
  const ownerBoards = ownerBoardsByUserId.get(userId) ?? [];
  for (const send of shownSends) {
    const climb = climbByKey.get(climbKeyOf(send));
    if (!climb) {
      continue;
    }
    const loggedOnId = boardIdBySend.get(topSendArtKey(send));
    const loggedOn = loggedOnId === undefined ? undefined : boardById.get(loggedOnId);
    art.set(topSendArtKey(send), {
      frames: climb.frames,
      renderBoard: resolveRenderBoard({
        boardType: send.boardType,
        climbLayoutId: climb.layoutId,
        compatibleSizeIds: climb.compatibleSizeIds,
        requiredSetIds: climb.requiredSetIds,
        tickBoard: loggedOn ? toTickBoardCandidate(loggedOn) : null,
        ownerBoards,
      }),
    });
  }
  return art;
}

export function artFor(art: ReadonlyMap<string, TopSendArt>, send: ProfileTopSend): TopSendArt {
  return art.get(topSendArtKey(send)) ?? NO_ART;
}
