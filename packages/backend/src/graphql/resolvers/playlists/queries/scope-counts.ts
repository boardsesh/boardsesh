import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { validateInput } from '../../shared/helpers';
import { PlaylistScopeCountsInputSchema } from '../../../../validation/schemas';
import { playlistLayoutName } from '../helpers/layout-name';
import { playlistCreatorVisibilityCondition } from './discover';

type LayoutCount = { layoutId: number; layoutName: string | null; count: number };

export type PlaylistScopeCounts = {
  boardType: string;
  layoutId: number | null;
  layoutCount: number;
  boardTypeCount: number;
  allBoardsCount: number;
  otherLayouts: LayoutCount[];
};

/**
 * How many community playlists Discover has at each width: this layout, every
 * layout of this board type, every board, and each other layout of the board
 * type ("Other MoonBoard sets · 3"). No authentication required.
 *
 * Counted exactly like Discover's community shelves: public, at least one climb,
 * not a generated recommendation, owner visible to the viewer
 * (`playlistCreatorVisibilityCondition`), and NOT the viewer's own. Discover
 * also applies `playlistVisibilityCondition`; here it is left out because the
 * row's own public owner already satisfies it, and repeating it tripled the
 * buffers read and pushed the plan's cost estimate past `jit_above_cost`. The capsule promises playlists from other climbers; the
 * app hides your own from those shelves, and the empty-state ladder counts
 * yours separately ("You have 3 private playlists on this board").
 *
 * A playlist's layout is the same rule as `playlistOnLayoutCondition`: its own
 * `layout_id`, else the majority layout in `playlist_layout_summaries`. A
 * null-layout playlist with no majority counts for its board type and all
 * boards, never for a layout.
 *
 * One grouped scan of public playlists (a few thousand rows), driven by the
 * `is_public` filter, returning one row per (board type, layout). Cheap enough
 * to run on each Discover open; nothing is cached, so a newly published
 * playlist counts at once.
 */
export const playlistScopeCounts = async (
  _: unknown,
  { input }: { input: unknown },
  ctx: ConnectionContext,
): Promise<PlaylistScopeCounts> => {
  const validatedInput = validateInput(PlaylistScopeCountsInputSchema, input, 'input');
  const viewerId = ctx.isAuthenticated ? ctx.userId : null;
  const effectiveLayoutId = sql<
    number | null
  >`COALESCE(${dbSchema.playlists.layoutId}, ${dbSchema.playlistLayoutSummaries.layoutId})`;

  const conditions = [
    eq(dbSchema.playlists.isPublic, true),
    isNull(dbSchema.playlists.generatedRecommendation),
    sql`EXISTS (SELECT 1 FROM ${dbSchema.playlistClimbs} scope_climb WHERE scope_climb.playlist_id = ${dbSchema.playlists.id})`,
    eq(dbSchema.playlistOwnership.role, 'owner'),
    // Implies `playlistVisibilityCondition(viewerId)`: a public playlist with an
    // owner the viewer may see is a visible playlist. Not repeated, see above.
    playlistCreatorVisibilityCondition(viewerId),
  ];
  if (viewerId) {
    conditions.push(ne(dbSchema.playlistOwnership.userId, viewerId));
  }

  const groups = await db
    .select({
      boardType: dbSchema.playlists.boardType,
      layoutId: effectiveLayoutId,
      count: sql<number>`count(DISTINCT ${dbSchema.playlists.id})::int`,
    })
    .from(dbSchema.playlists)
    .innerJoin(dbSchema.playlistOwnership, eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id))
    // Primary-key join, the same one Discover's layout rule reads: never multiplies a playlist.
    .leftJoin(dbSchema.playlistLayoutSummaries, eq(dbSchema.playlistLayoutSummaries.playlistId, dbSchema.playlists.id))
    .where(and(...conditions))
    .groupBy(dbSchema.playlists.boardType, effectiveLayoutId);

  const layoutId = validatedInput.layoutId ?? null;
  let layoutCount = 0;
  let boardTypeCount = 0;
  let allBoardsCount = 0;
  const otherLayouts: LayoutCount[] = [];
  for (const group of groups) {
    allBoardsCount += group.count;
    if (group.boardType !== validatedInput.boardType) {
      continue;
    }
    boardTypeCount += group.count;
    if (group.layoutId == null) {
      continue;
    }
    if (group.layoutId === layoutId) {
      layoutCount += group.count;
    } else if (group.boardType !== 'spray') {
      // Each spray layout is one climber's wall. Listing them would enumerate
      // walls, private ones included, so spray only gets its own layout's count.
      otherLayouts.push({
        layoutId: group.layoutId,
        layoutName: playlistLayoutName(group.boardType, group.layoutId),
        count: group.count,
      });
    }
  }
  otherLayouts.sort((first, second) => second.count - first.count || first.layoutId - second.layoutId);

  return {
    boardType: validatedInput.boardType,
    layoutId,
    layoutCount,
    boardTypeCount,
    allBoardsCount,
    otherLayouts,
  };
};
