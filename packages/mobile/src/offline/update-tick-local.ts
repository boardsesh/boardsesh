import { SPRAY_GRADE_REQUIRED } from '@boardsesh/offline-sync/error-classification';
import { randomUUID } from 'expo-crypto';
import type { UpdateTickResponse, UpdateTickVariables } from '@boardsesh/graphql/operations';
import {
  isLocalDataStampedFor,
  repairRejectedSprayTick,
  type OfflineDatabase,
  type SqlExecutor,
} from '@boardsesh/offline-sync';
import type { ClimbOpinion } from '@boardsesh/shared-schema';
import { mergeOpinions, readClimbOpinionState } from '../db/queries/get-climb-opinion-local';
import { readPendingTickWrite, readTickTwinUuids } from '../db/queries/tick-twins-local';
import { enqueueMeasuredMutation } from './offline-write-context';
import { captureLocalWriteWindow } from './local-write-window';
import { runLocalWrite } from './interactive-write';
import { notifyOutboxChanged } from './outbox-store';

type EditedTick = UpdateTickResponse['updateTick'] & { currentOpinion: ClimbOpinion | null; preserveBoard: boolean };
type TickRow = Pick<
  EditedTick,
  'status' | 'attemptCount' | 'quality' | 'difficulty' | 'angle' | 'climbedAt' | 'comment'
> & {
  boardType: string;
  climbUuid: string;
  isBenchmark: number;
};

export async function hasPendingTickWrite(db: SqlExecutor, uuid: string) {
  return !!(await readPendingTickWrite(db, uuid));
}

// A permanent validation error needs a changed payload. Revive only the
// rejected update at the head of this tick's own parked chain. The trigger
// resumes its descendants, and the full correction follows them in FIFO order.
async function repairRejectedUpdate(
  txn: SqlExecutor,
  uuid: string,
  tailKey: string,
  input: UpdateTickVariables['input'],
) {
  const root = await txn.getFirstAsync<{ id: number; payload: string; idempotency_key: string }>(
    `WITH RECURSIVE chain(key) AS (
       SELECT ?
       UNION
       SELECT m.depends_on_key FROM pending_mutations m JOIN chain ON chain.key=m.idempotency_key
       WHERE m.table_name='boardsesh_ticks' AND m.operation='update' AND m.entity_key=?
         AND m.status='dead_letter' AND m.last_error='BLOCKED_TICK_EDIT'
     )
     SELECT m.id, m.payload, m.idempotency_key FROM pending_mutations m JOIN chain ON chain.key=m.idempotency_key
     WHERE m.table_name='boardsesh_ticks' AND m.operation='update' AND m.entity_key=?
       AND m.status='dead_letter' AND m.last_error IS NOT 'BLOCKED_TICK_EDIT'
       AND m.last_error IS NOT ? AND m.retry_count < m.max_retries`,
    [tailKey, uuid, uuid, SPRAY_GRADE_REQUIRED],
  );
  if (!root) {
    return false;
  }
  const original = JSON.parse(root.payload) as Record<string, unknown>;
  if (original.uuid !== uuid) {
    return false;
  }
  const corrected = { ...original };
  // Only replace fields that this write actually tried to change. The form
  // sends historical stars and grade even if neither control was touched.
  for (const field of [
    'boardUuid',
    'status',
    'attemptCount',
    'angle',
    'comment',
    'climbedAt',
    'reportingTime',
    'isBenchmark',
    'privacy',
  ] as const) {
    if (field in original && input[field] !== undefined) {
      corrected[field] = input[field];
    }
  }
  const moved = corrected.angle !== original.angle;
  if (moved && corrected.angle === original.previousAngle) {
    delete corrected.vacatedAngle;
  }
  // New votes belong only to the final edit and its clock. Don't transplant
  // a rejected angle's votes onto a different angle.
  for (const field of ['quality', 'difficulty'] as const) {
    const edited = `${field}Edited` as const;
    if (field in original && (input[edited] || moved)) {
      corrected[field] = input[edited] ? input[field] : original[field];
      corrected[edited] = false;
    }
  }
  const payload = JSON.stringify(corrected);
  if (payload === root.payload) {
    return false;
  }
  await txn.runAsync(
    `UPDATE pending_mutations SET payload=?, status='pending', retry_count=0, last_error=NULL
     WHERE id=? AND status='dead_letter'`,
    [payload, root.id],
  );
  return { direct: root.idempotency_key === tailKey };
}

export async function updateTickLocal(
  db: OfflineDatabase,
  owner: string,
  { uuid, input }: UpdateTickVariables,
  writeWindow = captureLocalWriteWindow(),
): Promise<EditedTick | null> {
  const key = `tick:update:${randomUUID()}`;
  const now = new Date().toISOString();
  const opinionAt = input.opinionAt ?? now;
  let edited: EditedTick | null = null;
  let repairedKey: string | undefined;
  await runLocalWrite(
    db,
    'boardsesh_ticks',
    'update',
    async (txn) => {
      if (!(await isLocalDataStampedFor(txn, owner))) {
        throw new Error('Account changed while editing a tick');
      }
      const tick = await txn.getFirstAsync<TickRow>(
        `SELECT board_type AS boardType, climb_uuid AS climbUuid, status, angle, quality, difficulty,
       COALESCE(attempt_count,1) AS attemptCount, is_benchmark AS isBenchmark,
       COALESCE(comment, '') AS comment, climbed_at AS climbedAt FROM boardsesh_ticks
       WHERE uuid = ? AND (user_id = ? OR user_id IS NULL)`,
        [uuid, owner],
      );
      const previous = await readPendingTickWrite(txn, uuid);
      // A later retry could overwrite a direct edit. Keep it behind the original
      // chain even after a cache reset.
      if (!tick) {
        if (previous) {
          throw new Error('Retry the rejected tick before editing it');
        }
        return;
      }
      const { boardType, climbUuid } = tick;
      const angle = input.angle ?? tick.angle;
      const identity = { boardType, climbUuid, angle };
      const quality = input.quality === undefined ? tick.quality : input.quality;
      const difficulty = input.difficulty === undefined ? tick.difficulty : input.difficulty;
      const status = input.status ?? tick.status;
      const attemptCount = input.attemptCount ?? tick.attemptCount;
      const isBenchmark = input.isBenchmark ?? !!tick.isBenchmark;
      const comment = input.comment ?? tick.comment;
      const climbedAt = input.climbedAt ?? tick.climbedAt;
      // SQLITE_BUSY can surface after a successful commit. An in-place
      // correction retains its original key, so a retry must recognise it too.
      if (repairedKey && (previous?.idempotency_key !== repairedKey || previous.status !== 'dead_letter')) {
        return;
      }
      if (previous?.idempotency_key !== key) {
        // Capture the group before changing its key. Move every copy before
        // checking for remaining ticks, but send only one update to the server.
        const group = [uuid, ...(await readTickTwinUuids(txn, owner, uuid))];
        // A pending edit may have addressed a different copy. The backend expands
        // only the visible tick, so keep targeting that UUID while it is in this group.
        const target = previous?.entity_key && group.includes(previous.entity_key) ? previous.entity_key : uuid;
        let previousAngle = tick.angle;
        if (previous?.status === 'dead_letter' && previous.last_error !== SPRAY_GRADE_REQUIRED) {
          const recovery = await repairRejectedUpdate(txn, target, previous.idempotency_key, input);
          if (!recovery) {
            throw new Error('Retry the rejected tick before editing it');
          }
          // A repaired head already targets the new angle. The final edit must
          // not withdraw a standalone opinion at the never-accepted angle.
          if (recovery.direct && input.angle != null) {
            previousAngle = angle;
          }
        }
        const twinUuids = group.filter((member) => member !== target);
        await txn.runAsync(
          `UPDATE boardsesh_ticks SET angle = ?, status = ?, attempt_count = ?, quality = ?,
        difficulty = ?, is_benchmark = ?, comment = ?, climbed_at = ?, updated_at = ?
        WHERE uuid IN (SELECT value FROM json_each(?))`,
          [
            angle,
            status,
            attemptCount,
            quality,
            difficulty,
            Number(isBenchmark),
            comment,
            climbedAt,
            now,
            JSON.stringify(group),
          ],
        );
        let vacatedAngle: number | undefined;
        if (
          previousAngle !== angle &&
          !(await txn.getFirstAsync(
            `SELECT 1 FROM boardsesh_ticks WHERE board_type = ? AND climb_uuid = ? AND angle = ?
          AND (user_id = ? OR user_id IS NULL) LIMIT 1`,
            [boardType, climbUuid, previousAngle, owner],
          ))
        ) {
          vacatedAngle = previousAngle;
        }
        const repaired =
          boardType === 'spray' &&
          previous &&
          (await repairRejectedSprayTick(txn, target, previous.idempotency_key, { ...input, angle, opinionAt }));
        if (repaired) {
          repairedKey = previous.idempotency_key;
        } else {
          // The queue handler strips local identity metadata from UpdateTickInput.
          await enqueueMeasuredMutation(
            txn,
            'boardsesh_ticks',
            'update',
            {
              ...input,
              ...identity,
              uuid: target,
              opinionAt,
              previousAngle,
              vacatedAngle,
              twinUuids: twinUuids.length ? twinUuids : undefined,
            },
            key,
            { entityKey: target, dependsOnKey: previous?.idempotency_key },
          );
        }
      }
      const state = await readClimbOpinionState(txn, owner, identity);
      const currentOpinion = state ? mergeOpinions(state.pending, state.cached) : null;
      edited = {
        uuid,
        status,
        angle,
        attemptCount,
        quality,
        difficulty,
        isBenchmark,
        comment,
        climbedAt,
        updatedAt: now,
        boardId: null,
        boardDisplayName: null,
        preserveBoard: input.boardUuid === undefined,
        // A missing row is authoritative only after a complete enabled pull.
        currentOpinion:
          currentOpinion ??
          (state?.complete && !state.disabled
            ? {
                ...identity,
                quality: null,
                difficulty: null,
                ratingUpdatedAt: null,
                difficultyUpdatedAt: null,
              }
            : null),
      };
    },
    { writeWindow },
  );
  writeWindow.assertCurrent();
  if (edited) {
    notifyOutboxChanged();
  }
  return edited;
}
