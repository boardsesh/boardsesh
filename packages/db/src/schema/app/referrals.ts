import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { ReferralCountTarget } from '@boardsesh/shared-schema/referrals';
import { users } from '../auth/users';

const time = (name: string) => timestamp(name, { withTimezone: true });
const account = (name: string) =>
  text(name)
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });
const optionalAccount = (name: string) => text(name).references(() => users.id, { onDelete: 'set null' });

export const referralAccounts = pgTable('referral_accounts', {
  userId: account('user_id').primaryKey(),
  username: text('username'),
  generatedName: text('generated_name'),
  shortName: text('short_name'),
  reminders: boolean('reminders').default(false).notNull(),
  celebrations: boolean('celebrations').default(false).notNull(),
  // Remains locked even when account deletion removes the original attribution.
  credited: boolean('credited').default(false).notNull(),
  dismissed: boolean('dismissed').default(false).notNull(),
});

// A retired name stays reserved, even after account deletion. Links cannot change owner.
export const referralNames = pgTable(
  'referral_names',
  {
    name: text('name').primaryKey(),
    userId: optionalAccount('user_id'),
    claimedAt: time('claimed_at').notNull().defaultNow(),
  },
  (table) => [
    index('referral_names_owner_idx').on(table.userId),
    check('referral_name_format', sql`${table.name} ~ '^[a-z0-9]{1,32}$'`),
  ],
);

export type StoredReferralRule = {
  id: string;
  target: 'signup' | 'activation' | 'retention';
  threshold: number;
  repeats: number;
  amountCents: number;
};

// Published rules are immutable. Keep the audit trail when a user closes their account.
export const referralDeals = pgTable(
  'referral_deals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: optionalAccount('user_id'),
    instagram: text('instagram').notNull(),
    name: text('name').notNull(),
    startsAt: time('starts_at').notNull(),
    endsAt: time('ends_at').notNull(),
    endedAt: time('ended_at'),
    currency: text('currency').notNull(),
    budgetCents: integer('budget_cents').notNull(),
    rules: jsonb('rules').$type<StoredReferralRule[]>().notNull(),
    applePageId: uuid('apple_page_id'),
  },
  (table) => [
    index('referral_deals_owner_idx').on(table.userId, table.startsAt),
    index('referral_deals_creator_idx').on(table.instagram, table.startsAt),
    check('referral_positive_budget', sql`${table.budgetCents} > 0 and ${table.endsAt} > ${table.startsAt}`),
  ],
);

export const referrals = pgTable(
  'referrals',
  {
    userId: account('user_id').primaryKey(),
    referrerId: account('referrer_id'),
    dealId: uuid('deal_id').references(() => referralDeals.id),
    signedUpAt: time('signed_up_at').notNull(),
    claimedAt: time('claimed_at').notNull().defaultNow(),
    activatedAt: time('activated_at'),
    retainedAt: time('retained_at'),
    excluded: boolean('excluded').default(false).notNull(),
    needsReview: boolean('needs_review').notNull().default(false),
    checkAfter: time('check_after').defaultNow(),
  },
  (table) => [
    index('referrals_by_owner').on(table.referrerId, table.dealId),
    index('referrals_by_deal').on(table.dealId),
    index('referrals_due').on(table.checkAfter),
    check('no_self_referrals', sql`${table.userId} <> ${table.referrerId}`),
  ],
);

export const referralBonuses = pgTable(
  'referral_bonuses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    dealId: uuid('deal_id')
      .notNull()
      .references(() => referralDeals.id),
    ruleId: uuid('rule_id').notNull(),
    occurrence: integer('occurrence').notNull(),
    amountCents: integer('amount_cents').notNull(),
    status: text('status').$type<'pending' | 'held' | 'approved' | 'rejected' | 'paid'>().notNull().default('pending'),
    belowTarget: boolean('below_target').notNull().default(false),
    reason: text('reason'),
    reference: text('reference'),
    paidAt: time('paid_at'),
  },
  (table) => [
    uniqueIndex('referral_occurrence').on(table.dealId, table.ruleId, table.occurrence),
    check(
      'referral_payment_details',
      sql`${table.status} <> 'paid' or (${table.reference} is not null and ${table.paidAt} is not null)`,
    ),
  ],
);

export const referralReviews = pgTable(
  'referral_reviews',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    adminId: optionalAccount('admin_id'),
    referredUserId: optionalAccount('referred_user_id'),
    dealId: uuid('deal_id')
      .notNull()
      .references(() => referralDeals.id),
    bonusId: uuid('bonus_id').references(() => referralBonuses.id),
    action: text('action').notNull(),
    reason: text('reason'),
    createdAt: time('created_at').notNull().defaultNow(),
  },
  (table) => [index('referral_audit_deal').on(table.dealId)],
);

export interface ReferralAlertItem {
  key: string;
  /** Deal goals only ever use a rule target; `contributors` is personal (Community builder). */
  target: ReferralCountTarget;
  threshold: number;
  groupSize: number;
  stage: 50 | 80 | 100;
  dealId: string | null;
}

// High-water marks survive delivery failures, opt-outs and corrections.
export const referralProgress = pgTable('referral_progress', {
  userId: account('user_id').primaryKey(),
  stages: jsonb('stages').$type<Record<string, number>>().notNull(),
});

export const referralAlerts = pgTable(
  'referral_alerts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: account('user_id'),
    items: jsonb('items').$type<ReferralAlertItem[]>().notNull(),
    createdAt: time('created_at').notNull().defaultNow(),
    queuedAt: time('queued_at'),
  },
  (table) => [
    index('referral_alerts_due')
      .on(table.createdAt)
      .where(sql`${table.queuedAt} is null`),
  ],
);
