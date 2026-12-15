import type { SQL } from 'drizzle-orm';
import type { ClaimedCredential, ProviderSyncDb, RoutineSyncRecorder, SyncBatchRunner } from '@boardsesh/db/queries';
import { logger } from '../../utils/logger';
import type { BackgroundJobContext } from './types';

/** How the provider-specific half reports back. Mirrors the runners' `SyncOutcome`. */
export type ProviderSyncOutcome = {
  status: 'active' | 'error' | 'expired';
  error?: string;
  transient?: boolean;
  /** The provider answered 429 with a readable `Retry-After`. */
  retryAfterMs?: number;
};

export type SyncProvider = 'aurora' | 'kilter';

/**
 * The provider-specific half every provider sync family shares: which
 * credentials the provider's runner can sync, and how to sync one claimed
 * credential with every write going through the caller's fenced runner.
 */
export type ProviderSyncAdapter = {
  provider: SyncProvider;
  /** The interactive family that runs a first sync for this provider's accounts. */
  interactiveFamily: 'aurora-user-sync' | 'kilter-user-sync';
  candidateFilter: SQL | undefined;
  /** `signal` defaults to the run's; the routine cycle passes a per-credential deadline. */
  sync(
    credential: ClaimedCredential,
    transaction: SyncBatchRunner,
    signal?: AbortSignal,
    recordRoutineOutcome?: RoutineSyncRecorder,
  ): Promise<ProviderSyncOutcome>;
  /**
   * Record a transient failure the runner itself never saw (the routine
   * cycle's per-credential deadline) through the daemons' bookkeeping: the
   * attempt clock, `consecutive_failures` (so backoff parks the account) and
   * `last_sync_error`, never the status the climber sees.
   */
  recordTransientFailure(credential: ClaimedCredential, transaction: ProviderSyncDb, code: string): Promise<void>;
};

/**
 * Build the adapter for `provider`: the one place a family turns a claimed
 * credential into a runner call. Aurora skips the board-wide shared sync and
 * Kilter the catalog: both have their own scheduled families. Every user-sync
 * page or flush, and every credential write, goes through `transaction`; the
 * appliers recompute climb stats after each page commits, in batches of their
 * own, because `transaction` is set.
 *
 * The runners are loaded here, not at module scope: the registry is imported on
 * every backend, operator and worker boot, and the sync runners pull in the
 * whole provider stack that only a provider worker ever runs.
 */
export async function loadProviderSyncAdapter(
  context: BackgroundJobContext,
  provider: SyncProvider,
): Promise<ProviderSyncAdapter> {
  const onLog = (message: string) => logger.debug(message, { runId: context.runId, family: context.family });
  // The outcome carries the failure; the message can hold provider detail, so
  // only the bounded code ever reaches the ledger.
  const onError = () => {};
  if (provider === 'aurora') {
    const { SyncRunner, recordAuroraSyncFailure, syncableAuroraCredentialsFilter } =
      await import('@boardsesh/aurora-sync/runner');
    return {
      provider,
      interactiveFamily: 'aurora-user-sync',
      candidateFilter: syncableAuroraCredentialsFilter(),
      sync(credential, transaction, signal = context.signal, recordRoutineOutcome) {
        const runner = new SyncRunner({ db: context.database, transaction, signal, onLog, onError });
        return runner.syncCredential(credential, { skipSharedSync: true, recordRoutineOutcome });
      },
      recordTransientFailure: (credential, transaction, code) => recordAuroraSyncFailure(transaction, credential, code),
    };
  }
  const [{ SyncRunner, recordKilterFailure, syncableKilterCredentialsFilter }, { KilterApiError }] = await Promise.all([
    import('@boardsesh/kilter-sync/runner'),
    import('@boardsesh/kilter-sync/api'),
  ]);
  return {
    provider,
    interactiveFamily: 'kilter-user-sync',
    candidateFilter: syncableKilterCredentialsFilter(),
    async recordTransientFailure(credential, transaction, code) {
      // `timeout` is a transient Kilter code: status untouched, backoff counted.
      await recordKilterFailure(transaction, credential, new KilterApiError('timeout', code));
    },
    sync(credential, transaction, signal = context.signal, recordRoutineOutcome) {
      // The Keycloak token refresh runs unfenced on the worker's pool, exactly
      // as the daemon does it: its own transaction holds the credential row
      // `FOR UPDATE` across the Keycloak call, so rotating refresh tokens are
      // read and written under one lock.
      const runner = new SyncRunner({ db: context.database, onLog, onError });
      return runner.runCycleForCredential(context.database, credential, {
        transaction,
        signal,
        skipCatalogSync: true,
        recordRoutineOutcome,
      });
    },
  };
}
