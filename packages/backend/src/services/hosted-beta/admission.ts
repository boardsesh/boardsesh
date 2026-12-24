import { and, eq, sql } from 'drizzle-orm';
import { climbReferenceReadableCondition, sprayClimbVisibilityCondition } from '@boardsesh/db/queries';
import { boardClimbs, users } from '@boardsesh/db/schema';
import { db } from '../../db/client';

export type ClimbTarget = { boardName: string; climbUuid: string };
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** This climber may open the climb in `board_climbs`, and see its name. */
export const openableClimbCondition = (userId: string | null | undefined) =>
  and(
    climbReferenceReadableCondition({ boardType: boardClimbs.boardType, climbUuid: boardClimbs.uuid }, userId),
    sprayClimbVisibilityCondition(boardClimbs, userId),
  );

/** Finds the climb only while this climber may open it. */
export function readableClimbQuery(
  database: Pick<typeof db, 'select'>,
  { boardName, climbUuid }: ClimbTarget,
  userId: string,
) {
  return database
    .select({ uuid: boardClimbs.uuid })
    .from(boardClimbs)
    .where(and(eq(boardClimbs.boardType, boardName), eq(boardClimbs.uuid, climbUuid), openableClimbCondition(userId)))
    .limit(1);
}

/**
 * Runs `admit` while the account, the climb and the account's other uploads
 * cannot change under it. Null when the account or the climb is gone or closed.
 */
export function admitUpload<T>(climb: ClimbTarget, userId: string, admit: (tx: Transaction) => Promise<T>) {
  return db.transaction(async (tx) => {
    // Serialize quota decisions across replicas and concurrent device requests.
    // The lock is released before talking to the Worker.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${0x42455441}, hashtext(${userId}))`);
    // Acquire the owner's FK lock before the climb, matching account deletion.
    // Otherwise an upload on the owner's own draft could deadlock with erasure.
    const [owner] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('key share');
    if (!owner) {
      return null;
    }
    // deleteClimb and deleteDraftClimb lock this row before detaching clips.
    // Either the upload is included in that cleanup or admission sees no climb.
    const [readable] = await readableClimbQuery(tx, climb, userId).for('key share');
    return readable ? admit(tx) : null;
  });
}
