import type {
  GetUserAscentsFeedQueryResponse,
  GetUserGroupedAscentsFeedQueryResponse,
  GetMyClimbOpinionQueryVariables,
  UpdateTickResponse,
} from '@boardsesh/graphql/operations';
import {
  getAccountWipeEpoch,
  isBackgrounded,
  isLocalDataStampedFor,
  isSigningOut,
  runGuardedPullWrite,
  writeSyncedClimbOpinion,
  type GraphQLFetch,
  type OfflineDatabase,
  type PendingMutation,
  type SqlExecutor,
} from '@boardsesh/offline-sync';
import type { ClimbOpinion } from '@boardsesh/shared-schema';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { readClimbOpinionLocal } from '../db/queries/get-climb-opinion-local';
import { readPendingTickWrite, readTickTwinUuids } from '../db/queries/tick-twins-local';
import { isAuthCredentialGenerationCurrent } from '../lib/auth-store';
import { reportHandledError } from '../lib/error-reporting';
import { requestClimbOpinion } from '../lib/graphql/request-climb-opinion';

type OpinionKey = GetMyClimbOpinionQueryVariables;
type UpdatedTick = UpdateTickResponse['updateTick'];
type MirrorContext = {
  db: OfflineDatabase;
  owner: string;
  fetch: GraphQLFetch;
  canWrite: () => boolean;
};

function reportMirrorError(error: unknown) {
  // The mutation has already committed. Never charge a tick retry or mark a
  // send as failed because the follow-up read or its SQLite write failed.
  reportHandledError(error, { tags: { source: 'offline-sync', kind: 'tick-opinion-mirror' } });
}

async function mirrorContext(
  db: OfflineDatabase,
  generation: number,
  readOwner: () => Promise<string | null>,
  fetch: GraphQLFetch,
): Promise<MirrorContext | undefined> {
  const epoch = getAccountWipeEpoch();
  const canWrite = () =>
    isAuthCredentialGenerationCurrent(generation) &&
    getAccountWipeEpoch() === epoch &&
    !isSigningOut() &&
    !isBackgrounded();
  const owner = await readOwner();
  if (!owner || !canWrite() || !(await isLocalDataStampedFor(db, owner)) || !canWrite()) {
    return;
  }
  return { db, owner, fetch, canWrite };
}

async function refreshOpinions(
  context: MirrorContext,
  key: OpinionKey,
  otherAngle?: number,
  patchTick?: (txn: SqlExecutor) => Promise<void>,
): Promise<ClimbOpinion | undefined> {
  const { db, owner, fetch, canWrite } = context;
  if (!canWrite()) {
    return;
  }
  // Even if the local logbook still has a sibling, only the server knows
  // whether the last tick moved or disappeared on another device.
  const angles = otherAngle === undefined || otherAngle === key.angle ? [key.angle] : [key.angle, otherAngle];
  const snapshots = await Promise.all(
    angles.map(async (angle) => {
      try {
        const getMyClimbOpinion = await requestClimbOpinion(fetch, { ...key, angle });
        if (
          getMyClimbOpinion &&
          (getMyClimbOpinion.boardType !== key.boardType ||
            getMyClimbOpinion.angle !== angle ||
            !getMyClimbOpinion.climbUuid)
        ) {
          throw new Error('Unexpected climb opinion identity');
        }
        return getMyClimbOpinion;
      } catch (error) {
        if (canWrite()) {
          reportMirrorError(error);
        }
        return undefined;
      }
    }),
  );
  if (!canWrite()) {
    return;
  }
  let current: ClimbOpinion | null = null;
  const committed = await runGuardedPullWrite(
    db,
    { site: 'tick-opinions', canWrite, sizing: patchTick ? 'foreground' : 'background' },
    async (txn) => {
      if (!(await isLocalDataStampedFor(txn, owner)) || !canWrite()) {
        return;
      }
      await patchTick?.(txn);
      if (snapshots.includes(null)) {
        await txn.execAsync(
          "INSERT OR REPLACE INTO sync_meta (key,value) VALUES ('checkpoint:climb-opinions-mode','off')",
        );
      } else {
        for (const opinion of snapshots) {
          if (!opinion) {
            continue;
          }
          await writeSyncedClimbOpinion(txn, owner, opinion);
          if (opinion.climbUuid !== key.climbUuid) {
            await txn.runAsync(
              `UPDATE boardsesh_ticks SET climb_uuid = ? WHERE board_type = ? AND climb_uuid = ?
                AND (user_id = ? OR user_id IS NULL)`,
              [opinion.climbUuid, key.boardType, key.climbUuid, owner],
            );
          }
        }
        if (patchTick && snapshots[0]) {
          current = await readClimbOpinionLocal(txn, owner, snapshots[0]);
        }
      }
      if (!canWrite()) {
        throw new Error('Account changed during tick reconciliation');
      }
    },
  );
  return committed && canWrite() ? (current ?? undefined) : undefined;
}

// An online logbook page can arrive before this device has pulled its tick.
// Only use the signed-in climber's feed to locate an opinion, and still fetch
// the decision from the server. A feed grade is a historical snapshot.
function findFeedSource(queryClient: QueryClient, owner: string, uuid: string): OpinionKey | undefined {
  const grouped = queryClient.getQueriesData<InfiniteData<GetUserGroupedAscentsFeedQueryResponse>>({
    queryKey: ['userGroupedAscentsFeed', owner],
  });
  for (const [, feed] of grouped) {
    for (const page of feed?.pages ?? []) {
      for (const group of page.userGroupedAscentsFeed.groups) {
        const item = group.items.find((tick) => tick.uuid === uuid);
        if (item) {
          return { boardType: item.boardType, climbUuid: item.climbUuid, angle: item.angle };
        }
      }
    }
  }
  const flat = queryClient.getQueriesData<InfiniteData<GetUserAscentsFeedQueryResponse>>({
    queryKey: ['userAscentsFeed', owner],
  });
  for (const [, feed] of flat) {
    for (const page of feed?.pages ?? []) {
      const item = page.userAscentsFeed.items.find((tick) => tick.uuid === uuid);
      if (item) {
        return { boardType: item.boardType, climbUuid: item.climbUuid, angle: item.angle };
      }
    }
  }
}

/** Capture the old angle before a concurrent pull can move or delete it. */
export async function prepareTickMirror(
  db: OfflineDatabase,
  uuid: string,
  generation: number,
  readOwner: () => Promise<string | null>,
  fetch: GraphQLFetch,
  queryClient?: QueryClient,
) {
  try {
    const context = await mirrorContext(db, generation, readOwner, fetch);
    if (!context) {
      return;
    }
    const { owner, canWrite } = context;
    const local = await db.getFirstAsync<OpinionKey>(
      `SELECT board_type AS boardType, climb_uuid AS climbUuid, angle FROM boardsesh_ticks
       WHERE uuid = ? AND (user_id = ? OR user_id IS NULL)`,
      [uuid, owner],
    );
    const source = local ?? (queryClient && findFeedSource(queryClient, owner, uuid));
    if (!source || !canWrite()) {
      return;
    }
    return async (tick: UpdatedTick | null) => {
      const destination = { ...source, angle: tick?.angle ?? source.angle };
      try {
        return await refreshOpinions(context, destination, source.angle, async (txn) => {
          // An edit queued during this round trip still owns the snapshot.
          if (await readPendingTickWrite(txn, uuid)) {
            return;
          }
          const group = [uuid, ...(await readTickTwinUuids(txn, owner, uuid))];
          const where = 'uuid IN (SELECT value FROM json_each(?)) AND (user_id = ? OR user_id IS NULL)';
          const binds = [JSON.stringify(group), owner];
          if (!tick) {
            await txn.runAsync(`DELETE FROM boardsesh_ticks WHERE ${where}`, binds);
            return;
          }
          await txn.runAsync(
            `UPDATE boardsesh_ticks SET angle = ?, status = ?, attempt_count = ?, quality = ?, difficulty = ?,
               is_benchmark = ?, comment = ?, climbed_at = ?, updated_at = ? WHERE ${where}`,
            [
              tick.angle,
              tick.status,
              tick.attemptCount,
              tick.quality,
              tick.difficulty,
              Number(tick.isBenchmark),
              tick.comment,
              tick.climbedAt,
              tick.updatedAt,
              ...binds,
            ],
          );
        });
      } catch (error) {
        if (canWrite()) {
          reportMirrorError(error);
        }
        return undefined;
      }
    };
  } catch (error) {
    reportMirrorError(error);
    return undefined;
  }
}

export async function acknowledgeTickWrite(
  db: OfflineDatabase,
  mutation: PendingMutation,
  fetch: GraphQLFetch,
  generation: number,
  readOwner: () => Promise<string | null>,
) {
  if (mutation.table_name !== 'boardsesh_ticks') {
    return;
  }
  try {
    const payload = JSON.parse(mutation.payload) as Partial<OpinionKey> & {
      qualityEdited?: boolean;
      difficultyEdited?: boolean;
      previousAngle?: number;
      vacatedAngle?: number;
    };
    const { boardType, climbUuid, angle } = payload;
    const previousAngle = payload.previousAngle ?? payload.vacatedAngle;
    if (
      !boardType ||
      !climbUuid ||
      angle == null ||
      (!payload.qualityEdited && !payload.difficultyEdited && (previousAngle === undefined || previousAngle === angle))
    ) {
      return;
    }
    const context = await mirrorContext(db, generation, readOwner, fetch);
    if (context) {
      await refreshOpinions(context, { boardType, climbUuid, angle }, previousAngle);
    }
  } catch (error) {
    reportMirrorError(error);
  }
}
