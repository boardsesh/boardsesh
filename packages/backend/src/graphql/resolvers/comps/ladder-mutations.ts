import { v4 as uuidv4 } from 'uuid';
import { and, asc, count, eq, gt, isNull, max, or, sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompCategoryRow } from '@boardsesh/db/schema';
import type { DbTransaction } from '../../../db/after-commit';
import {
  AddCompSpareRungInputSchema,
  ImportCompLadderInputSchema,
  ReorderCompRungsArgsSchema,
  UpdateCompRungInputSchema,
  UUIDSchema,
} from '../../../validation/schemas';
import { validateInput } from '../shared/helpers';
import { verifyPlaylistAccess } from '../playlists/helpers/enrichment';
import { assertCategoryDraft, compBadInput, compConflict, compNotFound } from './access';
import { COMP_LIMITS, runCategoryWrite } from './setup-writes';
import { loadCompBoard } from './view-common';
import { climbFitsCompBoardConditions, loadGradeLabels } from './ladder-rules';

/**
 * Writes to a category's ladder (docs/product/gym-comps.md, "Ladder"). The
 * ladder is a copy: importing reads the playlist once, and nothing links the
 * rungs back to it. Every write is for hosts only, on a draft category.
 */

type InputArgs = { input: unknown };

/** The category a rung belongs to, by the rung's uuid. */
async function categoryUuidOfRung(tx: DbTransaction, rungUuid: string): Promise<string | null> {
  const [row] = await tx
    .select({ categoryUuid: dbSchema.compCategories.uuid })
    .from(dbSchema.compRungs)
    .innerJoin(dbSchema.compCategories, eq(dbSchema.compCategories.id, dbSchema.compRungs.categoryId))
    .where(eq(dbSchema.compRungs.uuid, rungUuid))
    .limit(1);
  return row?.categoryUuid ?? null;
}

async function loadRung(tx: DbTransaction, category: CompCategoryRow, rungUuid: string) {
  const [rung] = await tx
    .select()
    .from(dbSchema.compRungs)
    .where(and(eq(dbSchema.compRungs.uuid, rungUuid), eq(dbSchema.compRungs.categoryId, category.id)))
    .limit(1);
  if (!rung) {
    throw compNotFound();
  }
  return rung;
}

/** Every climb already on the category's ladder, spares included. */
async function climbsOnLadder(tx: DbTransaction, categoryId: number): Promise<Set<string>> {
  const rows = await tx
    .select({ climbUuid: dbSchema.compRungs.climbUuid })
    .from(dbSchema.compRungs)
    .where(eq(dbSchema.compRungs.categoryId, categoryId));
  return new Set(rows.map((row) => row.climbUuid));
}

async function importCompLadder(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const validated = validateInput(ImportCompLadderInputSchema, input, 'input');
  const { comp, result } = await runCategoryWrite(
    ctx,
    async () => validated.categoryUuid,
    async ({ tx, userId, comp: compRow, category }) => {
      assertCategoryDraft(category);
      const playlistId = await verifyPlaylistAccess(validated.playlistUuid, userId);
      const board = await loadCompBoard(tx, compRow.boardId);
      // One read of the playlist, in its own order. A climb that does not fit
      // the board, or that the caller may not read, joins to nothing.
      const playlistRows = await tx
        .select({ climbUuid: dbSchema.playlistClimbs.climbUuid, fittingUuid: dbSchema.boardClimbs.uuid })
        .from(dbSchema.playlistClimbs)
        .leftJoin(
          dbSchema.boardClimbs,
          and(
            eq(dbSchema.boardClimbs.uuid, dbSchema.playlistClimbs.climbUuid),
            ...climbFitsCompBoardConditions(board, userId),
          ),
        )
        .where(eq(dbSchema.playlistClimbs.playlistId, playlistId))
        .orderBy(asc(dbSchema.playlistClimbs.position), asc(dbSchema.playlistClimbs.id));

      if (validated.replace) {
        await tx.delete(dbSchema.compRungs).where(eq(dbSchema.compRungs.categoryId, category.id));
      }
      const alreadyOnLadder = await climbsOnLadder(tx, category.id);
      const climbUuidsToAdd: string[] = [];
      for (const row of playlistRows) {
        if (row.fittingUuid && !alreadyOnLadder.has(row.fittingUuid)) {
          alreadyOnLadder.add(row.fittingUuid);
          climbUuidsToAdd.push(row.fittingUuid);
        }
      }
      const [{ lastPosition }] = await tx
        .select({ lastPosition: max(dbSchema.compRungs.position) })
        .from(dbSchema.compRungs)
        .where(and(eq(dbSchema.compRungs.categoryId, category.id), isNull(dbSchema.compRungs.spareOfRungId)));
      const firstPosition = (lastPosition ?? 0) + 1;
      if (firstPosition - 1 + climbUuidsToAdd.length > COMP_LIMITS.rungsPerCategory) {
        throw compConflict(`A ladder holds at most ${COMP_LIMITS.rungsPerCategory} climbs.`);
      }
      if (climbUuidsToAdd.length > 0) {
        const labels = await loadGradeLabels(tx, board.boardType, climbUuidsToAdd, category.angle);
        await tx.insert(dbSchema.compRungs).values(
          climbUuidsToAdd.map((climbUuid, index) => ({
            uuid: uuidv4(),
            categoryId: category.id,
            position: firstPosition + index,
            climbUuid,
            // Playlists carry no mirror flag: a rung starts unmirrored.
            mirrored: false,
            gradeLabel: labels.get(climbUuid) ?? null,
          })),
        );
      }
      return { imported: climbUuidsToAdd.length, skipped: playlistRows.length - climbUuidsToAdd.length };
    },
  );
  return { comp, imported: result.imported, skipped: result.skipped };
}

async function reorderCompRungs(
  _: unknown,
  args: { categoryUuid: string; rungUuids: string[] },
  ctx: ConnectionContext,
) {
  const validated = validateInput(ReorderCompRungsArgsSchema, args, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    async () => validated.categoryUuid,
    async ({ tx, category }) => {
      assertCategoryDraft(category);
      const ladder = await tx
        .select({ id: dbSchema.compRungs.id, uuid: dbSchema.compRungs.uuid })
        .from(dbSchema.compRungs)
        .where(and(eq(dbSchema.compRungs.categoryId, category.id), isNull(dbSchema.compRungs.spareOfRungId)));
      const idByUuid = new Map(ladder.map((rung) => [rung.uuid, rung.id]));
      if (validated.rungUuids.length !== ladder.length || validated.rungUuids.some((uuid) => !idByUuid.has(uuid))) {
        throw compBadInput('Send every rung of the ladder (spares left out), each once.');
      }
      for (const [index, rungUuid] of validated.rungUuids.entries()) {
        const rungId = idByUuid.get(rungUuid)!;
        // A spare keeps the position of the rung it stands in for.
        await tx
          .update(dbSchema.compRungs)
          .set({ position: index + 1 })
          .where(or(eq(dbSchema.compRungs.id, rungId), eq(dbSchema.compRungs.spareOfRungId, rungId)));
      }
    },
  );
  return comp;
}

async function addCompSpareRung(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const validated = validateInput(AddCompSpareRungInputSchema, input, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    (tx) => categoryUuidOfRung(tx, validated.rungUuid),
    async ({ tx, userId, comp: compRow, category }) => {
      assertCategoryDraft(category);
      const rung = await loadRung(tx, category, validated.rungUuid);
      if (rung.spareOfRungId !== null) {
        throw compBadInput('Add the spare to the rung itself, not to another spare.');
      }
      const [{ spareCount }] = await tx
        .select({ spareCount: count() })
        .from(dbSchema.compRungs)
        .where(eq(dbSchema.compRungs.spareOfRungId, rung.id));
      if (spareCount >= COMP_LIMITS.sparesPerRung) {
        throw compConflict(`A rung can have ${COMP_LIMITS.sparesPerRung} spares.`);
      }
      const board = await loadCompBoard(tx, compRow.boardId);
      const [climb] = await tx
        .select({ uuid: dbSchema.boardClimbs.uuid })
        .from(dbSchema.boardClimbs)
        .where(and(eq(dbSchema.boardClimbs.uuid, validated.climbUuid), ...climbFitsCompBoardConditions(board, userId)))
        .limit(1);
      if (!climb) {
        throw compBadInput("That climb isn't on this board.");
      }
      if ((await climbsOnLadder(tx, category.id)).has(climb.uuid)) {
        throw compBadInput('That climb is already on this ladder.');
      }
      const labels = await loadGradeLabels(tx, board.boardType, [climb.uuid], category.angle);
      await tx.insert(dbSchema.compRungs).values({
        uuid: uuidv4(),
        categoryId: category.id,
        position: rung.position,
        climbUuid: climb.uuid,
        mirrored: validated.mirrored ?? false,
        gradeLabel: labels.get(climb.uuid) ?? null,
        spareOfRungId: rung.id,
      });
    },
  );
  return comp;
}

async function updateCompRung(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const validated = validateInput(UpdateCompRungInputSchema, input, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    (tx) => categoryUuidOfRung(tx, validated.rungUuid),
    async ({ tx, category }) => {
      assertCategoryDraft(category);
      const rung = await loadRung(tx, category, validated.rungUuid);
      const changes: Partial<typeof dbSchema.compRungs.$inferInsert> = {};
      if (validated.gradeLabel !== undefined) {
        changes.gradeLabel = validated.gradeLabel;
      }
      if (validated.mirrored !== undefined) {
        changes.mirrored = validated.mirrored;
      }
      if (Object.keys(changes).length > 0) {
        await tx.update(dbSchema.compRungs).set(changes).where(eq(dbSchema.compRungs.id, rung.id));
      }
    },
  );
  return comp;
}

async function removeCompRung(_: unknown, args: { rungUuid: string }, ctx: ConnectionContext) {
  const rungUuid = validateInput(UUIDSchema, args.rungUuid, 'rungUuid');
  const { comp } = await runCategoryWrite(
    ctx,
    (tx) => categoryUuidOfRung(tx, rungUuid),
    async ({ tx, category }) => {
      assertCategoryDraft(category);
      const rung = await loadRung(tx, category, rungUuid);
      // A rung's spares go with it (the foreign key cascades).
      await tx.delete(dbSchema.compRungs).where(eq(dbSchema.compRungs.id, rung.id));
      if (rung.spareOfRungId !== null) {
        return;
      }
      // The rungs after it move up one, spares with them, and a division that
      // started further up the ladder still starts on the same climb.
      await tx
        .update(dbSchema.compRungs)
        .set({ position: sql`${dbSchema.compRungs.position} - 1` })
        .where(and(eq(dbSchema.compRungs.categoryId, category.id), gt(dbSchema.compRungs.position, rung.position)));
      await tx
        .update(dbSchema.compDivisions)
        .set({ startRungPosition: sql`${dbSchema.compDivisions.startRungPosition} - 1` })
        .where(
          and(
            eq(dbSchema.compDivisions.categoryId, category.id),
            gt(dbSchema.compDivisions.startRungPosition, rung.position),
          ),
        );
    },
  );
  return comp;
}

export const compLadderMutations = {
  importCompLadder,
  reorderCompRungs,
  addCompSpareRung,
  updateCompRung,
  removeCompRung,
};
