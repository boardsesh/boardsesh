import { useMemo, useState } from 'react';
import type { Climb } from '@boardsesh/queue';
import { usePrivacyCredentialScope } from '../../hooks/use-privacy-scoped-state';
import { resolvePlaylistCoverRender, type PlaylistCoverRender } from './playlist-cover-board';
import type { PlaylistRenderBoard } from './use-playlist-render-board';

/**
 * How many of the list's first rows the detail cover looks at, as the server's
 * `coverClimbs` walk does (`COVER_CLIMBS_WALK_CAP`): a list whose first 12 rows
 * hold nothing to draw shows its colour.
 */
export const DETAIL_COVER_WALK_CAP = 12;

/**
 * What the walk reads off a loaded row. The offline reader's rows carry
 * `is_draft` and `is_hidden`. Online rows carry none of the three flags (the
 * playlist climbs query doesn't select them), so online the walk can't skip
 * what the server's cover skips: the cover may draw a climb the Discover card
 * passed over. It is always a climb already in the list below it.
 */
export type DetailCoverRow = Pick<Climb, 'uuid' | 'frames' | 'layoutId' | 'boardType' | 'compatibleSizeIds'> & {
  is_draft?: boolean | null;
  is_hidden?: boolean | null;
  is_listed?: boolean | null;
};

const NO_CANDIDATES: readonly PlaylistCoverRender[] = [];

/**
 * The climbs the playlist screen's cover may draw, best first: the rows the
 * screen has already loaded, walked the way the server picks a Discover cover.
 *
 * - Only the first {@link DETAIL_COVER_WALK_CAP} rows.
 * - Skips what a browse surface never shows, where the row says so: a draft,
 *   an unlisted climb, a climb hidden by moderation. Online rows don't say
 *   (see {@link DetailCoverRow}).
 * - Skips a climb on another board type than the playlist's, and one with no
 *   holds or no layout.
 * - Each kept climb is drawn on the climber's board when it fits, else its own
 *   (`resolvePlaylistCoverRender`, the rule Discover's cards use), so the cover
 *   shares the card's cached render.
 *
 * The cover takes the first candidate whose board is on the phone and whose
 * render does not fail (`PlaylistDetailCover`). No candidates: the colour cover.
 */
export function playlistDetailCoverCandidates(
  rows: readonly DetailCoverRow[],
  boardType: string,
  activeBoard: PlaylistRenderBoard | null | undefined,
): readonly PlaylistCoverRender[] {
  const candidates: PlaylistCoverRender[] = [];
  const walked = Math.min(rows.length, DETAIL_COVER_WALK_CAP);
  for (let index = 0; index < walked; index += 1) {
    const row = rows[index];
    if (row.is_draft || row.is_hidden || row.is_listed === false) {
      continue;
    }
    if (row.boardType && row.boardType !== boardType) {
      continue;
    }
    if (row.layoutId == null || !row.frames) {
      continue;
    }
    const render = resolvePlaylistCoverRender(
      boardType,
      { uuid: row.uuid, frames: row.frames, layoutId: row.layoutId, compatibleSizeIds: row.compatibleSizeIds ?? null },
      activeBoard,
    );
    if (render) {
      candidates.push(render);
    }
  }
  return candidates.length > 0 ? candidates : NO_CANDIDATES;
}

/** Same climbs on the same boards, in the same order: the same key. */
function candidatesKey(candidates: readonly PlaylistCoverRender[]): string {
  return candidates
    .map(
      ({ climbUuid, boardName, layoutId, sizeId, setIds }) =>
        `${climbUuid}@${boardName}:${layoutId}:${sizeId}:${setIds}`,
    )
    .join('|');
}

export type UsePlaylistDetailCoverOptions = {
  /** The rows on screen. */
  rows: readonly DetailCoverRow[];
  /**
   * Whether `rows` are in the list's own order: no sort or filter on screen, or
   * the editor. Only these re-pick the cover; under a sort or filter it keeps
   * the climb it already had.
   */
  inOwnOrder: boolean;
  /** The playlist's board type; null or undefined draws the colour cover. */
  boardType: string | null | undefined;
  /** The climber's board: a climb that fits it is drawn on it. */
  activeBoard: PlaylistRenderBoard | null | undefined;
  /** The first page is still loading. */
  loading: boolean;
};

export type PlaylistDetailCover = {
  candidates: readonly PlaylistCoverRender[];
  /** Nothing picked yet and the first page still loading: draw the cover's frame, not the colour cover. */
  pending: boolean;
};

type KeptCover = { scope: number; key: string; candidates: readonly PlaylistCoverRender[] };

/**
 * The playlist screen's cover climbs, from the rows it has already loaded: no
 * query of its own, so it works offline wherever the list does.
 *
 * The first rows to land pick the cover. After that only the list's own order
 * re-picks it (a reorder or a removal in the editor shows at once), so a sort
 * or a filter never swaps the cover under the climber. Kept per signed-in
 * account: a sign-out drops the kept climbs with the rows they came from.
 *
 * The returned array keeps its identity while the same climbs come back, so a
 * next page landing doesn't re-render the cover.
 */
export function usePlaylistDetailCover({
  rows,
  inOwnOrder,
  boardType,
  activeBoard,
  loading,
}: UsePlaylistDetailCoverOptions): PlaylistDetailCover {
  const scope = usePrivacyCredentialScope();
  const fresh = useMemo(
    () => (boardType ? playlistDetailCoverCandidates(rows, boardType, activeBoard) : NO_CANDIDATES),
    [rows, boardType, activeBoard],
  );
  const freshKey = useMemo(() => candidatesKey(fresh), [fresh]);
  const [keptState, setKept] = useState<KeptCover | null>(null);
  const kept = keptState?.scope === scope ? keptState : null;
  // An empty pick is no pick: rows that land later, sorted or not, may fill it.
  const take = !loading && (inOwnOrder || kept === null || kept.candidates.length === 0);
  // React's "adjust state while rendering": one extra render when the pick
  // changes, never a loop (the guard compares keys).
  if (take && kept?.key !== freshKey) {
    setKept({ scope, key: freshKey, candidates: fresh });
  }
  const resolveCandidates = () => {
    if (take) {
      if (kept?.key === freshKey) {
        return kept.candidates;
      }
      return fresh;
    }
    return kept?.candidates ?? NO_CANDIDATES;
  };
  const candidates = resolveCandidates();
  const pending = loading && candidates.length === 0;
  return useMemo(() => ({ candidates, pending }), [candidates, pending]);
}
