import { v4 as uuidv4 } from 'uuid';
import { and, count, eq, gt, inArray, max, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompCategoryRow, CompEntrantRow } from '@boardsesh/db/schema';
import type { DbTransaction } from '../../../db/after-commit';
import { compBadInput, compConflict, compNotFound, type CompExecutor } from './access';
import { COMP_LIMITS } from './setup-writes';

/**
 * The entrant writes a host's roster edits (entrant-mutations.ts) and a
 * climber's own entry (entry-mutations.ts) share, so both follow one set of
 * rules: when a category takes entries, which divisions still take them, the
 * 200-climber limit, and how the running order closes up behind a removal.
 */

type CategoryStatus = CompCategoryRow['status'];

export const SETUP_STATUSES: readonly CategoryStatus[] = ['draft', 'ready'];
export const OPEN_STATUSES: readonly CategoryStatus[] = ['draft', 'ready', 'live', 'paused'];

export function assertCategoryIn(
  category: CompCategoryRow,
  statuses: readonly CategoryStatus[],
  message: string,
): void {
  if (!statuses.includes(category.status)) {
    throw compConflict(message);
  }
}

export async function categoryUuidOfEntrant(executor: CompExecutor, entrantUuid: string): Promise<string | null> {
  const [row] = await executor
    .select({ categoryUuid: dbSchema.compCategories.uuid })
    .from(dbSchema.compEntrants)
    .innerJoin(dbSchema.compCategories, eq(dbSchema.compCategories.id, dbSchema.compEntrants.categoryId))
    .where(eq(dbSchema.compEntrants.uuid, entrantUuid))
    .limit(1);
  return row?.categoryUuid ?? null;
}

export async function loadEntrant(tx: DbTransaction, category: CompCategoryRow, entrantUuid: string) {
  const [entrant] = await tx
    .select()
    .from(dbSchema.compEntrants)
    .where(and(eq(dbSchema.compEntrants.uuid, entrantUuid), eq(dbSchema.compEntrants.categoryId, category.id)))
    .limit(1);
  if (!entrant) {
    throw compNotFound();
  }
  return entrant;
}

/** The category's divisions by uuid, with whether each still takes walk-ins. */
export async function loadDivisionsForEntry(tx: DbTransaction, category: CompCategoryRow) {
  const divisions = await tx
    .select({
      id: dbSchema.compDivisions.id,
      uuid: dbSchema.compDivisions.uuid,
      startRungPosition: dbSchema.compDivisions.startRungPosition,
    })
    .from(dbSchema.compDivisions)
    .where(eq(dbSchema.compDivisions.categoryId, category.id));
  // The furthest place on the ladder that has been lit, spares counted: a
  // division has started once the ladder reaches its start rung, whichever
  // climb (the rung or a spare standing in for it) was put up there.
  let furthestLitPosition = 0;
  if (category.status === 'live' || category.status === 'paused') {
    const [{ position }] = await tx
      .select({ position: max(dbSchema.compRungs.position) })
      .from(dbSchema.compRungs)
      .where(
        and(
          eq(dbSchema.compRungs.categoryId, category.id),
          inArray(dbSchema.compRungs.state, ['live', 'done', 'skipped']),
        ),
      );
    furthestLitPosition = position ?? 0;
  }
  return new Map(
    divisions.map((division) => [
      division.uuid,
      { id: division.id, takesWalkIns: division.startRungPosition > furthestLitPosition },
    ]),
  );
}

/** One climber to add. `userId` links the entry to an account: the climber joining themselves. */
export type EntrantLine = { divisionUuid: string; screenName: string; userId?: string };

/** Add climbers at the end of the running order, all or none. Returns the rows added, in line order. */
export async function insertEntrants(
  tx: DbTransaction,
  category: CompCategoryRow,
  nameConsent: boolean,
  lines: EntrantLine[],
): Promise<CompEntrantRow[]> {
  assertCategoryIn(category, OPEN_STATUSES, 'This category has finished.');
  const divisions = await loadDivisionsForEntry(tx, category);
  const divisionIds = lines.map((line, index) => {
    const division = divisions.get(line.divisionUuid);
    if (!division) {
      throw compBadInput(`Line ${index + 1}: pick a division of this category.`);
    }
    if (!division.takesWalkIns) {
      throw compConflict(`Line ${index + 1}: that division has started. Add climbers before its first climb is lit.`);
    }
    return division.id;
  });
  const [{ entrantCount, lastOrder }] = await tx
    .select({ entrantCount: count(), lastOrder: max(dbSchema.compEntrants.runningOrder) })
    .from(dbSchema.compEntrants)
    .where(eq(dbSchema.compEntrants.categoryId, category.id));
  if (entrantCount + lines.length > COMP_LIMITS.entrantsPerCategory) {
    throw compConflict(`A category holds at most ${COMP_LIMITS.entrantsPerCategory} climbers.`);
  }
  return tx
    .insert(dbSchema.compEntrants)
    .values(
      lines.map((line, index) => ({
        uuid: uuidv4(),
        categoryId: category.id,
        divisionId: divisionIds[index],
        screenName: line.screenName,
        nameConsent,
        userId: line.userId ?? null,
        runningOrder: (lastOrder ?? 0) + index + 1,
      })),
    )
    .returning();
}

/** Delete an entrant that has no scores yet (before the category starts) and close the running order behind them. */
export async function deleteEntrantBeforeStart(
  tx: DbTransaction,
  category: CompCategoryRow,
  entrant: Pick<CompEntrantRow, 'id' | 'runningOrder'>,
): Promise<void> {
  await tx.delete(dbSchema.compEntrants).where(eq(dbSchema.compEntrants.id, entrant.id));
  await tx
    .update(dbSchema.compEntrants)
    .set({ runningOrder: sql`${dbSchema.compEntrants.runningOrder} - 1` })
    .where(
      and(
        eq(dbSchema.compEntrants.categoryId, category.id),
        gt(dbSchema.compEntrants.runningOrder, entrant.runningOrder),
      ),
    );
}
