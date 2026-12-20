import { getPreference, setPreference } from '../preference-store';
import { readWorkoutRunRecord } from '../workout-run-store';
import { notifyIntegrationFinalizationChanges } from './session-finalization-events';
import type { IntegrationFinalizationIntent } from './session-finalizer';

const storageKey = (userId: string) => `boardsesh_integration_finalizations_v1:${userId}`;

/** Both delivery and manual export inspect the same validated, account-owned snapshot. */
export async function readIntegrationFinalizationIntents(userId: string): Promise<IntegrationFinalizationIntent[]> {
  const stored = await getPreference<unknown>(storageKey(userId), { strictParsing: true });
  if (stored === null) {
    return [];
  }
  if (!Array.isArray(stored)) {
    throw new Error('Invalid integration finalization store');
  }
  return stored.map((candidate: unknown): IntegrationFinalizationIntent => {
    if (!candidate || typeof candidate !== 'object') {
      throw new Error('Invalid integration finalization intent');
    }
    const intent = candidate as Partial<IntegrationFinalizationIntent>;
    if (
      typeof intent.sessionId !== 'string' ||
      typeof intent.nextAttemptAt !== 'number' ||
      !Number.isFinite(intent.nextAttemptAt) ||
      typeof intent.workoutPrepared !== 'boolean'
    ) {
      throw new Error('Invalid integration finalization intent');
    }
    const workout = intent.workout === null ? null : readWorkoutRunRecord(intent.workout);
    if (intent.workout !== null && (!workout || workout.sessionId !== intent.sessionId)) {
      throw new Error('Invalid integration workout snapshot');
    }
    return {
      sessionId: intent.sessionId,
      nextAttemptAt: intent.nextAttemptAt,
      workoutPrepared: intent.workoutPrepared,
      workout,
      // Builds before the strava-integration flag was removed stored an
      // `awaitingFlag` marker on ends captured before flags loaded. It is
      // dropped here, so those intents deliver like any other.
    };
  });
}

/** The app-lifetime worker serializes writes; watchers see only committed intent changes. */
export async function writeIntegrationFinalizationIntents(userId: string, intents: IntegrationFinalizationIntent[]) {
  await setPreference(storageKey(userId), intents);
  notifyIntegrationFinalizationChanges();
}
