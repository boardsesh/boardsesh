import { and, eq, sql } from 'drizzle-orm';
import type { JobDatabase } from '../jobs/types';
import { boardSharedSyncs } from '../schema/boards/unified';

export function climbOpinionWritesEnabled(mode = process.env.BOARDSESH_CLIMB_OPINIONS): boolean {
  return mode === 'write' || mode === 'read';
}

export function climbOpinionReadsEnabled(mode = process.env.BOARDSESH_CLIMB_OPINIONS): boolean {
  return mode === 'read';
}

// Like the weekly stats snapshot, this is a local checkpoint. It must be
// visible to both the CLI and batch worker, independent of their environments.
export const CLIMB_OPINION_BASELINE = { boardType: 'boardsesh', tableName: '__local_climb_opinion_baseline__' };

type Runner = Pick<JobDatabase, 'execute' | 'select'>;

async function lockGradePublication(tx: Runner): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(8719, 1)`);
}

/**
 * Freeze the last validated predictions in board_climb_grades before the
 * first backfill. The marker outlives read rollbacks and repeated backfills.
 * The legacy job is the only producer we hold. Other models retain their rows.
 */
export async function protectGradeBaseline(db: JobDatabase): Promise<void> {
  await db.transaction(async (tx) => {
    await lockGradePublication(tx);
    await tx
      .insert(boardSharedSyncs)
      .values({
        ...CLIMB_OPINION_BASELINE,
        // Use the same clock as boardsesh_ticks.created_at, avoiding CLI skew.
        lastSynchronizedAt: sql`to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .onConflictDoNothing();
  });
}

export async function gradeBaselineProtected(db: Runner): Promise<boolean> {
  const markers = await db
    .select({ tableName: boardSharedSyncs.tableName })
    .from(boardSharedSyncs)
    .where(
      and(
        eq(boardSharedSyncs.boardType, CLIMB_OPINION_BASELINE.boardType),
        eq(boardSharedSyncs.tableName, CLIMB_OPINION_BASELINE.tableName),
      ),
    );
  return markers.length > 0;
}

/** Serialize the last check with the cutover, inside the publication fence. */
export async function canPublishLegacyGrades(tx: Runner): Promise<boolean> {
  await lockGradePublication(tx);
  return !(await gradeBaselineProtected(tx));
}
