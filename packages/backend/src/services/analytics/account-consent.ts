import { desc, eq } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { AnalyticsConsent } from '@boardsesh/shared-schema';
import { isAnalyticsConsentChoice, isConsentSource } from '@boardsesh/consent';
import * as dbSchema from '@boardsesh/db/schema';

/** The primary pool or a transaction on it: both are a `PgDatabase`. */
type DrizzleExecutor = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

export type ConsentEventRow = Pick<
  dbSchema.UserAnalyticsConsentEvent,
  'analytics' | 'version' | 'copyVersion' | 'source' | 'decidedAt'
>;

export function toAnalyticsConsent(row: ConsentEventRow): AnalyticsConsent {
  // The table's CHECK constraints make both of these unreachable; the guards
  // narrow `text` to the wire unions without a cast.
  if (!isAnalyticsConsentChoice(row.analytics) || !isConsentSource(row.source)) {
    throw new Error('user_analytics_consent_events row holds a value outside its CHECK constraint');
  }
  return {
    analytics: row.analytics,
    version: row.version,
    source: row.source,
    decidedAt: row.decidedAt.toISOString(),
  };
}

export const consentColumns = {
  analytics: dbSchema.userAnalyticsConsentEvents.analytics,
  version: dbSchema.userAnalyticsConsentEvents.version,
  copyVersion: dbSchema.userAnalyticsConsentEvents.copyVersion,
  source: dbSchema.userAnalyticsConsentEvents.source,
  decidedAt: dbSchema.userAnalyticsConsentEvents.decidedAt,
};

/**
 * The account's current answer: the newest row. `setAnalyticsConsent` keeps a
 * user's rows at least 1 ms apart, so `id` only breaks a tie for rows written
 * some other way (a manual fix), in insert order.
 */
export async function readLatestConsent(executor: DrizzleExecutor, userId: string): Promise<ConsentEventRow | null> {
  const [latest] = await executor
    .select(consentColumns)
    .from(dbSchema.userAnalyticsConsentEvents)
    .where(eq(dbSchema.userAnalyticsConsentEvents.userId, userId))
    .orderBy(desc(dbSchema.userAnalyticsConsentEvents.decidedAt), desc(dbSchema.userAnalyticsConsentEvents.id))
    .limit(1);
  return latest ?? null;
}
