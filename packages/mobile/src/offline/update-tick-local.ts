import { randomUUID } from 'expo-crypto';
import type { UpdateTickResponse, UpdateTickVariables } from '@boardsesh/graphql/operations';
import {
  isLocalDataStampedFor,
  writeLocalClimbOpinion,
  type OfflineDatabase,
  type SqlExecutor,
} from '@boardsesh/offline-sync';
import type { ClimbOpinion } from '@boardsesh/shared-schema';
import { readClimbOpinionLocal } from '../db/queries/get-climb-opinion-local';
import { readTickTwinUuids } from '../db/queries/tick-twins-local';
import { enqueueMeasuredMutation } from './offline-write-context';
import { captureLocalWriteWindow } from './local-write-window';
import { runLocalWrite } from './interactive-write';
import { notifyOutboxChanged } from './outbox-store';

type EditedTick = UpdateTickResponse['updateTick'] & { currentOpinion: ClimbOpinion; preserveBoard: boolean };
type TickRow = Pick<
  EditedTick,
  'status' | 'attemptCount' | 'quality' | 'difficulty' | 'angle' | 'climbedAt' | 'comment'
> & {
  boardType: string;
  climbUuid: string;
  isBenchmark: number;
};

const pendingWrite = `SELECT idempotency_key, entity_key FROM pending_mutations WHERE table_name = 'boardsesh_ticks'
  AND (idempotency_key = ? OR entity_key = ? OR
    ? IN (SELECT value FROM json_each(CASE WHEN json_valid(payload) THEN payload END, '$.twinUuids')))
  ORDER BY id DESC LIMIT 1`;

export async function hasPendingTickWrite(db: SqlExecutor, uuid: string) {
  return !!(await db.getFirstAsync(pendingWrite, [uuid, uuid, uuid]));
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
      const previous = await txn.getFirstAsync<{ idempotency_key: string; entity_key: string | null }>(pendingWrite, [
        uuid,
        uuid,
        uuid,
      ]);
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
          await writeLocalClimbOpinion(
            txn,
            owner,
            { ...identity, angle: tick.angle, qualityEdited: true, difficultyEdited: true, opinionAt },
            now,
          );
        }
        await writeLocalClimbOpinion(txn, owner, { ...identity, ...input, opinionAt }, now);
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
            vacatedAngle,
            twinUuids: twinUuids.length ? twinUuids : undefined,
          },
          key,
          { entityKey: target, dependsOnKey: previous?.idempotency_key },
        );
      }
      const currentOpinion = await readClimbOpinionLocal(txn, owner, identity);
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
        currentOpinion: currentOpinion ?? {
          ...identity,
          quality: null,
          difficulty: null,
          ratingUpdatedAt: null,
          difficultyUpdatedAt: null,
        },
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
