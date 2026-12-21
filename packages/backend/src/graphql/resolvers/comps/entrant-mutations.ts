import { v4 as uuidv4 } from 'uuid';
import { and, count, eq, gt, inArray, max, sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompCategoryRow } from '@boardsesh/db/schema';
import type { DbTransaction } from '../../../db/after-commit';
import {
  AddCompEntrantInputSchema,
  AddCompEntrantsInputSchema,
  SetCompEntrantStatusArgsSchema,
  SetCompRunningOrderArgsSchema,
  UpdateCompEntrantInputSchema,
  UUIDSchema,
} from '../../../validation/schemas';
import { validateInput } from '../shared/helpers';
import { compBadInput, compConflict, compNotFound } from './access';
import { COMP_LIMITS, runCategoryWrite, type CategoryWriteOptions } from './setup-writes';

/**
 * Writes to a category's entrants (docs/product/gym-comps.md, "Entrants").
 * Hosts type the names; joining with an account comes later. When each write
 * is allowed:
 *
 * - Add a climber (hosts): until the category finishes. Once it is live, only
 *   while their division's start rung has not been lit (a late entry before
 *   their first climb).
 * - Change a name or the consent, or the running order (hosts): until the
 *   category finishes.
 * - Change a division or remove a climber (hosts): draft or ready.
 * - Check in, mark a no-show, or back to registered (hosts and judges): until
 *   the category finishes.
 *
 * None of them moves the category's revision: that token guards running the
 * category, and a check-in must never make the host's next move fail.
 */

type InputArgs = { input: unknown };
type CategoryStatus = CompCategoryRow['status'];

const SETUP_STATUSES: readonly CategoryStatus[] = ['draft', 'ready'];
const OPEN_STATUSES: readonly CategoryStatus[] = ['draft', 'ready', 'live', 'paused'];

const HOST_ENTRANT_WRITE: CategoryWriteOptions = { bumpsRevision: false };
const STAFF_ENTRANT_WRITE: CategoryWriteOptions = { bumpsRevision: false, writer: 'staff' };

function assertCategoryIn(category: CompCategoryRow, statuses: readonly CategoryStatus[], message: string): void {
  if (!statuses.includes(category.status)) {
    throw compConflict(message);
  }
}

async function categoryUuidOfEntrant(tx: DbTransaction, entrantUuid: string): Promise<string | null> {
  const [row] = await tx
    .select({ categoryUuid: dbSchema.compCategories.uuid })
    .from(dbSchema.compEntrants)
    .innerJoin(dbSchema.compCategories, eq(dbSchema.compCategories.id, dbSchema.compEntrants.categoryId))
    .where(eq(dbSchema.compEntrants.uuid, entrantUuid))
    .limit(1);
  return row?.categoryUuid ?? null;
}

async function loadEntrant(tx: DbTransaction, category: CompCategoryRow, entrantUuid: string) {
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
async function loadDivisionsForEntry(tx: DbTransaction, category: CompCategoryRow) {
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

/** Add climbers at the end of the running order, all or none. */
async function insertEntrants(
  tx: DbTransaction,
  category: CompCategoryRow,
  nameConsent: boolean,
  lines: Array<{ divisionUuid: string; screenName: string }>,
): Promise<void> {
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
  await tx.insert(dbSchema.compEntrants).values(
    lines.map((line, index) => ({
      uuid: uuidv4(),
      categoryId: category.id,
      divisionId: divisionIds[index],
      screenName: line.screenName,
      nameConsent,
      runningOrder: (lastOrder ?? 0) + index + 1,
    })),
  );
}

async function addCompEntrant(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const validated = validateInput(AddCompEntrantInputSchema, input, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    async () => validated.categoryUuid,
    ({ tx, category }) =>
      insertEntrants(tx, category, validated.nameConsent, [
        { divisionUuid: validated.divisionUuid, screenName: validated.screenName },
      ]),
    HOST_ENTRANT_WRITE,
  );
  return comp;
}

async function addCompEntrants(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const validated = validateInput(AddCompEntrantsInputSchema, input, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    async () => validated.categoryUuid,
    ({ tx, category }) => insertEntrants(tx, category, validated.nameConsent, validated.entrants),
    HOST_ENTRANT_WRITE,
  );
  return comp;
}

async function updateCompEntrant(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const validated = validateInput(UpdateCompEntrantInputSchema, input, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    (tx) => categoryUuidOfEntrant(tx, validated.entrantUuid),
    async ({ tx, category }) => {
      assertCategoryIn(category, OPEN_STATUSES, 'This category has finished.');
      const entrant = await loadEntrant(tx, category, validated.entrantUuid);
      const changes: Partial<typeof dbSchema.compEntrants.$inferInsert> = {};
      if (validated.screenName !== undefined) {
        changes.screenName = validated.screenName;
      }
      if (validated.nameConsent !== undefined) {
        changes.nameConsent = validated.nameConsent;
      }
      if (validated.divisionUuid !== undefined) {
        assertCategoryIn(category, SETUP_STATUSES, 'A climber changes division only before the category starts.');
        const division = (await loadDivisionsForEntry(tx, category)).get(validated.divisionUuid);
        if (!division) {
          throw compBadInput('Pick a division of this category.');
        }
        changes.divisionId = division.id;
      }
      if (Object.keys(changes).length > 0) {
        await tx
          .update(dbSchema.compEntrants)
          .set({ ...changes, updatedAt: new Date() })
          .where(eq(dbSchema.compEntrants.id, entrant.id));
      }
    },
    HOST_ENTRANT_WRITE,
  );
  return comp;
}

async function setCompRunningOrder(
  _: unknown,
  args: { categoryUuid: string; entrantUuids: string[] },
  ctx: ConnectionContext,
) {
  const validated = validateInput(SetCompRunningOrderArgsSchema, args, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    async () => validated.categoryUuid,
    async ({ tx, category }) => {
      assertCategoryIn(category, OPEN_STATUSES, 'This category has finished.');
      const entrants = await tx
        .select({ id: dbSchema.compEntrants.id, uuid: dbSchema.compEntrants.uuid })
        .from(dbSchema.compEntrants)
        .where(eq(dbSchema.compEntrants.categoryId, category.id));
      const idByUuid = new Map(entrants.map((entrant) => [entrant.uuid, entrant.id]));
      if (
        validated.entrantUuids.length !== entrants.length ||
        validated.entrantUuids.some((uuid) => !idByUuid.has(uuid))
      ) {
        throw compBadInput('Send every climber in the category, each once.');
      }
      for (const [index, entrantUuid] of validated.entrantUuids.entries()) {
        await tx
          .update(dbSchema.compEntrants)
          .set({ runningOrder: index + 1, updatedAt: new Date() })
          .where(eq(dbSchema.compEntrants.id, idByUuid.get(entrantUuid)!));
      }
    },
    HOST_ENTRANT_WRITE,
  );
  return comp;
}

async function setCompEntrantStatus(_: unknown, args: { entrantUuid: string; status: string }, ctx: ConnectionContext) {
  const validated = validateInput(SetCompEntrantStatusArgsSchema, args, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    (tx) => categoryUuidOfEntrant(tx, validated.entrantUuid),
    async ({ tx, category }) => {
      assertCategoryIn(category, OPEN_STATUSES, 'This category has finished.');
      const entrant = await loadEntrant(tx, category, validated.entrantUuid);
      if (entrant.status === 'withdrawn') {
        throw compConflict('This climber withdrew. Undo it from the score history instead.');
      }
      if (entrant.status !== validated.status) {
        await tx
          .update(dbSchema.compEntrants)
          .set({ status: validated.status, updatedAt: new Date() })
          .where(eq(dbSchema.compEntrants.id, entrant.id));
      }
    },
    STAFF_ENTRANT_WRITE,
  );
  return comp;
}

async function removeCompEntrant(_: unknown, args: { entrantUuid: string }, ctx: ConnectionContext) {
  const entrantUuid = validateInput(UUIDSchema, args.entrantUuid, 'entrantUuid');
  const { comp } = await runCategoryWrite(
    ctx,
    (tx) => categoryUuidOfEntrant(tx, entrantUuid),
    async ({ tx, category }) => {
      assertCategoryIn(category, SETUP_STATUSES, 'Mark the climber as a no-show instead: the category has started.');
      const entrant = await loadEntrant(tx, category, entrantUuid);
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
    },
    HOST_ENTRANT_WRITE,
  );
  return comp;
}

export const compEntrantMutations = {
  addCompEntrant,
  addCompEntrants,
  updateCompEntrant,
  setCompRunningOrder,
  setCompEntrantStatus,
  removeCompEntrant,
};
