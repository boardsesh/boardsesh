import { v4 as uuidv4 } from 'uuid';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompCategoryRow, CompRow, CompRungRow } from '@boardsesh/db/schema';
import type { DbTransaction } from '../../../db/after-commit';
import { enqueueCompLogbookWrite } from '../../../services/comp-logbook/enqueue';
import { compConflict } from './access';
import { foldCategoryRows, foldIdOf, loadCategoryRows, dbIdOf, type LiveRung } from './live-data';

/**
 * What each control move writes (docs/product/gym-comps.md, "Running a
 * category"). The frame in control-mutations.ts has already locked the comp
 * and the category, checked the caller is a host and compared the revision.
 *
 * Rung rows are how the fold reads the ladder (contracts.md, slice 1
 * additions), so every move keeps them in this shape: the rung being climbed
 * is `live`, rungs climbed and closed are `done`, a dropped rung is `skipped`,
 * everything else `pending`. A swapped-out rung is `done` and its spare `live`.
 * Ending a category leaves its live rung as it is, so reopening carries on
 * from the same climb; publishing closes it.
 */

export type ControlMoveContext = {
  tx: DbTransaction;
  comp: CompRow;
  category: CompCategoryRow;
  /** Null for the stale-live sweep. */
  userId: string | null;
  now: Date;
};

export type ControlMove = (context: ControlMoveContext) => Promise<void>;

type CategoryStatus = CompCategoryRow['status'];

/** Any namespace distinct from the rest of the codebase's advisory locks ("CMPB"). */
const COMP_BOARD_LOCK_NAMESPACE = 0x434d5042;

function assertStatus(category: CompCategoryRow, allowed: readonly CategoryStatus[], message: string): void {
  if (!allowed.includes(category.status)) {
    throw compConflict(message);
  }
}

async function setCategory(context: ControlMoveContext, changes: Partial<typeof dbSchema.compCategories.$inferInsert>) {
  await context.tx
    .update(dbSchema.compCategories)
    .set(changes)
    .where(eq(dbSchema.compCategories.id, context.category.id));
}

async function setRungStates(tx: DbTransaction, rungIds: number[], state: CompRungRow['state']): Promise<void> {
  if (rungIds.length > 0) {
    await tx.update(dbSchema.compRungs).set({ state }).where(inArray(dbSchema.compRungs.id, rungIds));
  }
}

async function categoryRungs(context: ControlMoveContext): Promise<LiveRung[]> {
  return (await loadCategoryRows(context.tx, context.category)).rungs;
}

/**
 * Before a category goes live: no other category of the comp is running, and
 * no other comp on the board is live. The board check holds a transaction lock
 * on the board, so two hosts starting two comps on one board cannot both pass.
 */
async function assertBoardFree(context: ControlMoveContext): Promise<void> {
  const running = await context.tx
    .select({ name: dbSchema.compCategories.name })
    .from(dbSchema.compCategories)
    .where(
      and(
        eq(dbSchema.compCategories.compId, context.comp.id),
        ne(dbSchema.compCategories.id, context.category.id),
        inArray(dbSchema.compCategories.status, ['live', 'paused']),
      ),
    )
    .limit(1);
  if (running.length > 0) {
    throw compConflict(`End ${running[0].name} before starting another category.`);
  }
  await context.tx.execute(
    sql`select pg_advisory_xact_lock(${COMP_BOARD_LOCK_NAMESPACE}, hashtext(${String(context.comp.boardId)}))`,
  );
  const otherLive = await context.tx
    .select({ id: dbSchema.comps.id })
    .from(dbSchema.comps)
    .where(
      and(
        eq(dbSchema.comps.boardId, context.comp.boardId),
        eq(dbSchema.comps.status, 'live'),
        ne(dbSchema.comps.id, context.comp.id),
      ),
    )
    .limit(1);
  if (otherLive.length > 0) {
    throw compConflict('Another comp is live on this board.');
  }
}

/** Main rungs (not spares) in ladder order. */
function mainRungs(rungs: LiveRung[]): LiveRung[] {
  return rungs.filter((rung) => rung.spareOfRungId === null).sort((left, right) => left.position - right.position);
}

async function startCategory(context: ControlMoveContext): Promise<void> {
  assertStatus(context.category, ['ready'], 'Only a ready category can start.');
  if (context.comp.status === 'draft') {
    throw compConflict('Schedule the comp before starting a category.');
  }
  await assertBoardFree(context);
  const [firstRung] = mainRungs(await categoryRungs(context));
  if (!firstRung) {
    throw compConflict('Add a climb to the ladder first.');
  }
  await setRungStates(context.tx, [firstRung.id], 'live');
  await setCategory(context, { status: 'live', startedAt: context.now, finishedAt: null });
}

async function advanceRung(context: ControlMoveContext): Promise<void> {
  assertStatus(context.category, ['live'], 'Resume the category to move to the next climb.');
  const rungs = await categoryRungs(context);
  const lit = rungs.filter((rung) => rung.state === 'live');
  // The furthest place the ladder reached: the live rung, or after a skip the skipped one.
  const reached = rungs.filter((rung) => rung.state !== 'pending');
  const currentPosition = Math.max(0, ...reached.map((rung) => rung.position));
  const next = mainRungs(rungs).find((rung) => rung.position > currentPosition && rung.state === 'pending');
  if (!next) {
    throw compConflict('That was the last climb. End the category instead.');
  }
  await setRungStates(
    context.tx,
    lit.map((rung) => rung.id),
    'done',
  );
  await setRungStates(context.tx, [next.id], 'live');
}

async function pauseCategory(context: ControlMoveContext): Promise<void> {
  assertStatus(context.category, ['live'], 'Only a live category can pause.');
  await setCategory(context, { status: 'paused' });
}

async function resumeCategory(context: ControlMoveContext): Promise<void> {
  assertStatus(context.category, ['paused'], 'Only a paused category can resume.');
  await setCategory(context, { status: 'live' });
}

/** Writes a swap or skip event, stamping the next seq. */
async function appendLadderEvent(
  context: ControlMoveContext,
  kind: 'rung_swapped' | 'rung_skipped',
  rungId: number,
): Promise<void> {
  const seq = context.category.lastEventSeq + 1;
  await context.tx.insert(dbSchema.compScoreEvents).values({
    id: uuidv4(),
    categoryId: context.category.id,
    seq,
    kind,
    entrantId: null,
    rungId,
    targetEventId: null,
    recordedBy: context.userId,
    recordedAt: context.now,
  });
  await setCategory(context, { lastEventSeq: seq });
}

async function liveRungOf(context: ControlMoveContext): Promise<{ rungs: LiveRung[]; live: LiveRung }> {
  assertStatus(context.category, ['live', 'paused'], 'Start the category first.');
  const rungs = await categoryRungs(context);
  const live = rungs.find((rung) => rung.state === 'live');
  if (!live) {
    throw compConflict('No climb is live. Move to the next climb first.');
  }
  return { rungs, live };
}

async function swapRung(context: ControlMoveContext): Promise<void> {
  const { live } = await liveRungOf(context);
  // Ask the fold which spare takes over, so the rows and the fold always agree.
  const rows = await loadCategoryRows(context.tx, context.category);
  const probeId = uuidv4();
  const probe = foldCategoryRows(rows, [
    {
      id: probeId,
      categoryId: foldIdOf(context.category.id),
      seq: context.category.lastEventSeq + 1,
      kind: 'rung_swapped',
      entrantId: null,
      rungId: foldIdOf(live.id),
      targetEventId: null,
    },
  ]);
  const slot = probe.ladder.find((candidate) => candidate.replacedRungIds.includes(foldIdOf(live.id)));
  if (probe.rejected.some((rejection) => rejection.eventId === probeId) || !slot) {
    throw compConflict('This climb has no spare left. Skip it instead.');
  }
  await appendLadderEvent(context, 'rung_swapped', live.id);
  await setRungStates(context.tx, [live.id], 'done');
  await setRungStates(context.tx, [dbIdOf(slot.rungId)], 'live');
}

async function skipRung(context: ControlMoveContext): Promise<void> {
  const { live } = await liveRungOf(context);
  await appendLadderEvent(context, 'rung_skipped', live.id);
  await setRungStates(context.tx, [live.id], 'skipped');
}

async function endCategory(context: ControlMoveContext): Promise<void> {
  assertStatus(context.category, ['live', 'paused'], 'Only a live or paused category can end.');
  await setCategory(context, { status: 'finished', finishedAt: context.now });
  // The results go to the climbers' logbooks once this commits, on a host's End and the stale sweep's alike.
  await enqueueCompLogbookWrite(context.tx, context.category.uuid);
}

async function reopenCategory(context: ControlMoveContext): Promise<void> {
  assertStatus(context.category, ['finished'], 'Only a finished category can reopen.');
  await assertBoardFree(context);
  await setCategory(context, { status: 'live', finishedAt: null });
}

async function publishCategory(context: ControlMoveContext): Promise<void> {
  assertStatus(context.category, ['finished'], 'End the category before publishing its results.');
  const lit = (await categoryRungs(context)).filter((rung) => rung.state === 'live');
  await setRungStates(
    context.tx,
    lit.map((rung) => rung.id),
    'done',
  );
  await setCategory(context, { status: 'published', publishedAt: context.now });
  await enqueueCompLogbookWrite(context.tx, context.category.uuid);
}

export const CONTROL_MOVES = {
  startCompCategory: startCategory,
  advanceCompRung: advanceRung,
  pauseCompCategory: pauseCategory,
  resumeCompCategory: resumeCategory,
  swapCompRung: swapRung,
  skipCompRung: skipRung,
  endCompCategory: endCategory,
  reopenCompCategory: reopenCategory,
  publishCompCategory: publishCategory,
} satisfies Record<string, ControlMove>;

/** Ends a category without a host: the stale-live sweep. Same writes as endCompCategory. */
export const endCategoryMove: ControlMove = endCategory;

/**
 * A comp's status follows its categories: live while one runs (or between
 * categories once one has started), finished once every category has
 * finished or been published.
 */
export function deriveCompStatus(current: CompRow['status'], statuses: readonly CategoryStatus[]): CompRow['status'] {
  if (current === 'draft' || current === 'cancelled') {
    return current;
  }
  if (statuses.some((status) => status === 'live' || status === 'paused')) {
    return 'live';
  }
  if (statuses.length > 0 && statuses.every((status) => status === 'finished' || status === 'published')) {
    return 'finished';
  }
  return current;
}
