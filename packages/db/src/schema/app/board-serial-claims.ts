import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';
import { userBoards } from './boards';
import { gyms } from './gyms';

// Kept separate from directory reports. Board creators and gym staff can read
// those notes, whereas a serial claim belongs only in the global admin queue.
// Keep a pending claim reviewable after account or target deletion so its
// private attachment can still be discarded.
export const boardSerialClaims = pgTable(
  'board_serial_claims',
  {
    uuid: uuid('uuid').defaultRandom().primaryKey(),
    gymId: bigint('gym_id', { mode: 'number' }).references(() => gyms.id, { onDelete: 'set null' }),
    boardId: bigint('board_id', { mode: 'number' }).references(() => userBoards.id, { onDelete: 'set null' }),
    claimantId: text('claimant_id').references(() => users.id, { onDelete: 'set null' }),
    serialNumber: text('serial_number'),
    hasPhoto: boolean('has_photo').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    reviewedBy: text('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at'),
  },
  (table) => [
    uniqueIndex('board_serial_claims_one_pending')
      .on(table.gymId, table.boardId, table.claimantId)
      .where(sql`${table.reviewedAt} IS NULL`),
    index('board_serial_claims_pending')
      .on(table.createdAt)
      .where(sql`${table.reviewedAt} IS NULL`),
    check(
      'board_serial_claims_serial_pending',
      sql`(${table.reviewedAt} IS NULL) = (${table.serialNumber} IS NOT NULL)`,
    ),
  ],
);
