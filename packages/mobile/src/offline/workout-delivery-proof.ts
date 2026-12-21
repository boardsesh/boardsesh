import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { ENDED_WORKOUTS_STORAGE_KEY, readEndedWorkout } from '../lib/ended-workout-store';
import { getPreference } from '../lib/preference-store';
import { buildSessionWorkoutContent, type RecordSessionWorkoutInput } from '../lib/session-workout-plan';
import { readWorkoutRunRecord, WORKOUT_RUN_STORAGE_KEY, WORKOUT_RUN_V2_STORAGE_KEY } from '../lib/workout-run-store';

/**
 * An ended write gets a fresh server revision, but the persisted recap keeps
 * the source revision. Bind both to the exact plan and tick map on this device.
 * A missing digest must neither block delivery nor enable weaker live proof.
 */
export async function endedWorkoutDigest(
  ownerUserId: string,
  sourceRevision: number | undefined,
  { sessionId, stages, ticks, revision }: RecordSessionWorkoutInput,
): Promise<string | null> {
  try {
    return await digestStringAsync(
      CryptoDigestAlgorithm.SHA256,
      JSON.stringify({ ownerUserId, sessionId, sourceRevision, revision, stages, ticks }),
    );
  } catch {
    return null;
  }
}

export async function hasPersistedWorkoutProof(target: Record<string, unknown>, ownerUserId: string): Promise<boolean> {
  const { sessionId, revision } = target;
  if (
    !sessionId ||
    typeof sessionId !== 'string' ||
    typeof revision !== 'number' ||
    !Number.isInteger(revision) ||
    revision <= 0
  ) {
    return false;
  }
  // Read the persisted slots, never the in-memory store. A new ended write
  // can't be proved by a live slot, even one with a later revision.
  const endedWrite = 'endedWorkoutDigest' in target;
  if (!endedWrite) {
    for (const key of [WORKOUT_RUN_STORAGE_KEY, WORKOUT_RUN_V2_STORAGE_KEY]) {
      const slot = await getPreference<unknown>(key);
      if (slot && typeof slot === 'object' && 'userId' in slot && slot.userId !== ownerUserId) {
        continue;
      }
      const run = readWorkoutRunRecord(slot);
      if (
        run?.sessionId === sessionId &&
        run.revision !== undefined &&
        run.revision >= revision &&
        buildSessionWorkoutContent(run) !== null
      ) {
        return true;
      }
    }
  }
  const stored = await getPreference<{ records?: Array<Record<string, unknown>> }>(ENDED_WORKOUTS_STORAGE_KEY);
  if (!Array.isArray(stored?.records)) {
    return false;
  }
  const matches = stored.records.filter((record) => record?.sessionId === sessionId);
  const source = matches.length === 1 ? matches[0] : null;
  const recap = readEndedWorkout(source);
  // The display parser tolerates malformed revisions by dropping them. For
  // proof, only a genuinely absent source revision may stand for a first write.
  if (!recap || recap.userId !== ownerUserId || source?.revision !== recap.revision) {
    return false;
  }
  const content = buildSessionWorkoutContent(recap);
  if (!content) {
    return false;
  }
  if (!endedWrite) {
    // A live write can be finalized after its run has moved to the recap.
    return recap.revision !== undefined && recap.revision >= revision;
  }
  return (
    typeof target.endedWorkoutDigest === 'string' &&
    target.endedWorkoutDigest === (await endedWorkoutDigest(ownerUserId, recap.revision, { ...content, revision }))
  );
}
