// Which of a gym's picks ("New here?", docs/product/gym-picks.md) the www gym
// page shows, and what each row says. Pure, so the page and its tests agree.

import type { GymPagePickRow } from '@boardsesh/graphql/operations';
import { stripGymNamePrefix } from '@boardsesh/board-config';
import { resolvePlaylistGradeBand } from '@/app/lib/playlist-grade-band';

export type GymPagePick = {
  playlistUuid: string;
  playlistName: string;
  /** The board a tap in the app would bind, named the way the page's board list names it. */
  boardName: string;
  climbCount: number;
  /** The list's 10th to 90th percentile V-grade, or null with no graded climb. */
  gradeBand: { low: string; high: string } | null;
};

/**
 * The picks a climber gets, in the gym's order.
 *
 * - `isVisibleToClimbers` false is a staff-only row (the editor's "Private now"):
 *   a staff viewer receives it, a climber never does, so the page drops it for
 *   everyone. The page shows staff what a new climber sees.
 * - `shownToViewer` false is a regular at this gym: the backend says so for the
 *   whole gym at once, so the section disappears. Signed out it is always true.
 * - A pick whose board is not in the page's own board list (a board type behind
 *   a visibility flag) is dropped, so a row never names a board the page hides.
 */
export function climberGymPicks(
  rows: readonly GymPagePickRow[],
  visibleBoardUuids: readonly string[],
  gymName: string,
): GymPagePick[] {
  const visibleBoards = new Set(visibleBoardUuids);
  return rows
    .filter((row) => row.isVisibleToClimbers && row.shownToViewer && visibleBoards.has(row.board.uuid))
    .sort((first, second) => first.position - second.position)
    .map((row) => ({
      playlistUuid: row.playlist.uuid,
      playlistName: row.playlist.name,
      boardName: stripGymNamePrefix(row.board.name, gymName),
      climbCount: row.playlist.climbCount,
      gradeBand: resolvePlaylistGradeBand(row.playlist.boardType, row.playlist.gradeSummary),
    }));
}

/** The playlist's public www page: a real link a crawler and a signed-out phone can follow. */
export function gymPickHref(pick: Pick<GymPagePick, 'playlistUuid'>): string {
  return `/playlists/${encodeURIComponent(pick.playlistUuid)}`;
}
