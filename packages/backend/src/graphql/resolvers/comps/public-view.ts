import { and, asc, eq, inArray, type SQL } from 'drizzle-orm';
import type { RungState } from '@boardsesh/comp-scoring';
import type { Comp, CompEntrant, CompRevealedRung } from '@boardsesh/shared-schema/generated';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompRow } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { canAccessResourceWithoutLink } from '../../../services/privacy';
import { resolveCanonicalGym, viewerCanSeeGym } from '../social/gyms';
import type { CompExecutor } from './access';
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
 * The public shape of a comp (`Comp`): what anyone who may read the comp sees,
 * and what later slices build their live snapshot from. Two rules hold here
 * and nowhere else, so a new reader cannot get them wrong:
 *
 * - **Rungs still to come are never read.** The rung query carries
 *   `revealedRungCondition()` in SQL, so a pending (or skipped, never lit)
 *   rung, and every spare not yet swapped in, never leaves the database.
 * - **Names only with consent.** An entrant's screen name is sent only when
 *   `name_consent` is true; otherwise it is null and clients show a stand-in
 *   from the running order. `user_id` is never sent.
 */

/** Rung states anyone may see: the rung lit now, and the ones already climbed. */
export const REVEALED_RUNG_STATES = ['live', 'done'] as const satisfies readonly RungState[];

/** The SQL filter every public rung read must carry. */
export function revealedRungCondition(): SQL {
  return inArray(dbSchema.compRungs.state, [...REVEALED_RUNG_STATES]);
}

/** Comps anyone may see. A draft is its staff's alone. */
export function isPubliclyVisibleComp(comp: Pick<CompRow, 'status'>): boolean {
  return comp.status !== 'draft';
}

/**
 * Whether a viewer may read the comp's public shape: it is not a draft, they
 * can see the gym that runs it now, and they can see its board without a link.
 * The `comp` query and the climber's own entry reads and writes share it.
 */
export async function viewerCanSeePublicComp(
  comp: Pick<CompRow, 'status' | 'gymId' | 'boardId'>,
  viewerId: string | null,
  executor: CompExecutor = db,
): Promise<boolean> {
  if (!isPubliclyVisibleComp(comp)) {
    return false;
  }
  const [gym] = await executor.select().from(dbSchema.gyms).where(eq(dbSchema.gyms.id, comp.gymId)).limit(1);
  const canonicalGym = gym ? await resolveCanonicalGym(gym, executor) : null;
  if (!canonicalGym || !(await viewerCanSeeGym(canonicalGym, viewerId, executor))) {
    return false;
  }
  const [board] = await executor
    .select({ uuid: dbSchema.userBoards.uuid })
    .from(dbSchema.userBoards)
    .where(eq(dbSchema.userBoards.id, comp.boardId))
    .limit(1);
  return board ? canAccessResourceWithoutLink('board', board.uuid, viewerId, executor) : false;
}

/** Revealed rungs per category id, by position. */
export async function loadRevealedRungs(
  executor: CompExecutor,
  categoryIds: number[],
  boardType: string,
): Promise<Map<number, CompRevealedRung[]>> {
  if (categoryIds.length === 0) {
    return new Map();
  }
  const rows = await executor
    .select({
      categoryId: dbSchema.compRungs.categoryId,
      uuid: dbSchema.compRungs.uuid,
      position: dbSchema.compRungs.position,
      climbUuid: dbSchema.compRungs.climbUuid,
      mirrored: dbSchema.compRungs.mirrored,
      gradeLabel: dbSchema.compRungs.gradeLabel,
      state: dbSchema.compRungs.state,
      climbName: dbSchema.boardClimbs.name,
      frames: dbSchema.boardClimbs.frames,
    })
    .from(dbSchema.compRungs)
    .leftJoin(dbSchema.boardClimbs, rungClimbJoin(boardType))
    .where(and(inArray(dbSchema.compRungs.categoryId, categoryIds), revealedRungCondition()))
    .orderBy(asc(dbSchema.compRungs.position), asc(dbSchema.compRungs.id));
  const rungsByCategory = new Map<number, CompRevealedRung[]>();
  for (const [categoryId, categoryRows] of groupBy(rows, (row) => row.categoryId)) {
    rungsByCategory.set(
      categoryId,
      categoryRows.map(({ categoryId: _categoryId, ...rung }) => rung),
    );
  }
  return rungsByCategory;
}

/** Entrants per category id, by running order, names only with consent. */
export async function loadPublicEntrants(
  executor: CompExecutor,
  categoryIds: number[],
): Promise<Map<number, CompEntrant[]>> {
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
    })
    .from(dbSchema.compEntrants)
    .innerJoin(dbSchema.compDivisions, eq(dbSchema.compDivisions.id, dbSchema.compEntrants.divisionId))
    .where(inArray(dbSchema.compEntrants.categoryId, categoryIds))
    .orderBy(asc(dbSchema.compEntrants.runningOrder), asc(dbSchema.compEntrants.id));
  const entrantsByCategory = new Map<number, CompEntrant[]>();
  for (const [categoryId, categoryRows] of groupBy(rows, (row) => row.categoryId)) {
    entrantsByCategory.set(
      categoryId,
      categoryRows.map((row) => ({
        uuid: row.uuid,
        divisionUuid: row.divisionUuid,
        screenName: row.nameConsent ? row.screenName : null,
        runningOrder: row.runningOrder,
        status: row.status,
      })),
    );
  }
  return entrantsByCategory;
}

/** The public shape of one comp. The caller decides whether the viewer may read it. */
export async function loadPublicComp(comp: CompRow, executor: CompExecutor = db): Promise<Comp> {
  const [board, gymUuid, categories] = await Promise.all([
    loadCompBoard(executor, comp.boardId),
    loadCompGymUuid(executor, comp),
    loadCategories(executor, comp.id),
  ]);
  const categoryIds = categories.map((category) => category.id);
  const [divisionsByCategory, rungsByCategory, entrantsByCategory] = await Promise.all([
    loadDivisionsByCategory(executor, categoryIds),
    loadRevealedRungs(executor, categoryIds, board.boardType),
    loadPublicEntrants(executor, categoryIds),
  ]);
  return {
    uuid: comp.uuid,
    gymUuid,
    boardUuid: board.uuid,
    boardName: board.name,
    name: comp.name,
    description: comp.description,
    registrationUrl: comp.registrationUrl,
    startsAt: toIso(comp.startsAt),
    status: comp.status,
    categories: categories.map((category) => ({
      uuid: category.uuid,
      name: category.name,
      angle: category.angle,
      lives: category.lives,
      format: category.format,
      status: category.status,
      position: category.position,
      plannedStartAt: toIso(category.plannedStartAt),
      divisions: divisionsByCategory.get(category.id) ?? [],
      revealedRungs: rungsByCategory.get(category.id) ?? [],
      entrants: entrantsByCategory.get(category.id) ?? [],
    })),
  };
}
