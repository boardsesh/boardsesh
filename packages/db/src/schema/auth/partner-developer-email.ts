import { and, gte, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { bigserial, check, integer, pgTable, primaryKey, text, timestamp, index } from 'drizzle-orm/pg-core';
import { users } from './users';
import { oauthClient, oauthConnections } from './partner-oauth';

/** Independent proof: legacy users.emailVerified may have been stamped without email ownership. */
export const partnerDeveloperEmails = pgTable('partner_developer_emails', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  tokenHash: text('token_hash'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  /**
   * When the last proof email was asked for; it starts the one-minute resend wait.
   * Null when none was: an admin's vouch writes the row without one.
   */
  requestedAt: timestamp('requested_at', { withTimezone: true }),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
});

/**
 * One row per developer proof email sent, for the caps that count across
 * accounts (`PARTNER_EMAIL_PROOF_LIMITS` in the backend): per address and per
 * inbox a day, per client network and per email domain an hour, and in all an
 * hour. Each is an HMAC-SHA-256 under a key from the partner keyring, never the
 * address, domain or network itself, and no account is named, so deleting or
 * making accounts never resets a count. Rows older than two days are pruned
 * when the next proof is requested.
 */
export const partnerDeveloperEmailSends = pgTable(
  'partner_developer_email_sends',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    /** The inbox: `+tags` dropped, Gmail dots folded. */
    recipientHash: text('recipient_hash').notNull(),
    /** The address as the account stores it. */
    addressHash: text('address_hash').notNull(),
    domainHash: text('domain_hash').notNull(),
    /** The client network that asked; null when it was not known. */
    networkHash: text('network_hash'),
    sentAt: timestamp('sent_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('partner_developer_email_sends_recipient_idx').on(table.recipientHash, table.sentAt),
    index('partner_developer_email_sends_address_idx').on(table.addressHash, table.sentAt),
    index('partner_developer_email_sends_domain_idx').on(table.domainHash, table.sentAt),
    index('partner_developer_email_sends_network_idx').on(table.networkHash, table.sentAt),
    index('partner_developer_email_sends_sent_at_idx').on(table.sentAt),
    check('partner_developer_email_sends_recipient_hash', sql`${table.recipientHash} ~ '^[0-9a-f]{64}$'`),
    check('partner_developer_email_sends_address_hash', sql`${table.addressHash} ~ '^[0-9a-f]{64}$'`),
    check('partner_developer_email_sends_domain_hash', sql`${table.domainHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'partner_developer_email_sends_network_hash',
      sql`${table.networkHash} IS NULL OR ${table.networkHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export const PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS = 10;

/** Written with first successful code redemption; SMTP never participates in token issuance. */
export const partnerConnectionNotices = pgTable(
  'partner_connection_notices',
  {
    connectionId: text('connection_id')
      .notNull()
      .references(() => oauthConnections.id, { onDelete: 'cascade' }),
    generation: integer('generation').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).defaultNow().notNull(),
    attempts: integer('attempts').default(0).notNull(),
  },
  (table) => ({
    identity: primaryKey({ columns: [table.connectionId, table.generation] }),
    // Index DDL requires a literal threshold, not a prepared-statement parameter.
    pending: index('partner_connection_notices_pending_idx')
      .on(table.nextAttemptAt)
      .where(
        and(isNull(table.deliveredAt), lt(table.attempts, sql.raw(String(PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS))))!,
      ),
    deliveredRetention: index('partner_connection_notices_delivered_retention_idx')
      .on(table.deliveredAt)
      .where(isNotNull(table.deliveredAt)),
    failedRetention: index('partner_connection_notices_failed_retention_idx')
      .on(table.nextAttemptAt)
      .where(
        and(isNull(table.deliveredAt), gte(table.attempts, sql.raw(String(PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS))))!,
      ),
  }),
);
