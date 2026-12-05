import { pgTable, bigint, text, integer, timestamp } from 'drizzle-orm/pg-core';
import { playlists } from './playlists';

/**
 * The layout most of one playlist's climbs are on, precomputed so Discover can
 * scope a playlist with no `layout_id` (an Aurora- or Kilter-synced circuit) to
 * the layout its climbs fit, without a per-request aggregate over
 * `playlist_climbs` x `board_climbs`. Issue #8387.
 *
 * Why not `playlists.layout_id`: on the owner's own surfaces a null layout means
 * "an add target on every layout of the board" (`userPlaylists`, the mobile
 * add-to-playlist picker in installed apps), so writing it would take a circuit
 * out of its owner's picker on their other layouts. And, as with the grade
 * band, a value on `playlists` would have to bump `updated_at` to reach the
 * offline sync pull.
 *
 * One row per playlist where a single layout holds MORE than half of the
 * climbs found in the catalog. A playlist with no catalog climb, or split with
 * no majority, has no row, which is how Discover leaves a null-layout playlist
 * off every layout.
 *
 * Written only through packages/db/src/queries/playlists/grade-summaries.ts,
 * in the same transaction and under the same per-playlist lock as
 * `playlist_grade_summaries`. See docs/data/playlist-grade-summaries.md.
 */
export const playlistLayoutSummaries = pgTable('playlist_layout_summaries', {
  playlistId: bigint('playlist_id', { mode: 'bigint' })
    .primaryKey()
    .notNull()
    .references(() => playlists.id, { onDelete: 'cascade' }),
  /** Copy of `playlists.board_type`: which board the layout id below belongs to. */
  boardType: text('board_type').notNull(),
  /** The layout holding more than half of the playlist's catalog climbs. */
  layoutId: integer('layout_id').notNull(),
  /** Climbs on `layout_id`. */
  layoutClimbCount: integer('layout_climb_count').notNull(),
  /** Climbs found in the catalog, on any layout. Climbs missing from it are not counted. */
  catalogClimbCount: integer('catalog_climb_count').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export type PlaylistLayoutSummary = typeof playlistLayoutSummaries.$inferSelect;
