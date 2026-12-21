import { asc, eq, inArray } from 'drizzle-orm';
import type {
  CategoryState,
  FoldCategory,
  FoldDivision,
  FoldEntrant,
  FoldRung,
  FoldScoreEvent,
} from '@boardsesh/comp-scoring';
import { foldCategory } from '@boardsesh/comp-scoring';
import type { Comp } from '@boardsesh/shared-schema/generated';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompCategoryRow, CompRow } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import type { CompExecutor } from './access';
import { loadPublicComp } from './public-view';
import { loadCategories } from './view-common';

/**
 * Everything the live snapshot and the scoring checks fold, read in one go.
 *
 * The rows here include rungs still to come and every entrant's name. They stay
 * on the server: live-snapshot.ts maps only the folded fields the contract
 * names, and only uuids of rungs that are lit or climbed.
 *
 * The fold works on string ids. Database ids go in zero-padded, so string
 * order is numeric order and spares take over in the order they were added,
 * the order the staff view lists them.
 */

export function foldIdOf(id: number): string {
  return String(id).padStart(20, '0');
}

export function dbIdOf(foldId: string): number {
  return Number(foldId);
}

export type LiveDivision = { id: number; uuid: string; categoryId: number; startRungPosition: number };
export type LiveRung = {
  id: number;
  uuid: string;
  categoryId: number;
  position: number;
  spareOfRungId: number | null;
  state: dbSchema.CompRungRow['state'];
};
export type LiveEntrant = {
  id: number;
  uuid: string;
  categoryId: number;
  divisionId: number;
  runningOrder: number;
  status: dbSchema.CompEntrantRow['status'];
  screenName: string;
};
export type LiveEvent = {
  id: string;
  categoryId: number;
  seq: number;
  kind: dbSchema.CompScoreEventRow['kind'];
  entrantId: number | null;
  rungId: number;
  targetEventId: string | null;
  recordedAt: Date;
};

/** The rows one category's fold reads. */
export type CategoryRows = {
  category: Pick<CompCategoryRow, 'id' | 'lives' | 'status'>;
  divisions: LiveDivision[];
  rungs: LiveRung[];
  entrants: LiveEntrant[];
  events: LiveEvent[];
};

export type CompLiveData = {
  comp: CompRow;
  /** The public shape: rungs once lit, names with consent. */
  publicComp: Comp;
  categories: CompCategoryRow[];
  divisions: LiveDivision[];
  rungs: LiveRung[];
  entrants: LiveEntrant[];
  /** Events of categories that have started, in seq order per category. */
  events: LiveEvent[];
};

/** Categories that may hold score events. */
const STARTED_STATUSES: readonly CompCategoryRow['status'][] = ['live', 'paused', 'finished', 'published'];

export function hasStarted(category: Pick<CompCategoryRow, 'status'>): boolean {
  return STARTED_STATUSES.includes(category.status);
}

export async function loadCategoryDivisions(executor: CompExecutor, categoryIds: number[]): Promise<LiveDivision[]> {
  if (categoryIds.length === 0) {
    return [];
  }
  return executor
    .select({
      id: dbSchema.compDivisions.id,
      uuid: dbSchema.compDivisions.uuid,
      categoryId: dbSchema.compDivisions.categoryId,
      startRungPosition: dbSchema.compDivisions.startRungPosition,
    })
    .from(dbSchema.compDivisions)
    .where(inArray(dbSchema.compDivisions.categoryId, categoryIds))
    .orderBy(asc(dbSchema.compDivisions.position), asc(dbSchema.compDivisions.id));
}

export async function loadCategoryRungs(executor: CompExecutor, categoryIds: number[]): Promise<LiveRung[]> {
  if (categoryIds.length === 0) {
    return [];
  }
  return executor
    .select({
      id: dbSchema.compRungs.id,
      uuid: dbSchema.compRungs.uuid,
      categoryId: dbSchema.compRungs.categoryId,
      position: dbSchema.compRungs.position,
      spareOfRungId: dbSchema.compRungs.spareOfRungId,
      state: dbSchema.compRungs.state,
    })
    .from(dbSchema.compRungs)
    .where(inArray(dbSchema.compRungs.categoryId, categoryIds))
    .orderBy(asc(dbSchema.compRungs.position), asc(dbSchema.compRungs.id));
}

export async function loadCategoryEntrants(executor: CompExecutor, categoryIds: number[]): Promise<LiveEntrant[]> {
  if (categoryIds.length === 0) {
    return [];
  }
  return executor
    .select({
      id: dbSchema.compEntrants.id,
      uuid: dbSchema.compEntrants.uuid,
      categoryId: dbSchema.compEntrants.categoryId,
      divisionId: dbSchema.compEntrants.divisionId,
      runningOrder: dbSchema.compEntrants.runningOrder,
      status: dbSchema.compEntrants.status,
      screenName: dbSchema.compEntrants.screenName,
    })
    .from(dbSchema.compEntrants)
    .where(inArray(dbSchema.compEntrants.categoryId, categoryIds))
    .orderBy(asc(dbSchema.compEntrants.runningOrder), asc(dbSchema.compEntrants.id));
}

export async function loadCategoryEvents(executor: CompExecutor, categoryIds: number[]): Promise<LiveEvent[]> {
  if (categoryIds.length === 0) {
    return [];
  }
  return executor
    .select({
      id: dbSchema.compScoreEvents.id,
      categoryId: dbSchema.compScoreEvents.categoryId,
      seq: dbSchema.compScoreEvents.seq,
      kind: dbSchema.compScoreEvents.kind,
      entrantId: dbSchema.compScoreEvents.entrantId,
      rungId: dbSchema.compScoreEvents.rungId,
      targetEventId: dbSchema.compScoreEvents.targetEventId,
      recordedAt: dbSchema.compScoreEvents.recordedAt,
    })
    .from(dbSchema.compScoreEvents)
    .where(inArray(dbSchema.compScoreEvents.categoryId, categoryIds))
    .orderBy(asc(dbSchema.compScoreEvents.categoryId), asc(dbSchema.compScoreEvents.seq));
}

/** One category's rows, for a write that folds it inside its transaction. */
export async function loadCategoryRows(executor: CompExecutor, category: CompCategoryRow): Promise<CategoryRows> {
  const [divisions, rungs, entrants, events] = await Promise.all([
    loadCategoryDivisions(executor, [category.id]),
    loadCategoryRungs(executor, [category.id]),
    loadCategoryEntrants(executor, [category.id]),
    loadCategoryEvents(executor, [category.id]),
  ]);
  return { category, divisions, rungs, entrants, events };
}

export async function loadCompLiveData(comp: CompRow, executor: CompExecutor = db): Promise<CompLiveData> {
  const categories = await loadCategories(executor, comp.id);
  const categoryIds = categories.map((category) => category.id);
  const startedIds = categories.filter(hasStarted).map((category) => category.id);
  const [publicComp, divisions, rungs, entrants, events] = await Promise.all([
    loadPublicComp(comp, executor),
    loadCategoryDivisions(executor, categoryIds),
    loadCategoryRungs(executor, categoryIds),
    loadCategoryEntrants(executor, categoryIds),
    loadCategoryEvents(executor, startedIds),
  ]);
  return { comp, publicComp, categories, divisions, rungs, entrants, events };
}

export async function loadCompLiveDataById(compId: number, executor: CompExecutor = db): Promise<CompLiveData | null> {
  const [comp] = await executor.select().from(dbSchema.comps).where(eq(dbSchema.comps.id, compId)).limit(1);
  return comp ? loadCompLiveData(comp, executor) : null;
}

/** One category's rows, cut from the whole comp's. */
export function categoryRowsOf(data: CompLiveData, category: CompCategoryRow): CategoryRows {
  const ofCategory = <Row extends { categoryId: number }>(rows: Row[]) =>
    rows.filter((row) => row.categoryId === category.id);
  return {
    category,
    divisions: ofCategory(data.divisions),
    rungs: ofCategory(data.rungs),
    entrants: ofCategory(data.entrants),
    events: ofCategory(data.events),
  };
}

export function toFoldEvent(
  event: Pick<LiveEvent, 'id' | 'categoryId' | 'seq' | 'kind' | 'entrantId' | 'rungId' | 'targetEventId'>,
): FoldScoreEvent {
  return {
    id: event.id,
    categoryId: foldIdOf(event.categoryId),
    seq: event.seq,
    kind: event.kind,
    // A void points at its target only; the rung it carries is the target's.
    entrantId: event.kind === 'void' || event.entrantId === null ? null : foldIdOf(event.entrantId),
    rungId: event.kind === 'void' ? null : foldIdOf(event.rungId),
    targetEventId: event.targetEventId,
  };
}

/** Fold one category, optionally with events not yet stored appended. */
export function foldCategoryRows(rows: CategoryRows, extraEvents: readonly FoldScoreEvent[] = []): CategoryState {
  const category: FoldCategory = {
    id: foldIdOf(rows.category.id),
    lives: rows.category.lives,
    status: rows.category.status,
  };
  const divisions: FoldDivision[] = rows.divisions.map((division) => ({
    id: foldIdOf(division.id),
    categoryId: category.id,
    startRungPosition: division.startRungPosition,
  }));
  const rungs: FoldRung[] = rows.rungs.map((rung) => ({
    id: foldIdOf(rung.id),
    categoryId: category.id,
    position: rung.position,
    spareOfRungId: rung.spareOfRungId === null ? null : foldIdOf(rung.spareOfRungId),
    state: rung.state,
  }));
  const entrants: FoldEntrant[] = rows.entrants.map((entrant) => ({
    id: foldIdOf(entrant.id),
    categoryId: category.id,
    divisionId: foldIdOf(entrant.divisionId),
    runningOrder: entrant.runningOrder,
    status: entrant.status,
  }));
  return foldCategory(category, divisions, rungs, entrants, [...rows.events.map(toFoldEvent), ...extraEvents]);
}
