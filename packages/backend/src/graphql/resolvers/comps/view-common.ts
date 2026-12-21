import { and, asc, eq, inArray } from 'drizzle-orm';
import type { CompDivision } from '@boardsesh/shared-schema/generated';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompRow } from '@boardsesh/db/schema';
import type { CompExecutor } from './access';
import { resolveCompGym } from './comp-gym';

/**
 * Reads both comp shapes share: the comp's board and gym, the categories and
 * their divisions. Nothing here touches rungs or entrant names; those differ
 * between the staff shape (staff-view.ts) and the public one (public-view.ts).
 */

export type CompBoard = {
  uuid: string;
  name: string;
  boardType: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  isAngleAdjustable: boolean;
};

export function toIso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

/** The comp's board, soft-deleted or not: the comp outlives a board taken off the gym. */
export async function loadCompBoard(executor: CompExecutor, boardId: number): Promise<CompBoard> {
  const [board] = await executor
    .select({
      uuid: dbSchema.userBoards.uuid,
      name: dbSchema.userBoards.name,
      boardType: dbSchema.userBoards.boardType,
      layoutId: dbSchema.userBoards.layoutId,
      sizeId: dbSchema.userBoards.sizeId,
      setIds: dbSchema.userBoards.setIds,
      angle: dbSchema.userBoards.angle,
      isAngleAdjustable: dbSchema.userBoards.isAngleAdjustable,
    })
    .from(dbSchema.userBoards)
    .where(eq(dbSchema.userBoards.id, boardId))
    .limit(1);
  if (!board) {
    // The foreign key cascades, so a comp row always has its board.
    throw new Error(`Comp board ${boardId} is missing`);
  }
  return board;
}

/**
 * The uuid of the gym the comp belongs to (`resolveCompGym`). When no live gym
 * is left, the comp's own gym row, so the shape still names one.
 */
export async function loadCompGymUuid(
  executor: CompExecutor,
  comp: Pick<CompRow, 'gymId' | 'boardId'>,
): Promise<string> {
  const compGym = await resolveCompGym(comp, executor);
  if (compGym) {
    return compGym.uuid;
  }
  const [gym] = await executor.select().from(dbSchema.gyms).where(eq(dbSchema.gyms.id, comp.gymId)).limit(1);
  if (!gym) {
    throw new Error(`Comp gym ${comp.gymId} is missing`);
  }
  return gym.uuid;
}

export async function loadCategories(executor: CompExecutor, compId: number) {
  return executor
    .select()
    .from(dbSchema.compCategories)
    .where(eq(dbSchema.compCategories.compId, compId))
    .orderBy(asc(dbSchema.compCategories.position), asc(dbSchema.compCategories.id));
}

/** Divisions per category id, each list in position order. */
export async function loadDivisionsByCategory(
  executor: CompExecutor,
  categoryIds: number[],
): Promise<Map<number, CompDivision[]>> {
  const divisionsByCategory = new Map<number, CompDivision[]>(categoryIds.map((categoryId) => [categoryId, []]));
  if (categoryIds.length === 0) {
    return divisionsByCategory;
  }
  const rows = await executor
    .select()
    .from(dbSchema.compDivisions)
    .where(inArray(dbSchema.compDivisions.categoryId, categoryIds))
    .orderBy(asc(dbSchema.compDivisions.position), asc(dbSchema.compDivisions.id));
  for (const row of rows) {
    divisionsByCategory.get(row.categoryId)?.push({
      uuid: row.uuid,
      name: row.name,
      startRungPosition: row.startRungPosition,
      position: row.position,
    });
  }
  return divisionsByCategory;
}

/**
 * The join from a rung to its catalogue climb, for the name and holds. Not
 * filtered by draft visibility: a host could read the climb when it went on the
 * ladder, and the comp must be able to light it (docs/product/gym-comps.md,
 * "Ladder").
 */
export function rungClimbJoin(boardType: string) {
  return and(
    eq(dbSchema.boardClimbs.uuid, dbSchema.compRungs.climbUuid),
    eq(dbSchema.boardClimbs.boardType, boardType),
  );
}

/** Group rows by a numeric key, keeping their order. */
export function groupBy<Row>(rows: Row[], keyOf: (row: Row) => number): Map<number, Row[]> {
  const grouped = new Map<number, Row[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = grouped.get(key);
    if (list) {
      list.push(row);
    } else {
      grouped.set(key, [row]);
    }
  }
  return grouped;
}
