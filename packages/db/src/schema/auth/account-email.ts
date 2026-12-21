import { pgTable, text, timestamp, primaryKey, index } from 'drizzle-orm/pg-core';
import { users } from './users';

export type EmailProofSource = 'apple' | 'google' | 'reset' | 'first-password' | 'confirmation' | 'change';

// Historical users.emailVerified includes automatic registration timestamps.
// Only these address-bound records can satisfy the required policy.
export const accountEmailProofs = pgTable('account_email_proofs', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  source: text('source').$type<EmailProofSource>().notNull(),
  verifiedAt: timestamp('verified_at', { withTimezone: true }).notNull().defaultNow(),
});

// Keep anonymous resends separate from password-authorized address changes.
// Replacing a row invalidates its previous single-use link.
export const accountEmailRequests = pgTable(
  'account_email_requests',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text('purpose').$type<'verify' | 'change'>().notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    currentEmail: text('current_email').notNull(),
    recipient: text('recipient').notNull(),
    passwordVersion: text('password_version'),
    proofAt: timestamp('proof_at', { withTimezone: true }),
    locale: text('locale').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.purpose] }),
    index('account_email_requests_expiry_idx').on(table.expiresAt),
  ],
);
