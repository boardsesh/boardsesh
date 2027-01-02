import { bigint, index, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';
import { userBoards } from './boards';
import { gyms } from './gyms';

/** `eddystone`: a beacon, known by its Eddystone-UID. `name`: anything else that stays put, such as a TV. */
export const GYM_BEACON_KINDS = ['eddystone', 'name'] as const;

/**
 * Gym beacons (docs/product/gym-beacons.md): Bluetooth devices that never leave
 * a gym, registered by its staff so the app knows where a climber is.
 *
 * A board that leaves the gym keeps its row here. Boards are soft-deleted and
 * their `gym_id` set null, so the cascade rarely fires: the public file only
 * takes rows whose board is still listed at this gym.
 */
export const gymBeacons = pgTable(
  'gym_beacons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gymId: bigint('gym_id', { mode: 'number' })
      .notNull()
      .references(() => gyms.id, { onDelete: 'cascade' }),
    /** The board it is next to. Null for reception: it says which gym, not which board. */
    boardId: bigint('board_id', { mode: 'number' }).references(() => userBoards.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: GYM_BEACON_KINDS }).notNull(),
    /** As `parseBeaconIdentity` in @boardsesh/gym-beacons writes it: 32 hex characters, or the advertised name. */
    identity: varchar('identity', { length: 64 }).notNull(),
    /** What the phone called the device when staff picked it. Only staff see it. */
    deviceName: varchar('device_name', { length: 64 }),
    addedByUserId: text('added_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Two devices that broadcast the same can't be told apart, so a gym has each once.
    uniqueIndex('gym_beacons_gym_identity_idx').on(table.gymId, table.kind, table.identity),
    index('gym_beacons_board_idx').on(table.boardId),
  ],
);

export type GymBeaconRow = typeof gymBeacons.$inferSelect;
