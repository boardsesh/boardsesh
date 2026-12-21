import { v4 as uuidv4 } from 'uuid';
import { and, count, eq, inArray, isNull, max } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import type { DbTransaction } from '../../../db/after-commit';
import {
  AddCompCategoryInputSchema,
  CompJudgeArgsSchema,
  CreateCompInputSchema,
  ReorderCompCategoriesArgsSchema,
  UpdateCompInputSchema,
  UUIDSchema,
} from '../../../validation/schemas';
import { validateInput } from '../shared/helpers';
import { requireGymEditAccess } from '../social/gyms';
import { boardIsNotArchivedSprayWall } from '../board/spray-wall-listing';
import {
  assertCategoryDraft,
  bumpCompRevision,
  compBadInput,
  compConflict,
  compNotFound,
  compUuidOfCategory,
} from './access';
import { deriveCompStatus } from './control-moves';
import { COMP_LIMITS, beginSetupWrite, runCompWrite } from './setup-writes';
import { loadCompSetup } from './staff-view';
import { loadCompBoard } from './view-common';
import { assertAngleFitsBoard } from './ladder-rules';

/**
 * Writes to a comp row and to its list of categories and judges
 * (docs/product/gym-comps.md). Every one is for hosts only.
 */

type InputArgs = { input: unknown };
type CompUuidArgs = { compUuid: string };

/** Comps that are not over yet, which count towards a gym's cap. */
const ACTIVE_COMP_STATUSES = ['draft', 'scheduled', 'live'] as const;

async function createComp(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const userId = await beginSetupWrite(ctx);
  const validated = validateInput(CreateCompInputSchema, input, 'input');
  const gym = await requireGymEditAccess(validated.gymUuid, userId);
  const [board] = await db
    .select({ id: dbSchema.userBoards.id })
    .from(dbSchema.userBoards)
    .where(
      and(
        eq(dbSchema.userBoards.uuid, validated.boardUuid),
        eq(dbSchema.userBoards.gymId, gym.id),
        isNull(dbSchema.userBoards.deletedAt),
        boardIsNotArchivedSprayWall(),
      ),
    )
    .limit(1);
  if (!board) {
    throw compBadInput('Pick a board at this gym.');
  }
  const [{ activeComps }] = await db
    .select({ activeComps: count() })
    .from(dbSchema.comps)
    .where(and(eq(dbSchema.comps.gymId, gym.id), inArray(dbSchema.comps.status, [...ACTIVE_COMP_STATUSES])));
  if (activeComps >= COMP_LIMITS.activeCompsPerGym) {
    throw compConflict(
      `A gym can have ${COMP_LIMITS.activeCompsPerGym} comps coming up at once. Finish or cancel one first.`,
    );
  }
  const [comp] = await db
    .insert(dbSchema.comps)
    .values({
      uuid: uuidv4(),
      gymId: gym.id,
      boardId: board.id,
      name: validated.name,
      description: validated.description ?? null,
      registrationUrl: validated.registrationUrl ?? null,
      startsAt: validated.startsAt ?? null,
      createdBy: userId,
    })
    .returning();
  return loadCompSetup(comp, 'host');
}

async function updateComp(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const validated = validateInput(UpdateCompInputSchema, input, 'input');
  return runCompWrite(ctx, validated.compUuid, async ({ tx, comp }) => {
    const changes: Partial<typeof dbSchema.comps.$inferInsert> = {};
    if (validated.name !== undefined) {
      changes.name = validated.name;
    }
    if (validated.description !== undefined) {
      changes.description = validated.description;
    }
    if (validated.registrationUrl !== undefined) {
      changes.registrationUrl = validated.registrationUrl;
    }
    if (validated.startsAt !== undefined) {
      changes.startsAt = validated.startsAt;
    }
    if (Object.keys(changes).length > 0) {
      await bumpCompRevision(tx, comp.id, changes);
    }
  });
}

async function scheduleComp(_: unknown, args: CompUuidArgs, ctx: ConnectionContext) {
  const compUuid = validateInput(UUIDSchema, args.compUuid, 'compUuid');
  return runCompWrite(ctx, compUuid, async ({ tx, comp }) => {
    if (comp.status === 'scheduled') {
      return;
    }
    if (comp.status !== 'draft') {
      throw compConflict('Only a draft comp can be scheduled.');
    }
    if (!comp.startsAt) {
      throw compBadInput('Set a start time before scheduling the comp.');
    }
    const [{ categoryCount }] = await tx
      .select({ categoryCount: count() })
      .from(dbSchema.compCategories)
      .where(eq(dbSchema.compCategories.compId, comp.id));
    if (categoryCount === 0) {
      throw compBadInput('Add a category before scheduling the comp.');
    }
    await bumpCompRevision(tx, comp.id, { status: 'scheduled' });
  });
}

async function cancelComp(_: unknown, args: CompUuidArgs, ctx: ConnectionContext) {
  const compUuid = validateInput(UUIDSchema, args.compUuid, 'compUuid');
  return runCompWrite(
    ctx,
    compUuid,
    async ({ tx, comp }) => {
      if (comp.status === 'cancelled') {
        return;
      }
      if (comp.status !== 'draft' && comp.status !== 'scheduled') {
        throw compConflict('A comp that has started cannot be cancelled.');
      }
      await bumpCompRevision(tx, comp.id, { status: 'cancelled' });
    },
    { allowCancelled: true },
  );
}

async function addCompJudge(_: unknown, args: { compUuid: string; userId: string }, ctx: ConnectionContext) {
  const validated = validateInput(CompJudgeArgsSchema, args, 'input');
  return runCompWrite(ctx, validated.compUuid, async ({ tx, userId, comp }) => {
    const [judgeUser] = await tx
      .select({ id: dbSchema.users.id })
      .from(dbSchema.users)
      .where(eq(dbSchema.users.id, validated.userId))
      .limit(1);
    if (!judgeUser) {
      throw compBadInput('No climber has that account.');
    }
    const [{ judgeCount }] = await tx
      .select({ judgeCount: count() })
      .from(dbSchema.compStaff)
      .where(and(eq(dbSchema.compStaff.compId, comp.id), eq(dbSchema.compStaff.role, 'judge')));
    if (judgeCount >= COMP_LIMITS.judgesPerComp) {
      throw compConflict(`A comp can have ${COMP_LIMITS.judgesPerComp} judges.`);
    }
    // An existing row keeps its role: inviting a host as a judge changes nothing.
    await tx
      .insert(dbSchema.compStaff)
      .values({ compId: comp.id, userId: validated.userId, role: 'judge', invitedBy: userId })
      .onConflictDoNothing();
  });
}

async function removeCompJudge(_: unknown, args: { compUuid: string; userId: string }, ctx: ConnectionContext) {
  const validated = validateInput(CompJudgeArgsSchema, args, 'input');
  return runCompWrite(ctx, validated.compUuid, async ({ tx, comp }) => {
    await tx
      .delete(dbSchema.compStaff)
      .where(
        and(
          eq(dbSchema.compStaff.compId, comp.id),
          eq(dbSchema.compStaff.userId, validated.userId),
          eq(dbSchema.compStaff.role, 'judge'),
        ),
      );
  });
}

async function addCompCategory(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const validated = validateInput(AddCompCategoryInputSchema, input, 'input');
  return runCompWrite(ctx, validated.compUuid, async ({ tx, comp }) => {
    assertAngleFitsBoard(await loadCompBoard(tx, comp.boardId), validated.angle);
    const [{ categoryCount, lastPosition }] = await tx
      .select({ categoryCount: count(), lastPosition: max(dbSchema.compCategories.position) })
      .from(dbSchema.compCategories)
      .where(eq(dbSchema.compCategories.compId, comp.id));
    if (categoryCount >= COMP_LIMITS.categoriesPerComp) {
      throw compConflict(`A comp can have ${COMP_LIMITS.categoriesPerComp} categories.`);
    }
    await tx.insert(dbSchema.compCategories).values({
      uuid: uuidv4(),
      compId: comp.id,
      name: validated.name,
      angle: validated.angle,
      lives: validated.lives ?? undefined,
      plannedStartAt: validated.plannedStartAt ?? null,
      position: (lastPosition ?? 0) + 1,
    });
    await bumpCompRevision(tx, comp.id);
  });
}

async function reorderCompCategories(
  _: unknown,
  args: { compUuid: string; categoryUuids: string[] },
  ctx: ConnectionContext,
) {
  const validated = validateInput(ReorderCompCategoriesArgsSchema, args, 'input');
  return runCompWrite(ctx, validated.compUuid, async ({ tx, comp }) => {
    const categories = await tx
      .select({ id: dbSchema.compCategories.id, uuid: dbSchema.compCategories.uuid })
      .from(dbSchema.compCategories)
      .where(eq(dbSchema.compCategories.compId, comp.id))
      .for('update');
    const idByUuid = new Map(categories.map((category) => [category.uuid, category.id]));
    if (
      validated.categoryUuids.length !== categories.length ||
      validated.categoryUuids.some((uuid) => !idByUuid.has(uuid))
    ) {
      throw compBadInput("Send every one of the comp's categories, each once.");
    }
    for (const [index, categoryUuid] of validated.categoryUuids.entries()) {
      await tx
        .update(dbSchema.compCategories)
        .set({ position: index + 1 })
        .where(eq(dbSchema.compCategories.id, idByUuid.get(categoryUuid)!));
    }
    await bumpCompRevision(tx, comp.id);
  });
}

async function deleteCompCategory(_: unknown, args: { categoryUuid: string }, ctx: ConnectionContext) {
  const categoryUuid = validateInput(UUIDSchema, args.categoryUuid, 'categoryUuid');
  return runCompWrite(
    ctx,
    (tx) => compUuidOfCategory(tx, categoryUuid),
    async ({ tx, comp }) => {
      const [category] = await tx
        .select()
        .from(dbSchema.compCategories)
        .where(and(eq(dbSchema.compCategories.uuid, categoryUuid), eq(dbSchema.compCategories.compId, comp.id)))
        .limit(1)
        .for('update');
      if (!category) {
        throw compNotFound();
      }
      assertCategoryDraft(category);
      await tx.delete(dbSchema.compCategories).where(eq(dbSchema.compCategories.id, category.id));
      const remaining = await renumberCategories(tx, comp.id);
      // Deleting the last category still to run ends a live comp, freeing its board.
      const status = deriveCompStatus(
        comp.status,
        remaining.map((left) => left.status),
      );
      await bumpCompRevision(tx, comp.id, status === comp.status ? {} : { status });
    },
  );
}

/** Close the gap a deleted category left, keeping the order. Returns the categories left. */
async function renumberCategories(tx: DbTransaction, compId: number) {
  const remaining = await tx
    .select({
      id: dbSchema.compCategories.id,
      position: dbSchema.compCategories.position,
      status: dbSchema.compCategories.status,
    })
    .from(dbSchema.compCategories)
    .where(eq(dbSchema.compCategories.compId, compId))
    .orderBy(dbSchema.compCategories.position, dbSchema.compCategories.id);
  for (const [index, category] of remaining.entries()) {
    if (category.position !== index + 1) {
      await tx
        .update(dbSchema.compCategories)
        .set({ position: index + 1 })
        .where(eq(dbSchema.compCategories.id, category.id));
    }
  }
  return remaining;
}

export const compMutationsForComps = {
  createComp,
  updateComp,
  scheduleComp,
  cancelComp,
  addCompJudge,
  removeCompJudge,
  addCompCategory,
  reorderCompCategories,
  deleteCompCategory,
};
