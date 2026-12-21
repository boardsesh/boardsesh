import { bigint, index, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';
import { userBoards } from './boards';
import { gyms } from './gyms';
import { playlists } from './playlists';

/**
 * Gym picks (docs/product/gym-picks.md): public lists a gym's staff chose for
 * climbers new to its boards, each tied to the board a tap binds, in one
 * gym-wide order.
 *
 * `setGymPicks` replaces a gym's rows in one transaction, so `position` is
 * 0-based and dense right after a save. Boards are soft-deleted and their
 * `gym_id` set null when they leave a gym, so the `board_id` cascade rarely
 * fires: every read keeps only rows whose board is live and still on this gym,
 * and the next save drops the rest.
 */
export const gymFeaturedPlaylists = pgTable(
  'gym_featured_playlists',
  {
    gymId: bigint('gym_id', { mode: 'number' })
      .notNull()
      .references(() => gyms.id, { onDelete: 'cascade' }),
    /** The board a tap on this pick binds. */
    boardId: bigint('board_id', { mode: 'number' })
      .notNull()
      .references(() => userBoards.id, { onDelete: 'cascade' }),
    playlistId: bigint('playlist_id', { mode: 'bigint' })
      .notNull()
      .references(() => playlists.id, { onDelete: 'cascade' }),
    /** 0-based order across the whole gym. */
    position: smallint('position').notNull(),
    addedByUserId: text('added_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.gymId, table.boardId, table.playlistId] }),
    uniqueIndex('gym_featured_playlists_gym_position_idx').on(table.gymId, table.position),
    index('gym_featured_playlists_playlist_idx').on(table.playlistId),
    index('gym_featured_playlists_board_idx').on(table.boardId),
  ],
);

export type GymFeaturedPlaylist = typeof gymFeaturedPlaylists.$inferSelect;
