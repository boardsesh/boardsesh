import type { OfflineDatabase, SqlExecutor } from '../database';
import { runPullWrite } from '../sync/pull-write';
import { isSprayFirstSendGradeRequired, SPRAY_GRADE_REQUIRED } from './graphql-errors';
import { UPDATE_TICK_INPUT_FIELDS } from './handlers';
import { markDeadLetter, type PendingMutation } from './queue';

type TickPayload = Record<string, unknown>;

function readSprayTick(write: PendingMutation, uuid: string): TickPayload | null {
  try {
    const payload = JSON.parse(write.payload) as TickPayload | null;
    if (payload?.boardType !== 'spray' || (payload.uuid ?? write.idempotency_key) !== uuid) {
      return null;
    }
    return payload;
  } catch {
    // A damaged dependent must not prevent recording a valid rejection.
    return null;
  }
}

function isCorrection(edit: TickPayload) {
  return edit.status === 'attempt' || (edit.difficultyEdited === true && Number.isInteger(edit.difficulty));
}

// Only the owner's tick writes can be linked. In particular, stop before a
// queued parent climb, another dead letter or an update of another tick.
async function readChain(txn: SqlExecutor, uuid: string, tailKey?: string) {
  const writes = await txn.getAllAsync<PendingMutation>(
    `SELECT * FROM pending_mutations WHERE table_name = 'boardsesh_ticks'
       AND ((operation = 'create' AND idempotency_key = ?) OR (operation = 'update' AND entity_key = ?))
     ORDER BY id DESC`,
    [uuid, uuid],
  );
  const chain: PendingMutation[] = [];
  let key = tailKey ?? writes[0]?.idempotency_key;
  for (const write of writes) {
    if (write.idempotency_key !== key) {
      continue;
    }
    chain.push(write);
    if (!write.depends_on_key || write.status !== 'pending') {
      break;
    }
    key = write.depends_on_key;
  }
  return chain;
}

function correctedPayload(original: TickPayload, edit: TickPayload, direct: boolean): TickPayload {
  const corrected = { ...original };
  if (direct) {
    // Keep create-only fields such as the session, mirror flag and video.
    // The form resends untouched stars and sets qualityEdited=false even
    // when those stars are still waiting for the original write to land.
    for (const field of UPDATE_TICK_INPUT_FIELDS) {
      if (edit[field] !== undefined && (edit.qualityEdited || (field !== 'quality' && field !== 'qualityEdited'))) {
        corrected[field] = edit[field];
      }
    }
  } else if (edit.status === 'attempt' || edit.angle !== original.angle) {
    // Later edits still replay in order. Never vote at the old angle using a
    // grade the climber picked for a different angle.
    corrected.status = 'attempt';
  } else {
    corrected.difficulty = edit.difficulty;
    corrected.difficultyEdited = true;
    corrected.opinionAt = edit.opinionAt;
  }
  if (direct && edit.qualityEdited === true) {
    // A deliberate rerating replaces any earlier correction's saved time.
    delete corrected.qualityOpinionAt;
  } else if (original.qualityEdited === true && original.opinionAt !== corrected.opinionAt) {
    // An intervening vote on another device must still outrank these stars.
    // A chained rerating retains its own decision time on the dependent edit.
    corrected.qualityOpinionAt = original.qualityOpinionAt ?? original.opinionAt;
  }
  return corrected;
}

async function requeue(txn: SqlExecutor, rejected: PendingMutation, corrected: TickPayload) {
  await txn.runAsync(
    `UPDATE pending_mutations SET payload = ?, status = 'pending', retry_count = 0, last_error = NULL
     WHERE id = ? AND idempotency_key = ? AND payload = ?`,
    [JSON.stringify(corrected), rejected.id, rejected.idempotency_key, rejected.payload],
  );
}

/**
 * Inside the owner-checked Logbook transaction. An ungraded edit must not
 * silently queue behind a send which needs the climber's intervention.
 * Return true if the original write now also contains the entire edit.
 */
export async function repairRejectedSprayTick(
  txn: SqlExecutor,
  uuid: string,
  previousKey: string,
  edit: TickPayload,
): Promise<boolean> {
  const chain = await readChain(txn, uuid, previousKey);
  const rejected = chain.at(-1);
  if (rejected?.status !== 'dead_letter' || rejected.last_error !== SPRAY_GRADE_REQUIRED) {
    return false;
  }
  const original = readSprayTick(rejected, uuid);
  if (!original) {
    return false;
  }
  if (!isCorrection(edit)) {
    throw Object.assign(new Error(SPRAY_GRADE_REQUIRED), {
      extensions: { code: 'BAD_USER_INPUT', reason: SPRAY_GRADE_REQUIRED },
    });
  }
  const direct = chain.length === 1 && original.angle === edit.angle;
  const corrected = correctedPayload(original, edit, direct);
  if (rejected.operation === 'create') {
    // A create already names its angle. Only updates accept a stale-angle guard.
    delete corrected.opinionAngle;
  }
  await requeue(txn, rejected, corrected);
  return direct;
}

// SQLITE_BUSY can force the create into the outbox without a local tick.
// Restore only a still-owned, still-identical rejected create. An existing
// local row may already include later edits and must never be overwritten.
async function restoreMissingSend(txn: SqlExecutor, mutation: PendingMutation) {
  await txn.runAsync(
    `INSERT OR IGNORE INTO boardsesh_ticks
       (uuid, user_id, board_type, climb_uuid, angle, status, attempt_count, quality, difficulty, comment,
        climbed_at, session_id, is_mirror, is_benchmark, created_at, updated_at, climb_revision)
     SELECT m.idempotency_key, owner.value, 'spray', json_extract(m.payload, '$.climbUuid'),
        json_extract(m.payload, '$.angle'), json_extract(m.payload, '$.status'),
        coalesce(json_extract(m.payload, '$.attemptCount'), 1), json_extract(m.payload, '$.quality'),
        json_extract(m.payload, '$.difficulty'), coalesce(json_extract(m.payload, '$.comment'), ''),
        coalesce(json_extract(m.payload, '$.climbedAt'), m.created_at), json_extract(m.payload, '$.sessionId'),
        coalesce(json_extract(m.payload, '$.isMirror'), 0), coalesce(json_extract(m.payload, '$.isBenchmark'), 0),
        m.created_at, m.created_at, c.revision_number
     FROM pending_mutations m JOIN sync_meta owner ON owner.key = 'local_user_id'
       LEFT JOIN board_climbs c ON c.uuid=json_extract(m.payload, '$.climbUuid') AND c.board_type='spray'
     WHERE m.id=? AND m.idempotency_key=? AND m.payload=? AND m.operation='create'
       AND json_extract(m.payload, '$.status') IN ('send', 'flash')`,
    [mutation.id, mutation.idempotency_key, mutation.payload],
  );
}

/**
 * A correction made offline or while the failed request was in flight
 * already has a dependent update. Recheck under the same lock as rejection
 * so neither ordering can strand it behind a dead letter.
 */
export async function recordRejection(
  db: OfflineDatabase,
  mutation: PendingMutation,
  error: unknown,
  message: string,
  canWrite: () => boolean,
): Promise<boolean> {
  const uuid = mutation.operation === 'create' ? mutation.idempotency_key : mutation.entity_key;
  if (
    mutation.table_name !== 'boardsesh_ticks' ||
    !uuid ||
    (mutation.operation !== 'create' && mutation.operation !== 'update') ||
    !isSprayFirstSendGradeRequired(error) ||
    !readSprayTick(mutation, uuid)
  ) {
    // Reserve the marker for the structured server verdict, never raw prose.
    await markDeadLetter(db, mutation.id, message === SPRAY_GRADE_REQUIRED ? `Error: ${message}` : message);
    return true;
  }
  return runPullWrite(
    db,
    async (txn) => {
      if (!canWrite()) {
        return false;
      }
      const chain = await readChain(txn, uuid);
      const head = chain.pop();
      if (head?.id === mutation.id) {
        if (head.payload !== mutation.payload) {
          return false; // A prior transaction committed despite reporting a lock error.
        }
        const original = JSON.parse(head.payload) as TickPayload;
        for (const child of chain) {
          const edit = readSprayTick(child, uuid);
          if (!edit || !isCorrection(edit)) {
            continue;
          }
          const corrected = correctedPayload(original, edit, false);
          // A second rejection of that exact correction needs a new decision.
          if (JSON.stringify(corrected) !== head.payload) {
            await requeue(txn, head, corrected);
            return false;
          }
          break;
        }
      }
      if (mutation.operation === 'create') {
        await restoreMissingSend(txn, mutation);
      }
      await markDeadLetter(txn, mutation.id, SPRAY_GRADE_REQUIRED);
      return true;
    },
    { site: 'spray-tick-rejection' },
  );
}
