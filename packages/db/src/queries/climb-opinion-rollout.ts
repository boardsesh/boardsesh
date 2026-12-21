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

const guardSeen = { boardType: 'boardsesh', tableName: '__local_grade_guard_seen__' };
// Match boardsesh_ticks.created_at, avoiding CLI and worker clock skew.
const utcNow = sql`to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export class RolloutError extends Error {}

/** Recorded only by a successful, fenced batch publication, never a manual CLI run. */
export async function recordGradeGuardSeen(tx: JobDatabase): Promise<void> {
  await tx
    .insert(boardSharedSyncs)
    .values({ ...guardSeen, lastSynchronizedAt: utcNow })
    .onConflictDoUpdate({
      target: [boardSharedSyncs.boardType, boardSharedSyncs.tableName],
      set: { lastSynchronizedAt: utcNow },
    });
}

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
    if (await gradeBaselineProtected(tx)) {
      return;
    }
    const [proof] = await tx
      .select({
        recent: sql<boolean>`${boardSharedSyncs.lastSynchronizedAt}::timestamptz
      BETWEEN clock_timestamp() - interval '36 hours' AND clock_timestamp()`,
      })
      .from(boardSharedSyncs)
      .where(
        and(eq(boardSharedSyncs.boardType, guardSeen.boardType), eq(boardSharedSyncs.tableName, guardSeen.tableName)),
      );
    if (!proof?.recent) {
      throw new RolloutError(
        'Require a successful guarded grade publication by the batch worker within 36 hours before --prepare.',
      );
    }
    await tx
      .insert(boardSharedSyncs)
      .values({
        ...CLIMB_OPINION_BASELINE,
        lastSynchronizedAt: utcNow,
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
