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
      // chain even after a cache reset. Only a grade rejection can be repaired here.
      if (previous && (!tick || (previous.status === 'dead_letter' && previous.last_error !== SPRAY_GRADE_REQUIRED))) {
        throw new Error('Retry the rejected tick before editing it');
      }
      if (!tick) {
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
          tick.angle !== angle &&
          !(await txn.getFirstAsync(
            `SELECT 1 FROM boardsesh_ticks WHERE board_type = ? AND climb_uuid = ? AND angle = ?
          AND (user_id = ? OR user_id IS NULL) LIMIT 1`,
            [boardType, climbUuid, tick.angle, owner],
          ))
        ) {
          vacatedAngle = tick.angle;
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
              previousAngle: tick.angle,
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
