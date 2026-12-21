import { and, eq, isNotNull } from 'drizzle-orm';
import { v5 as uuidv5 } from 'uuid';
import { entrantLogbookTicks, type CategoryState, type CompTickStatus } from '@boardsesh/comp-scoring';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompCategoryRow } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { dbIdOf, foldCategoryRows, foldIdOf, loadCategoryRows } from '../../graphql/resolvers/comps/live-data';
import { loadCompBoard } from '../../graphql/resolvers/comps/view-common';

/**
 * What the comp logbook writer owes each climber for one category
 * (docs/product/gym-comps.md, "Logbook ticks"): one tick per rung an entrant
 * with an account went on, from `entrantLogbookTicks` over the folded events.
 * Read in one REPEATABLE READ snapshot, so the plan is one consistent state of
 * the category even while a judge voids a go at the same moment.
 */

/** Only a category that is over has results to write. */
const WRITABLE_STATUSES: readonly CompCategoryRow['status'][] = ['finished', 'published'];

/** A fixed namespace, so the same (climber, entrant, rung) always names the same tick. */
const COMP_LOGBOOK_TICK_NAMESPACE = uuidv5('https://boardsesh.com/comp-logbook-ticks', uuidv5.URL);

/**
 * The tick's uuid. The climber's id is in it as well as the entrant and rung:
 * if a climber deletes their account and someone else later claims the entry,
 * the new owner's ticks get uuids of their own.
 */
export function compLogbookTickUuid(userId: string, entrantUuid: string, rungUuid: string): string {
  return uuidv5(JSON.stringify(['comp-logbook', userId, entrantUuid, rungUuid]), COMP_LOGBOOK_TICK_NAMESPACE);
}

/** The tick fields the writer owns. Everything else on the row is the climber's. */
export type CompTickFields = {
  boardType: string;
  climbUuid: string;
  angle: number;
  isMirror: boolean;
  boardId: number;
  status: CompTickStatus;
  attemptCount: number;
  climbedAt: Date;
};

export type PlannedCompTick = {
  tickUuid: string;
  userId: string;
  entrantId: number;
  rungId: number;
  /** Who recorded the go the tick is dated from. Stored in the ledger, never on the tick. */
  recordedBy: string | null;
  fields: CompTickFields;
};

export type CompLogbookPlan = {
  categoryId: number;
  /** Every entrant of the category that has an account, with or without ticks owed. */
  entrantIdsByUser: Map<string, number[]>;
  ticks: PlannedCompTick[];
};

type EventMeta = { recordedBy: string | null };

/**
 * The time of the entrant's last go on the rung that still counts: a top or a
 * fall, not voided and not rejected by the fold. The tick is dated from it, so
 * the logbook shows when the climber actually climbed.
 */
function lastCountedGo(
  state: CategoryState,
  rows: Awaited<ReturnType<typeof loadCategoryRows>>,
  entrantId: number,
  rungId: number,
): { recordedAt: Date; eventId: string } | null {
  const uncounted = new Set([...state.voidedEventIds, ...state.rejected.map((rejection) => rejection.eventId)]);
  let latest: { recordedAt: Date; eventId: string; seq: number } | null = null;
  for (const event of rows.events) {
    if (event.kind !== 'top' && event.kind !== 'fall') {
      continue;
    }
    if (event.entrantId !== entrantId || event.rungId !== rungId || uncounted.has(event.id)) {
      continue;
    }
    if (!latest || event.seq > latest.seq) {
      latest = { recordedAt: event.recordedAt, eventId: event.id, seq: event.seq };
    }
  }
  return latest;
}

/** The plan for one category, or null when it does not exist or is not over yet. */
export async function planCompCategoryLogbook(categoryUuid: string): Promise<CompLogbookPlan | null> {
  return db.transaction(
    async (tx) => {
      const [category] = await tx
        .select()
        .from(dbSchema.compCategories)
        .where(eq(dbSchema.compCategories.uuid, categoryUuid))
        .limit(1);
      if (!category || !WRITABLE_STATUSES.includes(category.status)) {
        return null;
      }
      const [comp] = await tx.select().from(dbSchema.comps).where(eq(dbSchema.comps.id, category.compId)).limit(1);
      if (!comp) {
        return null;
      }
      const [board, rows, rungRows, accountEntrants, eventRows] = await Promise.all([
        loadCompBoard(tx, comp.boardId),
        loadCategoryRows(tx, category),
        tx
          .select({
            id: dbSchema.compRungs.id,
            uuid: dbSchema.compRungs.uuid,
            climbUuid: dbSchema.compRungs.climbUuid,
            mirrored: dbSchema.compRungs.mirrored,
          })
          .from(dbSchema.compRungs)
          .where(eq(dbSchema.compRungs.categoryId, category.id)),
        tx
          .select({
            id: dbSchema.compEntrants.id,
            uuid: dbSchema.compEntrants.uuid,
            userId: dbSchema.compEntrants.userId,
          })
          .from(dbSchema.compEntrants)
          .where(and(eq(dbSchema.compEntrants.categoryId, category.id), isNotNull(dbSchema.compEntrants.userId))),
        tx
          .select({ id: dbSchema.compScoreEvents.id, recordedBy: dbSchema.compScoreEvents.recordedBy })
          .from(dbSchema.compScoreEvents)
          .where(eq(dbSchema.compScoreEvents.categoryId, category.id)),
      ]);
      const state = foldCategoryRows(rows);
      const rungsById = new Map(rungRows.map((rung) => [rung.id, rung]));
      const eventMeta = new Map<string, EventMeta>(eventRows.map((event) => [event.id, event]));
      const plan: CompLogbookPlan = { categoryId: category.id, entrantIdsByUser: new Map(), ticks: [] };
      for (const entrant of accountEntrants) {
        const userId = entrant.userId!;
        plan.entrantIdsByUser.set(userId, [...(plan.entrantIdsByUser.get(userId) ?? []), entrant.id]);
        for (const owed of entrantLogbookTicks(state, foldIdOf(entrant.id))) {
          const rungId = dbIdOf(owed.rungId);
          const rung = rungsById.get(rungId);
          const go = lastCountedGo(state, rows, entrant.id, rungId);
          if (!rung || !go) {
            continue;
          }
          plan.ticks.push({
            tickUuid: compLogbookTickUuid(userId, entrant.uuid, rung.uuid),
            userId,
            entrantId: entrant.id,
            rungId,
            recordedBy: eventMeta.get(go.eventId)?.recordedBy ?? null,
            fields: {
              boardType: board.boardType,
              climbUuid: rung.climbUuid,
              angle: category.angle,
              isMirror: rung.mirrored,
              boardId: comp.boardId,
              status: owed.status,
              attemptCount: owed.attemptCount,
              climbedAt: go.recordedAt,
            },
          });
        }
      }
      return plan;
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
