// What a shared playlist says before its link (#8387):
// "Tuesday power: 14 climbs, V4–V7, Kilter Original".
//
// The link goes after it: iOS hands the share sheet the message and the URL
// side by side, Android joins them into one text (`lib/share-link.ts`). Chat
// apps unfurl the link into the backend's playlist card, which draws the same
// count, band and board.

import type { TFunction } from 'i18next';
import { playlistBoardLabel } from '@boardsesh/board-config';
import { formatGradeBand, type GradeDisplayFormat } from '@boardsesh/play-view';
import type { PlaylistGradeSummary } from '@boardsesh/graphql/operations/playlists';

export type PlaylistShareSource = {
  name: string;
  climbCount: number;
  boardType: string;
  layoutId?: number | null;
  layoutName?: string | null;
  gradeSummary?: PlaylistGradeSummary | null;
};

/**
 * The playlist's board as climbers say it ("Kilter Original", "MoonBoard
 * 2016"). A Spraywall has no catalogue layout, so it reads as the translated
 * kind of wall rather than the English "Spray wall".
 */
export function playlistShareBoardLabel(playlist: PlaylistShareSource, sprayKindLabel: string): string {
  if (playlist.boardType === 'spray') {
    return sprayKindLabel;
  }
  return playlistBoardLabel(playlist);
}

/**
 * The 10th to 90th percentile of the playlist's graded climbs in the
 * climber's grade format, on the playlist board's scale ("V4–V7"). Null when
 * no climb on it has a grade yet. Never cut: a V-grade keeps its number.
 */
export function playlistShareGradeBand(
  playlist: Pick<PlaylistShareSource, 'boardType' | 'gradeSummary'>,
  gradeFormat: GradeDisplayFormat,
): string | null {
  const summary = playlist.gradeSummary;
  if (!summary || summary.gradedClimbCount <= 0) {
    return null;
  }
  return formatGradeBand(summary.p10Difficulty, summary.p90Difficulty, gradeFormat, playlist.boardType);
}

/** "{name}: {N} climbs, {grade band}, {board}"; the band drops out when there is none. */
export function playlistShareMessage(
  t: TFunction<'playlists'>,
  playlist: PlaylistShareSource,
  { gradeFormat, sprayKindLabel }: { gradeFormat: GradeDisplayFormat; sprayKindLabel: string },
): string {
  const name = playlist.name.trim() || t('detail.shareFallbackTitle');
  const climbs = t('detail.climbCount', { count: playlist.climbCount });
  const board = playlistShareBoardLabel(playlist, sprayKindLabel);
  const grades = playlistShareGradeBand(playlist, gradeFormat);
  return grades
    ? t('share.message', { name, climbs, grades, board })
    : t('share.messageNoGrades', { name, climbs, board });
}
