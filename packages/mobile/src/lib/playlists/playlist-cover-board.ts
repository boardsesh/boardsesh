import type { PlaylistCoverClimb } from '@boardsesh/graphql/operations/playlists';
import {
  canAddClimbToBoard,
  resolveRenderBoard,
  toBoardName,
  type RenderBoardCandidate,
} from '@boardsesh/board-config';
import type { BoardName } from '@boardsesh/shared-schema';
import { parseSetIds } from '../board-presence/parse-set-ids';
import { getPlaylistRenderBoardTarget } from './playlist-climb-render-board';
import type { PlaylistRenderBoard } from './use-playlist-render-board';

/**
 * One cover climb and the board it draws on, every field a scalar, so a
 * memoized card can take them as props and a refetched page that returns the
 * same climb leaves the card alone.
 */
export type PlaylistCoverRender = {
  climbUuid: string;
  frames: string;
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  /** Comma-joined, as `ClimbListThumbnail` takes them. */
  setIds: string;
};

/**
 * The board a playlist cover draws one of its climbs on.
 *
 * The climber's own board when the climb fits it: same board and layout, a size
 * the climb fits, and every hold on the wall (`canAddClimbToBoard`, the check
 * the playlist screen's rows make). The cover then matches the climb list and
 * shares its cached render. Otherwise the climb's own layout, at the size its
 * `compatibleSizeIds` allow that is closest to the climber's board
 * (`resolveRenderBoard`, the ladder logged climbs use), so a list spanning
 * layouts draws each climb on its own. A climb with a hold the climber's wall
 * lacks draws on its layout's biggest size with every set.
 *
 * Null draws the colour cover instead:
 * - no climb, or a climb with no holds;
 * - a board type the app does not know;
 * - Woods without size data (null or empty): its two boards number their holds from separate
 *   origins, so a guessed size draws a different climb. The active-board check
 *   cannot catch that either (an 8x10 climb's hold ids all exist on the 12x12).
 *
 * Never asks for a spray wall: a cover is not a reason to fetch somebody's wall.
 * `PlaylistCoverArt` draws a spray climb only when the wall's photo is already
 * on the phone.
 */
export function resolvePlaylistCoverRender(
  boardType: string,
  climb: PlaylistCoverClimb | null | undefined,
  activeBoard: PlaylistRenderBoard | null | undefined,
): PlaylistCoverRender | null {
  if (!climb || !climb.frames) {
    return null;
  }
  const boardName = toBoardName(boardType);
  if (!boardName) {
    return null;
  }
  const compatibleSizeIds = climb.compatibleSizeIds ?? null;
  // An empty list says no more than a missing one (Postgres sends `{}` as `[]`).
  if (boardName === 'woods' && !compatibleSizeIds?.length) {
    return null;
  }

  // The climber's board, as the ladder's one "board of theirs". Left out when the
  // climb is on its layout and size but a hold is missing: the ladder would pick
  // that same wall again.
  let ownerBoards: RenderBoardCandidate[] | undefined;
  if (activeBoard && activeBoard.boardName === boardName) {
    let holdsMissing = false;
    if (activeBoard.layoutId === climb.layoutId) {
      const fit = canAddClimbToBoard(
        { boardType: boardName, layoutId: climb.layoutId, frames: climb.frames, compatibleSizeIds },
        getPlaylistRenderBoardTarget(activeBoard, { loadMissingSpray: false }),
      );
      if (fit.ok) {
        return {
          climbUuid: climb.uuid,
          frames: climb.frames,
          boardName,
          layoutId: activeBoard.layoutId,
          sizeId: activeBoard.sizeId,
          setIds: activeBoard.setIds,
        };
      }
      holdsMissing = fit.reason === 'holds_out_of_range';
    }
    if (!holdsMissing) {
      ownerBoards = [
        {
          boardType: boardName,
          layoutId: activeBoard.layoutId,
          sizeId: activeBoard.sizeId,
          setIds: parseSetIds(activeBoard.setIds),
          isOwned: true,
        },
      ];
    }
  }

  const own = resolveRenderBoard({
    boardType: boardName,
    climbLayoutId: climb.layoutId,
    compatibleSizeIds,
    ownerBoards,
  });
  if (!own) {
    return null;
  }
  return {
    climbUuid: climb.uuid,
    frames: climb.frames,
    boardName,
    layoutId: own.layoutId,
    sizeId: own.sizeId,
    setIds: own.setIds.join(','),
  };
}

/**
 * `PlaylistCoverRender` as separate props, the way a memoized card takes it.
 * Any field missing draws the colour cover.
 */
export type PlaylistCoverRenderProps = {
  coverClimbUuid?: string;
  coverFrames?: string;
  coverBoardName?: BoardName;
  coverLayoutId?: number;
  coverSizeId?: number;
  coverSetIds?: string;
};

const NO_COVER_RENDER: PlaylistCoverRenderProps = {};

/** Spread into a card: `<PlaylistCard {...playlistCoverRenderProps(cover)} />`. */
export function playlistCoverRenderProps(render: PlaylistCoverRender | null | undefined): PlaylistCoverRenderProps {
  if (!render) {
    return NO_COVER_RENDER;
  }
  return {
    coverClimbUuid: render.climbUuid,
    coverFrames: render.frames,
    coverBoardName: render.boardName,
    coverLayoutId: render.layoutId,
    coverSizeId: render.sizeId,
    coverSetIds: render.setIds,
  };
}

/** Back from props to one render, or null when any field is missing. */
export function playlistCoverRenderFromProps({
  coverClimbUuid,
  coverFrames,
  coverBoardName,
  coverLayoutId,
  coverSizeId,
  coverSetIds,
}: PlaylistCoverRenderProps): PlaylistCoverRender | null {
  if (!coverClimbUuid || !coverFrames || !coverBoardName || coverLayoutId == null || coverSizeId == null) {
    return null;
  }
  if (!coverSetIds) {
    return null;
  }
  return {
    climbUuid: coverClimbUuid,
    frames: coverFrames,
    boardName: coverBoardName,
    layoutId: coverLayoutId,
    sizeId: coverSizeId,
    setIds: coverSetIds,
  };
}
