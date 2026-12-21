import { rowsFromResult } from '@boardsesh/db/client';
import type { BetaLinksGqlRow } from '@boardsesh/shared-schema';
import { normalizeBetaThumbnailUrl } from '../../../lib/beta-link-thumbnails';

type BetaLinkRow = {
  climbUuid: string;
  link: string;
  foreignUsername: string | null;
  angle: number | null;
  thumbnail: string | null;
  isListed: boolean | null;
  createdAt: string | null;
  betaLinkTickUuid: string | null;
  boardId: number | null;
};

export type FeaturedBetaRow = BetaLinkRow & {
  groupId: string;
  tickUuid: string;
};

/** A featured-beta row as raw `execute` returns it: `bl.board_id` is a bigint, so it arrives as a string. */
type RawFeaturedBetaRow = Omit<FeaturedBetaRow, 'boardId'> & { boardId: number | string | null };

/**
 * Number the board id before `blankHiddenBetaBoards` looks it up: its visible
 * set holds numbers, so a string id never matched and every reader, the board's
 * owner included, lost the board.
 */
export function featuredBetaRowsFromResult(result: unknown): FeaturedBetaRow[] {
  return rowsFromResult<RawFeaturedBetaRow>(result).map((row) => ({
    ...row,
    boardId: row.boardId == null ? null : Number(row.boardId),
  }));
}

export function mapBetaLinkRow(row: BetaLinkRow): BetaLinksGqlRow {
  return {
    climbUuid: row.climbUuid,
    link: row.link,
    foreignUsername: row.foreignUsername,
    angle: row.angle,
    thumbnail: normalizeBetaThumbnailUrl(row.thumbnail),
    isListed: row.isListed,
    createdAt: row.createdAt,
    tickUuid: row.betaLinkTickUuid ?? null,
    boardId: row.boardId ?? null,
  };
}
