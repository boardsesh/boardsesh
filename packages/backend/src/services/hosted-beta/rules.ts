import { desc, eq } from 'drizzle-orm';
import { climbVideoRulesAcceptances as acceptances } from '@boardsesh/db/schema';
import { CLIMB_VIDEO_RULES_VERSION } from '@boardsesh/shared-schema';
import { db } from '../../db/client';

/** The latest version of the rules for videos that this climber agreed to. Null before their first. */
export async function acceptedRulesVersion(userId: string): Promise<number | null> {
  const [latest] = await db
    .select({ version: acceptances.version })
    .from(acceptances)
    .where(eq(acceptances.userId, userId))
    .orderBy(desc(acceptances.version))
    .limit(1);
  return latest?.version ?? null;
}

/** Whether that is enough to post now. A newer one is too, while an older backend still answers. */
export const countsAsAccepted = (version: number | null) => version !== null && version >= CLIMB_VIDEO_RULES_VERSION;

/** Agreeing again keeps the first time. */
export async function acceptRules(userId: string, version: number): Promise<void> {
  await db.insert(acceptances).values({ userId, version }).onConflictDoNothing();
}
