import { eq, inArray } from 'drizzle-orm';
import type { FoldScoreEvent } from '@boardsesh/comp-scoring';
import type { CompScoreEventResult, CompScoreRejection } from '@boardsesh/shared-schema/generated';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompCategoryRow } from '@boardsesh/db/schema';
import type { DbTransaction } from '../../../db/after-commit';
import type { CompScoreEventInputParsed } from '../../../validation/schemas';
import type { CompRole } from './access';
import { foldCategoryRows, toFoldEvent, type CategoryRows, type LiveEvent } from './live-data';
import { planLadderUndo, type RungStateChange } from './score-ladder-undo';

/**
 * One batch of score events from a judge's device, checked and written one at
 * a time inside the transaction that holds the category row (so seqs are
 * gap-free and strictly increasing however many judges write at once):
 *
 * 1. An id already stored in this category answers as it did the first time:
 *    accepted, with its seq. A retried batch writes nothing.
 * 2. The category must be live or paused; a void may also land once it has
 *    finished, so a host can correct before publishing.
 * 3. The event is folded with everything before it, itself appended. If the
 *    fold rejects it, or it would not count (a go on a climb swapped out or
 *    skipped), it is refused with the reason and not stored. Accepted events
 *    in the same batch still land.
 * 4. A void of a swap or skip also puts the rung rows back (score-ladder-undo.ts).
 */

const OPEN_STATUSES: readonly CompCategoryRow['status'][] = ['live', 'paused'];
const VOID_STATUSES: readonly CompCategoryRow['status'][] = ['live', 'paused', 'finished'];

type Decision = { reason: CompScoreRejection } | { event: LiveEvent; rungChanges: RungStateChange[] };

/** Ids in this batch already stored under another category. */
export async function idsTakenElsewhere(tx: DbTransaction, ids: string[], categoryId: number): Promise<Set<string>> {
  if (ids.length === 0) {
    return new Set();
  }
  const rows = await tx
    .select({ id: dbSchema.compScoreEvents.id, categoryId: dbSchema.compScoreEvents.categoryId })
    .from(dbSchema.compScoreEvents)
    .where(inArray(dbSchema.compScoreEvents.id, ids));
  return new Set(rows.filter((row) => row.categoryId !== categoryId).map((row) => row.id));
}

export class ScoreBatch {
  private lastSeq: number;
  private insertedCount = 0;
  private ladderChanged = false;

  constructor(
    private readonly rows: CategoryRows,
    private readonly category: CompCategoryRow,
    private readonly role: CompRole,
    private readonly userId: string,
    private readonly takenElsewhere: ReadonlySet<string>,
  ) {
    this.lastSeq = category.lastEventSeq;
  }

  get inserted(): number {
    return this.insertedCount;
  }

  private decide(input: CompScoreEventInputParsed, now: Date): Decision {
    const allowed = input.kind === 'void' ? VOID_STATUSES : OPEN_STATUSES;
    if (!allowed.includes(this.category.status)) {
      return { reason: 'category_closed' };
    }
    const base = { id: input.id, categoryId: this.category.id, seq: this.lastSeq + 1, recordedAt: now };
    if (input.kind === 'void') {
      if (!input.targetEventId) {
        return { reason: 'missing_target' };
      }
      const target = this.rows.events.find((event) => event.id === input.targetEventId);
      if (!target) {
        return { reason: 'unknown_target' };
      }
      const event: LiveEvent = {
        ...base,
        kind: 'void',
        entrantId: null,
        rungId: target.rungId,
        targetEventId: target.id,
      };
      const before = foldCategoryRows(this.rows);
      const after = foldCategoryRows(this.rows, [toFoldEvent(event)]);
      const rejection = after.rejected.find((rejected) => rejected.eventId === event.id);
      if (rejection) {
        return { reason: rejection.reason };
      }
      const plan = planLadderUndo(this.rows, target, before, after, this.role === 'host');
      if (plan.kind === 'refused') {
        return { reason: plan.reason };
      }
      return { event, rungChanges: plan.kind === 'rows' ? plan.changes : [] };
    }
    if (!input.entrantUuid) {
      return { reason: 'missing_entrant' };
    }
    if (!input.rungUuid) {
      return { reason: 'missing_rung' };
    }
    const entrant = this.rows.entrants.find((candidate) => candidate.uuid === input.entrantUuid);
    if (!entrant) {
      return { reason: 'unknown_entrant' };
    }
    const rung = this.rows.rungs.find((candidate) => candidate.uuid === input.rungUuid);
    if (!rung) {
      return { reason: 'unknown_rung' };
    }
    if (rung.state === 'pending') {
      return { reason: 'rung_not_reached' };
    }
    if (rung.state === 'skipped') {
      return { reason: 'rung_not_active' };
    }
    const event: LiveEvent = { ...base, kind: input.kind, entrantId: entrant.id, rungId: rung.id, targetEventId: null };
    const candidate: FoldScoreEvent = toFoldEvent(event);
    const after = foldCategoryRows(this.rows, [candidate]);
    const rejection = after.rejected.find((rejected) => rejected.eventId === event.id);
    if (rejection) {
      return { reason: rejection.reason };
    }
    // Not rejected but not counted either: a go on a climb that was swapped out.
    if (after.lastUndoableEventId !== event.id) {
      return { reason: 'rung_not_active' };
    }
    return { event, rungChanges: [] };
  }

  async record(tx: DbTransaction, input: CompScoreEventInputParsed): Promise<CompScoreEventResult> {
    const stored = this.rows.events.find((event) => event.id === input.id);
    if (stored) {
      return { id: input.id, accepted: true, seq: stored.seq, reason: null };
    }
    if (this.takenElsewhere.has(input.id)) {
      return { id: input.id, accepted: false, seq: null, reason: 'duplicate_id' };
    }
    const decision = this.decide(input, new Date());
    if ('reason' in decision) {
      return { id: input.id, accepted: false, seq: null, reason: decision.reason };
    }
    const { event, rungChanges } = decision;
    const [inserted] = await tx
      .insert(dbSchema.compScoreEvents)
      .values({ ...event, recordedBy: this.userId })
      .onConflictDoNothing({ target: dbSchema.compScoreEvents.id })
      .returning({ seq: dbSchema.compScoreEvents.seq });
    if (!inserted) {
      // Written by a request outside this category's lock: another category's id.
      return { id: input.id, accepted: false, seq: null, reason: 'duplicate_id' };
    }
    for (const change of rungChanges) {
      await tx.update(dbSchema.compRungs).set({ state: change.state }).where(eq(dbSchema.compRungs.id, change.rungId));
      const rung = this.rows.rungs.find((candidate) => candidate.id === change.rungId);
      if (rung) {
        rung.state = change.state;
      }
    }
    this.ladderChanged ||= rungChanges.length > 0;
    this.rows.events.push(event);
    this.lastSeq = event.seq;
    this.insertedCount += 1;
    return { id: input.id, accepted: true, seq: event.seq, reason: null };
  }

  /**
   * Stamp the counter and the activity time the stale-live sweep reads. Scoring
   * leaves the category's revision alone, so a judge never makes the host's
   * next move fail; undoing a swap or skip is the exception, because it
   * changes which climb is live, exactly what the revision guards.
   */
  async finish(tx: DbTransaction): Promise<void> {
    if (this.insertedCount === 0) {
      return;
    }
    await tx
      .update(dbSchema.compCategories)
      .set({
        lastEventSeq: this.lastSeq,
        updatedAt: new Date(),
        ...(this.ladderChanged ? { revision: this.category.revision + 1 } : {}),
      })
      .where(eq(dbSchema.compCategories.id, this.category.id));
  }
}
