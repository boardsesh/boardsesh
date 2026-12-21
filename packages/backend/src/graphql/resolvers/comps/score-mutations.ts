import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { RecordCompScoreEventsResult } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { enqueueCompLogbookWrite } from '../../../services/comp-logbook/enqueue';
import { RecordCompScoreEventsArgsSchema } from '../../../validation/schemas';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { lockCategoryForWrite, requireCompCaller, requireCompsEnabled } from './access';
import { loadCategoryRows } from './live-data';
import { loadStaffSnapshot, notifyCompChanged } from './live-publish';
import { idsTakenElsewhere, ScoreBatch } from './score-batch';

/**
 * `recordCompScoreEvents` (docs/product/gym-comps.md, "Scoring"): hosts and
 * judges send a batch of tops, falls, withdrawals and voids, each with an id
 * made on their device. The category row is held for the whole batch, so two
 * judges writing at once get distinct, gap-free seqs in the order their
 * batches reached the lock. Every event answers on its own: accepted with its
 * seq (a retry answers the same way and writes nothing), or refused with a
 * reason while the rest of the batch still lands.
 */

/**
 * Per caller and minute. One judge on a busy rung sends a few events a minute;
 * an outbox flushing after an outage sends one batch of up to 50.
 */
export const COMP_SCORE_RATE_LIMIT = 240;

type RecordArgs = { categoryUuid: unknown; events: unknown };

async function recordCompScoreEvents(
  _: unknown,
  args: RecordArgs,
  ctx: ConnectionContext,
): Promise<RecordCompScoreEventsResult> {
  await requireCompsEnabled();
  const userId = requireCompCaller(ctx);
  await applyRateLimit(ctx, COMP_SCORE_RATE_LIMIT, 'compScore');
  const input = validateInput(RecordCompScoreEventsArgsSchema, args, 'events');
  const outcome = await db.transaction(async (tx) => {
    const { comp, category, role } = await lockCategoryForWrite(tx, input.categoryUuid, userId, 'staff');
    const rows = await loadCategoryRows(tx, category);
    const takenElsewhere = await idsTakenElsewhere(
      tx,
      input.events.map((event) => event.id),
      category.id,
    );
    const batch = new ScoreBatch(rows, category, role, userId, takenElsewhere);
    const results = [];
    for (const event of input.events) {
      results.push(await batch.record(tx, event));
    }
    await batch.finish(tx);
    if (batch.inserted > 0 && category.status === 'finished') {
      // A host's void after End changes results already in the logbooks: write them again.
      await enqueueCompLogbookWrite(tx, category.uuid);
    }
    return { compId: comp.id, results, inserted: batch.inserted };
  });
  const snapshot = outcome.inserted > 0 ? await notifyCompChanged(outcome.compId) : null;
  return {
    results: outcome.results,
    snapshot: snapshot ?? (await loadStaffSnapshot(outcome.compId)),
  };
}

export const compScoreMutations = { recordCompScoreEvents };
