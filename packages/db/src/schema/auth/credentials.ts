import { pgTable, text, timestamp, boolean, integer } from 'drizzle-orm/pg-core';
import { users } from './users';

// User credentials for email/password authentication
// Kept separate from NextAuth users table to maintain adapter compatibility
export const userCredentials = pgTable('user_credentials', {
  userId: text('user_id')
    .notNull()
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// User profiles for display name and avatar customization
export const userProfiles = pgTable('user_profiles', {
  userId: text('user_id')
    .notNull()
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  isPrivate: boolean('is_private').default(false).notNull(),
  privacyRevision: integer('privacy_revision').default(0).notNull(),
  privacyOnboardingVersion: integer('privacy_onboarding_version').default(0).notNull(),
  defaultSessionAudience: text('default_session_audience').$type<'public' | 'followers' | 'invite_only' | 'only_me'>(),
  // Board-facing surfaces (wall feed, leaderboard, live roster) show this climber
  // as anonymous on every board they don't own. Read-time only: ticks and
  // board history are stored and counted exactly as before.
  anonymousOnForeignBoards: boolean('anonymous_on_foreign_boards').default(false).notNull(),
  displayName: text('display_name'), // Custom display name (optional, falls back to users.name)
  avatarUrl: text('avatar_url'), // URL to avatar image (S3 or external)
  instagramUrl: text('instagram_url'), // Instagram profile URL (optional)
  // The "Bring your logbook" offer (recordLogbookImportOffer). Shown is set
  // once, by the first SHOWN, and never moves: the offer is never made again.
  // The outcome is the climber's last answer to it.
  logbookImportOfferShownAt: timestamp('logbook_import_offer_shown_at', { withTimezone: true }),
  logbookImportOfferOutcome: text('logbook_import_offer_outcome').$type<'started' | 'declined'>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});
