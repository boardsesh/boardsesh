import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, primaryKey, text, timestamp, varchar } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

/** Global release advice settings. Clearing a warning preserves the row and its history timestamps. */
export const nativeReleasePolicies = pgTable(
  'native_release_policies',
  {
    platform: varchar('platform', { length: 10 }).notNull(),
    nativeVersion: varchar('native_version', { length: 50 }).notNull(),
    bad: boolean('bad').default(false).notNull(),
    firstFixedVersion: varchar('first_fixed_version', { length: 50 }),
    reason: varchar('reason', { length: 1000 }),
    setBy: text('set_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.platform, table.nativeVersion] }),
    check('native_release_policies_platform_check', sql`${table.platform} IN ('ios', 'android')`),
    check(
      'native_release_policies_native_version_check',
      sql`${table.nativeVersion} ~ '^(0|[1-9][0-9]*)[.](0|[1-9][0-9]*)[.](0|[1-9][0-9]*)$'`,
    ),
    check(
      'native_release_policies_fixed_version_check',
      sql`${table.firstFixedVersion} IS NULL OR ${table.firstFixedVersion} ~ '^(0|[1-9][0-9]*)[.](0|[1-9][0-9]*)[.](0|[1-9][0-9]*)$'`,
    ),
  ],
);
