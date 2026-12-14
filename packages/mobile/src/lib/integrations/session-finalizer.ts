import type { WorkoutRunRecord } from '../workout-run-store';

export type IntegrationFinalizationIntent = {
  sessionId: string;
  workout: WorkoutRunRecord | null;
  workoutPrepared: boolean;
  nextAttemptAt: number;
};

type FinalizerDependencies = {
  read: () => Promise<IntegrationFinalizationIntent[]>;
  write: (intents: IntegrationFinalizationIntent[]) => Promise<void>;
  isCurrent: () => boolean;
  prepareWorkout: (record: WorkoutRunRecord) => Promise<void>;
  assertReady: (sessionId: string) => Promise<void>;
  finalize: (sessionId: string) => Promise<void>;
  onAcknowledged: (sessionId: string) => void;
  reportError: (error: unknown) => void;
};

const RETRY_DELAYS_MS = [5_000, 30_000, 120_000] as const;
/**
 * Most intents a device keeps. An intent blocked for good (a dead-letter tick,
 * say) must not grow the list forever, so the oldest goes first.
 */
export const MAX_STORED_INTENTS = 20;

/** Durable, account-scoped delivery with a bounded retry budget per app wake. */
export function createIntegrationSessionFinalizer(dependencies: FinalizerDependencies) {
  let stopped = false;
  let running = false;
  let rerun = false;
  // Only local readiness waits may be interrupted by a delivery or reconnect.
  // Keep remote retry deadlines durable, even across app restarts.
  const localRetryAt = new Map<string, number>();
  let wakeGeneration = 0;
  let writes = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempts = new Map<string, number>();
  const current = () => !stopped && dependencies.isCurrent();

  function update(change: (intents: IntegrationFinalizationIntent[]) => IntegrationFinalizationIntent[]) {
    const next = writes.then(async () => {
      if (!current()) {
        return;
      }
      const intents = await dependencies.read();
      if (!current()) {
        return;
      }
      await dependencies.write(change(intents));
    });
    writes = next.catch(() => undefined);
    return next;
  }

  function schedule(at: number) {
    if (!current()) {
      return;
    }
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(
      () => {
        timer = undefined;
        wake();
      },
      Math.max(0, at - Date.now()),
    );
  }

  async function drain() {
    if (!current() || running) {
      rerun = true;
      return;
    }
    running = true;
    let nextWake = Number.POSITIVE_INFINITY;
    try {
      await writes;
      const intents = await dependencies.read();
      for (const intent of intents) {
        if (!current()) {
          break;
        }
        const count = attempts.get(intent.sessionId) ?? 0;
        if (count >= RETRY_DELAYS_MS.length) {
          continue;
        }
        const due = Math.max(intent.nextAttemptAt, localRetryAt.get(intent.sessionId) ?? 0);
        if (due > Date.now()) {
          nextWake = Math.min(nextWake, due);
          continue;
        }
        const startedGeneration = wakeGeneration;
        let requested = false;
        localRetryAt.delete(intent.sessionId);
        try {
          // Preparation can enqueue writes, and always precedes the last read.
          if (intent.workout && !intent.workoutPrepared) {
            await dependencies.prepareWorkout(intent.workout);
            if (!current()) {
              break;
            }
            await update((stored) =>
              stored.map((entry) =>
                entry.sessionId === intent.sessionId ? { ...entry, workoutPrepared: true } : entry,
              ),
            );
          }
          await dependencies.assertReady(intent.sessionId);
          if (!current()) {
            break;
          }
          attempts.set(intent.sessionId, count + 1);
          requested = true;
          await dependencies.finalize(intent.sessionId);
          if (!current()) {
            break;
          }
          // Any successful response acknowledges processing, including an
          // ineligible/non-opted-in no-op. Only errors retain the intent.
          await update((stored) => stored.filter((entry) => entry.sessionId !== intent.sessionId));
          if (current()) {
            dependencies.onAcknowledged(intent.sessionId);
          }
        } catch (error) {
          if (!current()) {
            break;
          }
          // A write can finish while assertReady is reading an older snapshot.
          // The queued rerun must be allowed to recheck immediately.
          if (!requested && startedGeneration !== wakeGeneration) {
            continue;
          }
          const attempted = attempts.get(intent.sessionId) ?? count;
          // Offline/unsaved writes consume a bounded wake too. Outbox delivery,
          // reconnect or foreground grants a fresh budget; nothing is discarded.
          attempts.set(intent.sessionId, Math.max(attempted, count + 1));
          const nextAttemptAt = Date.now() + RETRY_DELAYS_MS[count];
          if (requested) {
            await update((stored) =>
              stored.map((entry) => (entry.sessionId === intent.sessionId ? { ...entry, nextAttemptAt } : entry)),
            );
          } else {
            localRetryAt.set(intent.sessionId, nextAttemptAt);
          }
          if (count + 1 < RETRY_DELAYS_MS.length) {
            nextWake = Math.min(nextWake, nextAttemptAt);
          }
          dependencies.reportError(error);
        }
      }
    } catch (error) {
      dependencies.reportError(error);
    } finally {
      running = false;
      if (Number.isFinite(nextWake)) {
        schedule(nextWake);
      }
      if (rerun && current()) {
        rerun = false;
        wake();
      }
    }
  }

  function wake(freshBudget = false) {
    if (!current()) {
      return;
    }
    if (freshBudget) {
      wakeGeneration++;
      attempts.clear();
      localRetryAt.clear();
    }
    void drain();
  }

  return {
    async remember(sessionId: string, workout: WorkoutRunRecord | null) {
      await update((intents) =>
        intents.some((intent) => intent.sessionId === sessionId)
          ? intents
          : [...intents, { sessionId, workout, workoutPrepared: false, nextAttemptAt: 0 }].slice(-MAX_STORED_INTENTS),
      );
      wake();
    },
    wake,
    stop() {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
      }
    },
  };
}
