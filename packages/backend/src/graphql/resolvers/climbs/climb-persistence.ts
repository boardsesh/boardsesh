import { and, eq, sql } from 'drizzle-orm';
import type { NormalizedHoldRow } from '@boardsesh/db/queries';
import * as dbSchema from '@boardsesh/db/schema';
import type { db } from '../../../db/client';

type ClimbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The caller owns the transaction and its locks; these helpers never open a
 * separate transaction or perform network I/O. */
export async function insertClimbHolds(
  transaction: ClimbTransaction,
  boardType: string,
  climbUuid: string,
  holds: readonly NormalizedHoldRow[],
): Promise<void> {
  if (holds.length === 0) {
    return;
  }
  await transaction
    .insert(dbSchema.boardClimbHolds)
    .values(holds.map((hold) => ({ boardType, climbUuid, ...hold })))
    .onConflictDoNothing();
}

export async function replaceClimbHolds(
  transaction: ClimbTransaction,
  boardType: string,
  climbUuid: string,
  holds: readonly NormalizedHoldRow[],
): Promise<void> {
  await transaction
    .delete(dbSchema.boardClimbHolds)
    .where(and(eq(dbSchema.boardClimbHolds.boardType, boardType), eq(dbSchema.boardClimbHolds.climbUuid, climbUuid)));
  await insertClimbHolds(transaction, boardType, climbUuid, holds);
}

export async function seedClimbStats(
  transaction: ClimbTransaction,
  input: {
    boardType: string;
    climbUuid: string;
    angle: number;
    setterUsername: string | null;
    difficultyId?: number | null;
  },
  overwriteDifficulty = false,
): Promise<void> {
  const { difficultyId, setterUsername, ...identity } = input;
  const difficulty = difficultyId == null ? {} : { displayDifficulty: difficultyId, difficultyAverage: difficultyId };
  const insert = transaction.insert(dbSchema.boardClimbStats).values({
    ...identity,
    ...difficulty,
    ascensionistCount: 0,
    faUsername: setterUsername,
  });
  const target = [
    dbSchema.boardClimbStats.boardType,
    dbSchema.boardClimbStats.climbUuid,
    dbSchema.boardClimbStats.angle,
  ];
  if (overwriteDifficulty && difficultyId != null) {
    await insert.onConflictDoUpdate({ target, set: difficulty });
  } else {
    await insert.onConflictDoNothing({ target });
  }
}

/** Publishing makes existing draft stats/grades visible to every sync cursor. */
export async function restampPublishedClimbStats(
  transaction: ClimbTransaction,
  boardType: string,
  climbUuid: string,
): Promise<void> {
  await transaction
    .update(dbSchema.boardClimbStats)
    .set({ updatedAt: sql`now()`, syncSeq: sql`DEFAULT` })
    .where(and(eq(dbSchema.boardClimbStats.boardType, boardType), eq(dbSchema.boardClimbStats.climbUuid, climbUuid)));
  await transaction
    .update(dbSchema.boardClimbGrades)
    .set({ computedAt: sql`now()`, syncSeq: sql`DEFAULT` })
    .where(and(eq(dbSchema.boardClimbGrades.boardType, boardType), eq(dbSchema.boardClimbGrades.climbUuid, climbUuid)));
}
