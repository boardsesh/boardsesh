import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';
import { gyms } from './gyms';

/**
 * `open`: the network has no password. `shared`: climbers at the gym can read it.
 * `ask_staff`: it has one, and the app doesn't know it.
 */
export const GYM_GUEST_WIFI_PASSWORD_ACCESS = ['open', 'shared', 'ask_staff'] as const;

/**
 * A gym's guest Wi-Fi (docs/product/gym-guest-wifi.md), at most one network per gym.
 *
 * Its own table on purpose, never columns on `gyms`: whole-row reads, the gym MCP and
 * the map would carry it along. Select its columns by name, and `password_encrypted`
 * only to answer `revealGymGuestWifiPassword`.
 *
 * A row is deleted, never hidden, when the gym is removed or another owner runs it.
 */
export const gymGuestWifi = pgTable(
  'gym_guest_wifi',
  {
    gymId: bigint('gym_id', { mode: 'number' })
      .primaryKey()
      .references(() => gyms.id, { onDelete: 'cascade' }),
    /** As the router broadcasts it, spaces included. */
    ssid: text('ssid').notNull(),
    passwordAccess: text('password_access', { enum: GYM_GUEST_WIFI_PASSWORD_ACCESS }).notNull(),
    /** AES-256-GCM under `GYM_WIFI_SECRET`. Only a `shared` one is ever stored. */
    passwordEncrypted: text('password_encrypted'),
    /** Never told to climbers. */
    savedBy: text('saved_by').references(() => users.id, { onDelete: 'set null' }),
    savedAt: timestamp('saved_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('gym_guest_wifi_ssid_check', sql`octet_length(${table.ssid}) BETWEEN 1 AND 32`),
    check('gym_guest_wifi_access_check', sql`${table.passwordAccess} IN ('open', 'shared', 'ask_staff')`),
    check(
      'gym_guest_wifi_password_check',
      sql`(${table.passwordAccess} = 'shared') = (${table.passwordEncrypted} IS NOT NULL)`,
    ),
  ],
);

export type GymGuestWifiRow = typeof gymGuestWifi.$inferSelect;
