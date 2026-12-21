import { v4 as uuidv4 } from 'uuid';
import { and, count, eq, isNull, max } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompCategoryRow } from '@boardsesh/db/schema';
import type { DbTransaction } from '../../../db/after-commit';
import {
  AddCompDivisionInputSchema,
  UpdateCompCategoryInputSchema,
  UpdateCompDivisionInputSchema,
  UUIDSchema,
} from '../../../validation/schemas';
import { validateInput } from '../shared/helpers';
import { assertCategoryDraft, compBadInput, compConflict, compNotFound } from './access';
import { COMP_LIMITS, runCategoryWrite } from './setup-writes';
import { loadCompBoard } from './view-common';
import { assertAngleFitsBoard, loadGradeLabels } from './ladder-rules';

/**
 * Writes to a category's own fields, its divisions, and its draft-to-ready
 * step (docs/product/gym-comps.md). Every one is for hosts only, and every one
 * but the ready step needs the category to be a draft.
 */

type InputArgs = { input: unknown };

/** The category a division belongs to, by the division's uuid. */
async function categoryUuidOfDivision(tx: DbTransaction, divisionUuid: string): Promise<string | null> {
  const [row] = await tx
    .select({ categoryUuid: dbSchema.compCategories.uuid })
    .from(dbSchema.compDivisions)
    .innerJoin(dbSchema.compCategories, eq(dbSchema.compCategories.id, dbSchema.compDivisions.categoryId))
    .where(eq(dbSchema.compDivisions.uuid, divisionUuid))
    .limit(1);
  return row?.categoryUuid ?? null;
}

async function loadDivision(tx: DbTransaction, category: CompCategoryRow, divisionUuid: string) {
  const [division] = await tx
    .select()
    .from(dbSchema.compDivisions)
    .where(and(eq(dbSchema.compDivisions.uuid, divisionUuid), eq(dbSchema.compDivisions.categoryId, category.id)))
    .limit(1);
  if (!division) {
    throw compNotFound();
  }
  return division;
}

/** Ladder rungs, spares left out. */
export async function countLadderRungs(tx: DbTransaction, categoryId: number): Promise<number> {
  const [{ rungCount }] = await tx
    .select({ rungCount: count() })
    .from(dbSchema.compRungs)
    .where(and(eq(dbSchema.compRungs.categoryId, categoryId), isNull(dbSchema.compRungs.spareOfRungId)));
  return rungCount;
}

/** Give every rung the grade it has at the category's new angle. */
async function relabelRungs(tx: DbTransaction, boardType: string, categoryId: number, angle: number) {
  const rungs = await tx
    .select({ id: dbSchema.compRungs.id, climbUuid: dbSchema.compRungs.climbUuid })
    .from(dbSchema.compRungs)
    .where(eq(dbSchema.compRungs.categoryId, categoryId));
  const labels = await loadGradeLabels(
    tx,
    boardType,
    rungs.map((rung) => rung.climbUuid),
    angle,
  );
  for (const rung of rungs) {
    await tx
      .update(dbSchema.compRungs)
      .set({ gradeLabel: labels.get(rung.climbUuid) ?? null })
      .where(eq(dbSchema.compRungs.id, rung.id));
  }
}

async function updateCompCategory(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const validated = validateInput(UpdateCompCategoryInputSchema, input, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    async () => validated.categoryUuid,
    async ({ tx, comp: compRow, category }) => {
      assertCategoryDraft(category);
      const changes: Partial<typeof dbSchema.compCategories.$inferInsert> = {};
      if (validated.name !== undefined) {
        changes.name = validated.name;
      }
      if (validated.lives !== undefined) {
        changes.lives = validated.lives;
      }
      if (validated.plannedStartAt !== undefined) {
        changes.plannedStartAt = validated.plannedStartAt;
      }
      if (validated.angle !== undefined && validated.angle !== category.angle) {
        const board = await loadCompBoard(tx, compRow.boardId);
        assertAngleFitsBoard(board, validated.angle);
        changes.angle = validated.angle;
        await relabelRungs(tx, board.boardType, category.id, validated.angle);
      }
      if (Object.keys(changes).length > 0) {
        await tx.update(dbSchema.compCategories).set(changes).where(eq(dbSchema.compCategories.id, category.id));
      }
    },
  );
  return comp;
}

/**
 * Why a draft category cannot be ready yet, or null when it can: it needs a
 * rung, a division, and every division starting on a rung of the ladder.
 */
async function readinessProblem(tx: DbTransaction, categoryId: number): Promise<string | null> {
  const rungCount = await countLadderRungs(tx, categoryId);
  if (rungCount === 0) {
    return 'Add at least one climb to the ladder.';
  }
  const divisions = await tx
    .select({ name: dbSchema.compDivisions.name, startRungPosition: dbSchema.compDivisions.startRungPosition })
    .from(dbSchema.compDivisions)
    .where(eq(dbSchema.compDivisions.categoryId, categoryId));
  if (divisions.length === 0) {
    return 'Add at least one division.';
  }
  const beyondLadder = divisions.find((division) => division.startRungPosition > rungCount);
  if (beyondLadder) {
    return `${beyondLadder.name} starts on climb ${beyondLadder.startRungPosition}, but the ladder has ${rungCount}.`;
  }
  return null;
}

async function setCompCategoryReady(
  _: unknown,
  args: { categoryUuid: string; ready: boolean },
  ctx: ConnectionContext,
) {
  const categoryUuid = validateInput(UUIDSchema, args.categoryUuid, 'categoryUuid');
  const ready = args.ready === true;
  const { comp } = await runCategoryWrite(
    ctx,
    async () => categoryUuid,
    async ({ tx, category }) => {
      const target = ready ? 'ready' : 'draft';
      if (category.status === target) {
        return;
      }
      if (ready) {
        assertCategoryDraft(category);
        const problem = await readinessProblem(tx, category.id);
        if (problem) {
          throw compBadInput(problem);
        }
      } else if (category.status !== 'ready') {
        throw compConflict('A category that has started cannot go back to draft.');
      }
      await tx
        .update(dbSchema.compCategories)
        .set({ status: target })
        .where(eq(dbSchema.compCategories.id, category.id));
    },
  );
  return comp;
}

async function addCompDivision(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const validated = validateInput(AddCompDivisionInputSchema, input, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    async () => validated.categoryUuid,
    async ({ tx, category }) => {
      assertCategoryDraft(category);
      const [{ divisionCount, lastPosition }] = await tx
        .select({ divisionCount: count(), lastPosition: max(dbSchema.compDivisions.position) })
        .from(dbSchema.compDivisions)
        .where(eq(dbSchema.compDivisions.categoryId, category.id));
      if (divisionCount >= COMP_LIMITS.divisionsPerCategory) {
        throw compConflict(`A category can have ${COMP_LIMITS.divisionsPerCategory} divisions.`);
      }
      await tx.insert(dbSchema.compDivisions).values({
        uuid: uuidv4(),
        categoryId: category.id,
        name: validated.name,
        startRungPosition: validated.startRungPosition ?? 1,
        position: (lastPosition ?? 0) + 1,
      });
    },
  );
  return comp;
}

async function updateCompDivision(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const validated = validateInput(UpdateCompDivisionInputSchema, input, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    (tx) => categoryUuidOfDivision(tx, validated.divisionUuid),
    async ({ tx, category }) => {
      assertCategoryDraft(category);
      const division = await loadDivision(tx, category, validated.divisionUuid);
      const changes: Partial<typeof dbSchema.compDivisions.$inferInsert> = {};
      if (validated.name !== undefined) {
        changes.name = validated.name;
      }
      if (validated.startRungPosition !== undefined) {
        changes.startRungPosition = validated.startRungPosition;
      }
      if (Object.keys(changes).length > 0) {
        await tx.update(dbSchema.compDivisions).set(changes).where(eq(dbSchema.compDivisions.id, division.id));
      }
    },
  );
  return comp;
}

async function deleteCompDivision(_: unknown, args: { divisionUuid: string }, ctx: ConnectionContext) {
  const divisionUuid = validateInput(UUIDSchema, args.divisionUuid, 'divisionUuid');
  const { comp } = await runCategoryWrite(
    ctx,
    (tx) => categoryUuidOfDivision(tx, divisionUuid),
    async ({ tx, category }) => {
      assertCategoryDraft(category);
      const division = await loadDivision(tx, category, divisionUuid);
      const [{ entrantCount }] = await tx
        .select({ entrantCount: count() })
        .from(dbSchema.compEntrants)
        .where(eq(dbSchema.compEntrants.divisionId, division.id));
      if (entrantCount > 0) {
        throw compConflict('Move or remove the climbers in this division first.');
      }
      await tx.delete(dbSchema.compDivisions).where(eq(dbSchema.compDivisions.id, division.id));
      const remaining = await tx
        .select({ id: dbSchema.compDivisions.id, position: dbSchema.compDivisions.position })
        .from(dbSchema.compDivisions)
        .where(eq(dbSchema.compDivisions.categoryId, category.id))
        .orderBy(dbSchema.compDivisions.position, dbSchema.compDivisions.id);
      for (const [index, remainingDivision] of remaining.entries()) {
        if (remainingDivision.position !== index + 1) {
          await tx
            .update(dbSchema.compDivisions)
            .set({ position: index + 1 })
            .where(eq(dbSchema.compDivisions.id, remainingDivision.id));
        }
      }
    },
  );
  return comp;
}

export const compCategoryMutations = {
  updateCompCategory,
  setCompCategoryReady,
  addCompDivision,
  updateCompDivision,
  deleteCompDivision,
};
