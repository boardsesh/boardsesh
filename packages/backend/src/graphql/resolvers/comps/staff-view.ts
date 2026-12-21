import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { CompJudge, CompSetup, CompSetupEntrant, CompSetupRung } from '@boardsesh/shared-schema/generated';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompRow } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import type { CompExecutor, CompRole } from './access';
import {
  groupBy,
  loadCategories,
  loadCompBoard,
  loadCompGymUuid,
  loadDivisionsByCategory,
  rungClimbJoin,
  toIso,
} from './view-common';

/**
 * The staff shape of a comp (`CompSetup`): every rung whatever its state,
 * spares included, and every entrant field. Only callers that passed
 * `requireCompStaff` may receive it. Anything shown to anyone else is built by
 * public-view.ts, which never reads a pending rung.
 */

async function loadStaffRungs(
  executor: CompExecutor,
  categoryIds: number[],
  boardType: string,
): Promise<Map<number, CompSetupRung[]>> {
  if (categoryIds.length === 0) {
    return new Map();
  }
  const parentRungs = alias(dbSchema.compRungs, 'spare_parent');
  const rows = await executor
    .select({
      categoryId: dbSchema.compRungs.categoryId,
      uuid: dbSchema.compRungs.uuid,
      position: dbSchema.compRungs.position,
      climbUuid: dbSchema.compRungs.climbUuid,
      mirrored: dbSchema.compRungs.mirrored,
      gradeLabel: dbSchema.compRungs.gradeLabel,
      state: dbSchema.compRungs.state,
      spareOfRungUuid: parentRungs.uuid,
      climbName: dbSchema.boardClimbs.name,
      frames: dbSchema.boardClimbs.frames,
    })
    .from(dbSchema.compRungs)
    .leftJoin(parentRungs, eq(parentRungs.id, dbSchema.compRungs.spareOfRungId))
    .leftJoin(dbSchema.boardClimbs, rungClimbJoin(boardType))
    .where(inArray(dbSchema.compRungs.categoryId, categoryIds))
    .orderBy(
      asc(dbSchema.compRungs.position),
      // The rung itself before the spares that stand in for it.
      sql`${dbSchema.compRungs.spareOfRungId} IS NOT NULL`,
      asc(dbSchema.compRungs.id),
    );
  const rungsByCategory = new Map<number, CompSetupRung[]>();
  for (const [categoryId, categoryRows] of groupBy(rows, (row) => row.categoryId)) {
    rungsByCategory.set(
      categoryId,
      categoryRows.map(({ categoryId: _categoryId, ...rung }) => rung),
    );
  }
  return rungsByCategory;
}

async function loadStaffEntrants(
  executor: CompExecutor,
  categoryIds: number[],
): Promise<Map<number, CompSetupEntrant[]>> {
  if (categoryIds.length === 0) {
    return new Map();
  }
  const rows = await executor
    .select({
      categoryId: dbSchema.compEntrants.categoryId,
      uuid: dbSchema.compEntrants.uuid,
      divisionUuid: dbSchema.compDivisions.uuid,
      screenName: dbSchema.compEntrants.screenName,
      nameConsent: dbSchema.compEntrants.nameConsent,
      runningOrder: dbSchema.compEntrants.runningOrder,
      status: dbSchema.compEntrants.status,
      hasAccount: sql<boolean>`${dbSchema.compEntrants.userId} IS NOT NULL`,
    })
    .from(dbSchema.compEntrants)
    .innerJoin(dbSchema.compDivisions, eq(dbSchema.compDivisions.id, dbSchema.compEntrants.divisionId))
    .where(inArray(dbSchema.compEntrants.categoryId, categoryIds))
    .orderBy(asc(dbSchema.compEntrants.runningOrder), asc(dbSchema.compEntrants.id));
  const entrantsByCategory = new Map<number, CompSetupEntrant[]>();
  for (const [categoryId, categoryRows] of groupBy(rows, (row) => row.categoryId)) {
    entrantsByCategory.set(
      categoryId,
      categoryRows.map(({ categoryId: _categoryId, ...entrant }) => entrant),
    );
  }
  return entrantsByCategory;
}

async function loadJudges(executor: CompExecutor, compId: number): Promise<CompJudge[]> {
  const rows = await executor
    .select({
      userId: dbSchema.compStaff.userId,
      createdAt: dbSchema.compStaff.createdAt,
      name: dbSchema.users.name,
      image: dbSchema.users.image,
      displayName: dbSchema.userProfiles.displayName,
      avatarUrl: dbSchema.userProfiles.avatarUrl,
    })
    .from(dbSchema.compStaff)
    .innerJoin(dbSchema.users, eq(dbSchema.users.id, dbSchema.compStaff.userId))
    .leftJoin(dbSchema.userProfiles, eq(dbSchema.userProfiles.userId, dbSchema.compStaff.userId))
    .where(and(eq(dbSchema.compStaff.compId, compId), eq(dbSchema.compStaff.role, 'judge')))
    .orderBy(asc(dbSchema.compStaff.createdAt));
  return rows.map((row) => ({
    userId: row.userId,
    displayName: row.displayName || row.name || null,
    avatarUrl: row.avatarUrl || row.image || null,
    addedAt: row.createdAt.toISOString(),
  }));
}

/** The whole staff shape of one comp, for a caller whose role was already checked. */
export async function loadCompSetup(
  comp: CompRow,
  viewerRole: CompRole,
  executor: CompExecutor = db,
): Promise<CompSetup> {
  const [board, gymUuid, categories, judges] = await Promise.all([
    loadCompBoard(executor, comp.boardId),
    loadCompGymUuid(executor, comp),
    loadCategories(executor, comp.id),
    loadJudges(executor, comp.id),
  ]);
  const categoryIds = categories.map((category) => category.id);
  const [divisionsByCategory, rungsByCategory, entrantsByCategory] = await Promise.all([
    loadDivisionsByCategory(executor, categoryIds),
    loadStaffRungs(executor, categoryIds, board.boardType),
    loadStaffEntrants(executor, categoryIds),
  ]);
  return {
    uuid: comp.uuid,
    gymUuid,
    boardUuid: board.uuid,
    boardName: board.name,
    boardType: board.boardType,
    name: comp.name,
    description: comp.description,
    registrationUrl: comp.registrationUrl,
    startsAt: toIso(comp.startsAt),
    status: comp.status,
    revision: comp.revision,
    viewerRole,
    categories: categories.map((category) => ({
      uuid: category.uuid,
      name: category.name,
      angle: category.angle,
      lives: category.lives,
      format: category.format,
      status: category.status,
      position: category.position,
      plannedStartAt: toIso(category.plannedStartAt),
      revision: category.revision,
      divisions: divisionsByCategory.get(category.id) ?? [],
      rungs: rungsByCategory.get(category.id) ?? [],
      entrants: entrantsByCategory.get(category.id) ?? [],
    })),
    judges,
    createdAt: comp.createdAt.toISOString(),
    updatedAt: comp.updatedAt.toISOString(),
  };
}

/** `loadCompSetup` by comp id, reading the comp row first (after a write committed). */
export async function loadCompSetupById(compId: number, viewerRole: CompRole): Promise<CompSetup> {
  const [comp] = await db.select().from(dbSchema.comps).where(eq(dbSchema.comps.id, compId)).limit(1);
  if (!comp) {
    throw new Error(`Comp ${compId} is missing`);
  }
  return loadCompSetup(comp, viewerRole);
}
