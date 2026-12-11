import { sql } from 'drizzle-orm';
import { bigserial, check, index, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from './users';

/**
 * Partner developer moderation (docs/integrations/integration-platform.md,
 * "Pausing registration and banning a developer"). Backend-only: the web role
 * can neither read nor write these (`BACKEND_ONLY_PARTNER_TABLES`).
 */

/**
 * A developer-level ban, one row per ban. A ban in force has no `lifted_at`;
 * lifting it fills `lifted_at`, `lifted_by` and `lift_reason` and keeps the row,
 * so the history stays. At most one ban per account is in force at a time.
 *
 * No foreign keys, like the audit tables: the row outlives the admin who made
 * it and the banned account itself. Deleting the account must not lift the
 * ban, so `email_digest` keeps a keyed digest of the account's normalized
 * address (`pb1.<keyring version>.<hex>`, HMAC under a key derived from
 * `PARTNER_OAUTH_SECRETS`; never the address) and a new account with the same
 * address is refused while the ban is in force (`auth/partner/developer-ban.ts`).
 *
 * With no foreign key to `users`, the account-email audit
 * (`auth/email-audit/evidence.ts`) never sees a ban as a referencing row, so it
 * never counts as the banned account's own data: a ban is something another
 * person did to the account, like a granted community role. The app rows below
 * (`partner_app_registrations`) keep their key and count as own data: the
 * developer registered those apps.
 */
export const partnerDeveloperBans = pgTable(
  'partner_developer_bans',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: text('user_id').notNull(),
    emailDigest: text('email_digest'),
    reason: text('reason').notNull(),
    bannedBy: text('banned_by').notNull(),
    bannedAt: timestamp('banned_at', { withTimezone: true }).defaultNow().notNull(),
    liftedAt: timestamp('lifted_at', { withTimezone: true }),
    liftedBy: text('lifted_by'),
    liftReason: text('lift_reason'),
  },
  (table) => [
    uniqueIndex('partner_developer_bans_in_force_idx')
      .on(table.userId)
      .where(sql`${table.liftedAt} IS NULL`),
    index('partner_developer_bans_user_history_idx').on(table.userId, table.bannedAt),
    index('partner_developer_bans_email_in_force_idx')
      .on(table.emailDigest)
      .where(sql`${table.liftedAt} IS NULL`),
    check(
      'partner_developer_bans_lift_complete',
      sql`(${table.liftedAt} IS NULL) = (${table.liftedBy} IS NULL) AND (${table.liftedAt} IS NULL) = (${table.liftReason} IS NULL)`,
    ),
  ],
);

/**
 * Every app a developer registered, written in the registration's own
 * transaction. No foreign key to `oauth_client`: a deleted app keeps its row,
 * so the rolling registration limit counts it and delete-and-recreate cannot
 * get round the limit.
 */
export const partnerAppRegistrations = pgTable(
  'partner_app_registrations',
  {
    clientId: text('client_id').primaryKey(),
    developerUserId: text('developer_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    registeredAt: timestamp('registered_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('partner_app_registrations_developer_idx').on(table.developerUserId, table.registeredAt)],
);

export const PARTNER_APP_SUSPENSION_ACTIONS = ['suspend', 'unsuspend'] as const;
export type PartnerAppSuspensionAction = (typeof PARTNER_APP_SUSPENSION_ACTIONS)[number];

/**
 * Who suspended or unsuspended an app, and why. No foreign keys, like
 * `partner_app_cap_audit`: the record outlives the app, its owner and the admin.
 */
export const partnerAppSuspensionAudit = pgTable(
  'partner_app_suspension_audit',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    clientId: text('client_id').notNull(),
    ownerUserId: text('owner_user_id'),
    action: text('action').$type<PartnerAppSuspensionAction>().notNull(),
    actorUserId: text('actor_user_id').notNull(),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('partner_app_suspension_audit_client_history_idx').on(table.clientId, table.createdAt),
    index('partner_app_suspension_audit_owner_idx').on(table.ownerUserId),
    check('partner_app_suspension_audit_action', sql`${table.action} IN ('suspend', 'unsuspend')`),
  ],
);

/**
 * What the developer's email proof held before an admin vouched for it:
 * `none` (never asked), `requested` (a link was sent to this same address and
 * never confirmed) or `other_address` (the last proof or link was for an
 * address the account no longer has).
 */
export const PARTNER_DEVELOPER_EMAIL_PREVIOUS_PROOFS = ['none', 'requested', 'other_address'] as const;
export type PartnerDeveloperEmailPreviousProof = (typeof PARTNER_DEVELOPER_EMAIL_PREVIOUS_PROOFS)[number];

/**
 * Every time an admin marked a developer's email as verified in place of the
 * emailed link (`verifyPartnerDeveloperEmail` in the backend's
 * `auth/partner/moderation.ts`): who, for which account, why, and what the
 * proof held before. A vouch for an address already proven writes nothing, so
 * every row is a change.
 *
 * No foreign keys, like the other audit tables: the row outlives the admin and
 * the developer's account. So it keeps the vouched address only as the keyed
 * digest a ban keeps (`pb1.<keyring version>.<hex>`, `developer-ban.ts`), never
 * the address itself.
 */
export const partnerDeveloperEmailVouches = pgTable(
  'partner_developer_email_vouches',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: text('user_id').notNull(),
    emailDigest: text('email_digest').notNull(),
    previousProof: text('previous_proof').$type<PartnerDeveloperEmailPreviousProof>().notNull(),
    actorUserId: text('actor_user_id').notNull(),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('partner_developer_email_vouches_user_history_idx').on(table.userId, table.createdAt),
    check(
      'partner_developer_email_vouches_previous_proof',
      sql`${table.previousProof} IN ('none', 'requested', 'other_address')`,
    ),
  ],
);
