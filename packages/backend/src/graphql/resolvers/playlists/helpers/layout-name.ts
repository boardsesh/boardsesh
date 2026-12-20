import { inArray } from 'drizzle-orm';
import { getBoardLayouts } from '@boardsesh/board-config';
import { getLayoutName } from '@boardsesh/board-constants';
import { SUPPORTED_BOARDS, type BoardName } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../../../db/client';
import { batchedLookup, type PendingLookups } from '../../../../services/batched-lookup';

function isBoardName(boardType: string): boardType is BoardName {
  return (SUPPORTED_BOARDS as readonly string[]).includes(boardType);
}

/**
 * The catalogue's name for a layout ("Kilter Board Original", "MoonBoard
 * 2016"), so a row can say which board a playlist is for. Read through the
 * board picker's catalogue (`getBoardLayouts`), which also knows the
 * code-defined MoonBoard and Woods layouts that the generated Aurora table
 * leaves empty; the generated table still answers for a layout the picker
 * hides (an unreleased Quantum model).
 *
 * Null for an unknown layout, a playlist with no layout, and spray walls: their
 * layouts are created at runtime and named after a climber's own wall, which a
 * playlist row must not reveal.
 */
export function playlistLayoutName(boardType: string, layoutId: number | null | undefined): string | null {
  if (layoutId == null || boardType === 'spray' || !isBoardName(boardType)) {
    return null;
  }
  const catalogueLayout = getBoardLayouts(boardType).find((layout) => layout.id === layoutId);
  return catalogueLayout?.name || getLayoutName(boardType, layoutId) || null;
}

const pendingSummaryLayouts: PendingLookups<ReadonlyMap<string, number>> = new Map();

async function getSummaryLayouts(playlistIds: string[]): Promise<ReadonlyMap<string, number>> {
  if (playlistIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({
      playlistId: dbSchema.playlistLayoutSummaries.playlistId,
      layoutId: dbSchema.playlistLayoutSummaries.layoutId,
    })
    .from(dbSchema.playlistLayoutSummaries)
    .where(inArray(dbSchema.playlistLayoutSummaries.playlistId, playlistIds.map(BigInt)));
  return new Map(rows.map((row) => [row.playlistId.toString(), row.layoutId]));
}

/**
 * The layout a playlist is for: its own `layout_id`, else the layout most of
 * its climbs are on (`playlist_layout_summaries`, the rule Discover scopes by).
 * Null for a layout-less playlist split across layouts. Batched per page.
 */
export async function loadPlaylistPrimaryLayoutId(parent: {
  id: string;
  layoutId: number | null;
}): Promise<number | null> {
  if (parent.layoutId != null) {
    return parent.layoutId;
  }
  const layouts = await batchedLookup(pendingSummaryLayouts, 'summaryLayout', [parent.id], getSummaryLayouts);
  return layouts.get(parent.id) ?? null;
}
