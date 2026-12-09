/**
 * The board part of a Boardsesh-made playlist's name: "Kilter Board Homewall",
 * "MoonBoard 2016", "So iLL Summer 2024". Shared by the cohort lists
 * (`jobs/cohort-playlists.ts`) and the new-benchmarks lists
 * (`queries/benchmark-marks/playlists.ts`) so both name a board the same way.
 */
import { getLayoutById, toBoardName } from '@boardsesh/board-config';
import { boardTypeLabel } from '@boardsesh/board-constants/board-type-labels';
import { getLayout } from '@boardsesh/board-constants/product-sizes';

function layoutName(boardType: string, layoutId: number): string {
  if (boardType === 'moonboard') {
    return getLayoutById(layoutId)?.[1].name ?? '';
  }
  const boardName = toBoardName(boardType);
  return boardName ? (getLayout(boardName, layoutId)?.name ?? '') : '';
}

/**
 * The layout's name. Most already lead with the brand; the board label is
 * prefixed when they don't ("Original Layout" on Tension reads "Tension
 * Original Layout").
 */
export function generatedPlaylistBoardLabel(boardType: string, layoutId: number): string {
  const name = layoutName(boardType, layoutId);
  return name.toLowerCase().includes(boardType) ? name : `${boardTypeLabel(boardType)} ${name}`.trim();
}
