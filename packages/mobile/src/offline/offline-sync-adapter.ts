import { runDiagnosticOperation } from '../lib/mobile-diagnostics';
import { createSyncDiagnostics } from './sync-diagnostics';
// Mobile binding of @boardsesh/offline-sync's injected seams. The package is
// platform-free; this adapter supplies the react-native pieces exactly once:
//
//   - connectivity probe   → React Query's onlineManager, which since #4862 is
//                            written only by the connectivity store
//                            (src/lib/connectivity)
//   - server availability  → the store's deduped /health/db confirmation, so a
//                            drain does not spend retry budget on a backend
//                            that is known to be down
//   - scheduler wake-ups   → AppState 'active' transitions + connectivity edges
//   - schema-drift + cycle telemetry → Sentry / PostHog / dev console
//   - download keep-awake  → every progress frame also feeds the store that
//                            decides whether a user-started download should
//                            hold the screen on (issue #4310)
//
// RULE: mobile code never imports drainMutationQueue / startSyncScheduler /
// triggerSync / pullSync from '@boardsesh/offline-sync' directly — always from
// here. The package's isOnline default assumes online; only this adapter
// guarantees the real probe is attached, so a direct import would silently
// drain (and burn retry budget) while offline — and, since #4238, would also
// run a whole pull cycle offline, reporting a snapshot-bootstrap failure per
// enabled-but-undownloaded board on the way.

import { AppState, Platform, type AppStateStatus } from 'react-native';
import { randomUUID } from 'expo-crypto';
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { onlineManager, type QueryClient } from '@tanstack/react-query';
// The adapter is the one sanctioned importer of the raw engine entry points.
// oxlint-disable-next-line no-restricted-imports
import {
  drainMutationQueue as drainMutationQueueCore,
  startSyncScheduler as startSyncSchedulerCore,
  triggerSync as triggerSyncCore,
  pullSync as pullSyncCore,
  setBackgrounded,
  isScopeDownloadComplete,
  setPullWriteSettledReporter,
  getSqliteWriteSite,
  type DrainOptions,
  type OutboxOwnerRefusal,
  type MutationDeadLetterReporter,
  type MutationDeliveryEvent,
  type MutationStatusListenerFailure,
  type DrainQueue,
  type GraphQLFetch,
  type OfflineDatabase,
  type BootstrapMetadataChangedReporter,
  type CoverageEvaluatedReporter,
  type BootstrapPathRecoveredReporter,
  type BootstrapRetryScheduledReporter,
  type CoverageResetReporter,
  type ScopeDownloadCompleteReporter,
  type ScopeDownloadStartReporter,
  type ScopeDownloadContext,
  type ScopeDownloadLifecycleEvent,
  type SchedulerTriggers,
  type SchemaDriftReporter,
  type SnapshotBootstrapErrorReport,
  type SnapshotBootstrapErrorReporter,
  type SnapshotSource,
  type SyncOptions,
  type SyncProgressSink,
  type AbandonedDownloadInfo,
  type PullWriteSettledReport,
} from '@boardsesh/offline-sync';
import { SHARED_EVENTS, sanitizeErrorForAnalytics } from '@boardsesh/analytics';
import { publishMutationDeliveryEvent } from './mutation-delivery-store';
export { subscribeMutationDelivery } from './mutation-delivery-store';
import { getErrorStatus, isNetworkError, isServerUnavailableError } from '@boardsesh/offline-sync/error-classification';
import {
  confirmBackendAvailability,
  getConnectivitySnapshot,
  refreshDeviceState,
  subscribeConnectivity as subscribeConnectivityStore,
} from '../lib/connectivity/connectivity-store';
import { reportHandledError, addErrorBreadcrumb } from '../lib/error-reporting';
import { getJsRestartCount } from '../lib/launch-reload-window';
import { isOfflineEngineEnabled } from '../lib/offline-engine';
import { captureAuthCredentialGeneration, getAuthToken, isAuthCredentialGenerationCurrent } from '../lib/auth-store';
import { userIdFromJwt } from '../lib/jwt-user-id';
import { takeDownloadTrigger } from '../settings';
import {
  downloadFunnelProperties,
  getDownloadRequestContext,
  observeDownloadScope,
  recordDownloadCompleted,
  recordDownloadStarted,
} from './download-request-telemetry';
import { track } from '../lib/analytics';
import { getSyncStatusSnapshot } from '../sync/sync-status';
import { getDownloadActivityGeneration } from '../sync/download-activity-store';
import {
  clearUserStartedDownload,
  getPendingUserStartedDownloads,
  noteDownloadProgress,
  takeDownloadTelemetry,
} from './download-keep-awake-store';
import { createSprayWallDeletedSink, sprayWallPhotoSink } from './spray-photo-sink';
import { holdIndexSyncOptions } from './hold-index-parser';
import { acknowledgeClimbWrite } from './acknowledge-climb-write';
import { resolveSprayWallCapability } from './opened-spray-wall-pins';
import { getDownloadRequest, getDownloadRequests, requestDownload, transitionDownload } from './download-lifecycle';
import { isDownloadRemovalPending } from './download-removal';

function isDownloadContextCurrent(context: ScopeDownloadContext | undefined): boolean {
  return context?.accountGeneration === undefined || isAuthCredentialGenerationCurrent(context.accountGeneration);
}

function downloadLifecycleOptions(): Pick<SyncOptions, 'getScopeDownloadContext' | 'onScopeDownloadLifecycle'> {
  const generation = getDownloadActivityGeneration();
  return {
    getScopeDownloadContext(scopeKey) {
      if (generation !== getDownloadActivityGeneration()) return undefined;
      const request = getDownloadRequest(scopeKey);
      if (!request) return undefined;
      return {
        requestId: request.requestId,
        attemptId: randomUUID(),
        accountGeneration: captureAuthCredentialGeneration(),
      };
    },
    onScopeDownloadLifecycle(event: ScopeDownloadLifecycleEvent) {
      if (generation !== getDownloadActivityGeneration() || !isDownloadContextCurrent(event.context)) return;
      const previous = getDownloadRequest(event.scopeKey);
      if (previous && isDownloadRemovalPending(previous.requestId)) return;
      const resumed =
        event.state === 'started' &&
        previous?.attemptId !== undefined &&
        previous.attemptId !== event.context.attemptId;
      const transitionContext =
        event.stage === 'preparation'
          ? { scopeKey: event.scopeKey, requestId: event.context.requestId }
          : { scopeKey: event.scopeKey, ...event.context };
      transitionDownload(transitionContext, resumed ? 'resumed' : event.state, {
        reason: resumed && previous?.state === 'started' ? 'previous-attempt-unresolved' : event.reason,
        stage: event.stage,
        completionSource: event.completionSource,
      });
    },
  };
}

/** Recover observable state, without inventing requests or timing work done before this bundle. */
async function reconcileDownloadRequests(db: OfflineDatabase, getEnabledBoards: () => string[]): Promise<void> {
  const generation = getDownloadActivityGeneration();
  const accountGeneration = captureAuthCredentialGeneration();
  const enabled = new Set(getEnabledBoards());
  try {
    for (const scopeKey of new Set([...enabled, ...getDownloadRequests().map((request) => request.scopeKey)])) {
      const request = getDownloadRequest(scopeKey);
      if (!enabled.has(scopeKey)) {
        if (request && isDownloadRemovalPending(request.requestId)) continue;
        if (request) transitionDownload(request, 'abandoned', { reason: 'disabled' });
        continue;
      }
      const completed = await isScopeDownloadComplete(db, scopeKey);
      if (generation !== getDownloadActivityGeneration() || !isAuthCredentialGenerationCurrent(accountGeneration))
        return;
      // A disable/re-enable during the read belongs to a different request.
      if (getDownloadRequest(scopeKey)?.requestId !== request?.requestId || !getEnabledBoards().includes(scopeKey))
        continue;
      if (completed && request)
        transitionDownload(request, 'completed', { completionSource: request.attemptId ? 'recovered' : 'cached' });
      else if (!completed && !request) requestDownload(scopeKey, 'unknown', 'recovered');
    }
  } catch {
    // Locked/unavailable storage is retried after the next cycle. Never gate sync.
  }
}

// Exported so non-drain reporters can record the one dimension that decides
// whether a failed local write actually lost data: a tick that falls through to
// the network save is fine online and gone offline (see board-adapter).
export const isOnline = () => onlineManager.isOnline();

/**
 * Is a sync worth starting right now? Offline mode off, an uplink attached, and
 * that uplink not KNOWN to be dead. `unknown` reachability counts as usable —
 * it means NetInfo has not finished probing, never that the upstream is down —
 * while a captive portal or a dead gym upstream is the explicit `unreachable`
 * case that must not kick a cycle.
 */
function isUsableConnection(): boolean {
  const snapshot = getConnectivitySnapshot();
  return !snapshot.effectiveOffline && snapshot.deviceReachability !== 'unreachable';
}

/**
 * Read current reachability after an offline-surface download request is armed.
 * This closes the ordering race where the reconnect edge lands just before the
 * setting write: the scheduler consumed the edge, but this current-state probe
 * can still kick the newly enabled scope.
 *
 * It no longer writes `onlineManager.setOnline(true)` on the way (#4862). The
 * connectivity store is the single writer of that value now, and a second one
 * here could declare the app online while the store had just confirmed the
 * backend unreachable — which is the exact "looks online, answers nothing"
 * state this work exists to remove. `refreshDeviceState()` gives the store the
 * fresh NetInfo read instead, so the answer below is current either way.
 */
export async function hasUsableInternetConnection(): Promise<boolean> {
  await refreshDeviceState();
  return isUsableConnection();
}

function reportMutationStatusListenerFailure({ error, event }: MutationStatusListenerFailure): void {
  try {
    reportHandledError(error, {
      tags: { source: 'offline-sync', kind: 'mutation-status-listener' },
      extra: { tableName: event.tableName, operation: event.operation, status: event.status },
    });
  } catch (reportingError) {
    if (__DEV__) console.warn('[MutationQueue] delivery-listener error reporter failed:', reportingError);
  }
}

function publishMutationDelivery(event: MutationDeliveryEvent): void {
  publishMutationDeliveryEvent(event, reportMutationStatusListenerFailure);
}

// A queued write we will never deliver. Both channels are deliberate: Sentry
// because a dead letter is a defect (the drainer never dead-letters for lack of
// a connection, so this is always a real rejection or an exhausted retry
// budget), and PostHog because only a rate across the fleet says whether it is
// one broken account or a systemic loss. The `{ cause }` is load-bearing for the
// same reason it is on reportSnapshotBootstrapError: reportHandledError
// classifies what it is handed, and a synthetic wrapper with no cause matches
// nothing (issue #4238).
const reportMutationDeadLettered: MutationDeadLetterReporter = ({
  tableName,
  operation,
  idempotencyKey,
  reason,
  retryCount,
  maxRetries,
  queuedForMs,
  status,
  errorMessage,
  error,
}) => {
  reportHandledError(new Error(`Offline ${tableName} ${operation} dead-lettered (${reason})`, { cause: error }), {
    tags: { source: 'offline-sync', kind: 'mutation-dead-letter', reason },
    extra: { tableName, operation, idempotencyKey, reason, retryCount, maxRetries, status, queuedForMs, errorMessage },
  });
  // idempotencyKey stays out of the analytics props on purpose: it is a raw
  // uuid for ticks and a per-climb key for favorites, i.e. unbounded cardinality.
  track(SHARED_EVENTS.OfflineMutationDeadLettered, {
    tableName,
    operation,
    reason,
    retryCount,
    status,
    queuedForMs,
    error: sanitizeErrorForAnalytics(error),
  });
};

const reportSchemaDrift: SchemaDriftReporter = (drift) => {
  addErrorBreadcrumb({
    category: 'offline-sync.schema-compatibility',
    message: 'Ignored compatible extra sync column',
    level: 'info',
    data: drift,
  });
};

// The failure reasons that end a download for good, as opposed to one attempt
// at it. Each fires at most once per `Offline Board Download Started`.
const ABANDONED_REASONS: readonly SnapshotBootstrapErrorReport['reason'][] = [
  'abandoned-removed',
  'abandoned-signed-out',
  'abandoned-disabled',
];

/**
 * The keep-awake props a download event carries (issue #4310), read from the
 * store and reset there.
 *
 * `suspendedMs` is sent on iOS only. It is the sum of the gaps in a JS timer,
 * and on iOS a gap means the process was suspended. React Native on Android
 * stops JS timers when the activity pauses while JS keeps running, so the same
 * gap there is ordinary work: 60 progress frames 3.5 s apart would read as
 * 210 s of "suspension". Absent is the honest value off iOS.
 */
function downloadKeepAwakeProps(scopeKey: string): { keepAwake: boolean; suspendedMs?: number } {
  const { keepAwake, suspendedMs } = takeDownloadTelemetry(scopeKey);
  return Platform.OS === 'ios' ? { keepAwake, suspendedMs } : { keepAwake };
}

// Offline-download telemetry. Both handlers are wired unconditionally (like
// reportSchemaDrift above). reportSnapshotBootstrapError is inert without a
// `snapshotSource` (the engine only calls it from the bootstrap phase, which
// it skips entirely without one); reportScopeDownloadComplete fires for EVERY
// scope's first full download — paged crawls included — because the
// snapshot-vs-paged rollout comparison needs both methods to emit the event.
// The `{ cause }` is load-bearing, not decoration: reportHandledError classifies
// the error it is handed, and this synthetic wrapper matches nothing on its own,
// so every offline user's bootstrap failure used to land in Sentry at `level:
// error` with `extra.cause: null` (issue #4238). The shared classifier walks a
// `.cause` chain three deep, so attaching the real cause is all it takes to get
// the network downgrade — and `expected` (set by the engine for transport-shaped
// failures) forces the warning even when the cause is an unrecognised shape.
const reportSnapshotBootstrapError: SnapshotBootstrapErrorReporter = ({
  downloadContext,
  scopeKey,
  stage,
  attempt,
  cause,
  expected,
  reason,
  aborted,
  transferCompleted,
  downloadRequest,
}) => {
  if (!isDownloadContextCurrent(downloadContext)) return;
  // The funnel's Failed leg (issue #4316). Sentry alone could never answer "what
  // fraction of downloads fail, and at which stage" — it groups by exception
  // shape, not by scope, and expected transport failures are deliberately
  // downgraded there. Same call site, so the two can never disagree about
  // whether a failure happened.
  //
  // `aborted` rides along so a failure-RATE query can exclude the teardowns (a
  // pocketed phone, a board removed elsewhere in the app) that are now reported
  // here for funnel completeness rather than because anything broke.
  //
  // The keep-awake props (issue #4310) ride on every report of an attempt, and
  // `keepAwake` carries forward to the download's next event. The three
  // `abandoned-*` reports carry neither: no attempt ran, and by the time a
  // removal or a toggle-off reports, the board has left `syncEnabledBoards`
  // and the store has dropped its record. A value there would read false for
  // a download that did hold the screen.
  const downloadAbandoned = ABANDONED_REASONS.includes(reason);
  track(SHARED_EVENTS.OfflineBoardDownloadFailed, {
    ...(downloadContext ? { requestId: downloadContext.requestId, attemptId: downloadContext.attemptId } : {}),
    ...downloadFunnelProperties(scopeKey, downloadRequest),
    scopeKey,
    stage,
    attempt,
    expected,
    reason,
    aborted,
    ...(transferCompleted === undefined ? {} : { transferCompleted }),
    errorMessage: cause instanceof Error ? cause.message : String(cause),
    ...(downloadAbandoned ? {} : downloadKeepAwakeProps(scopeKey)),
    offlineEngineEnabled: isOfflineEngineEnabled(),
  });
  // A teardown is not a defect and there are as many of them as there are lock
  // screens, so it stops at the funnel. Sending them would bury the artifact and
  // database failures this issue exists to surface.
  if (aborted) return;
  reportHandledError(
    new Error(`Snapshot bootstrap failed for ${scopeKey} at stage "${stage}" (attempt ${attempt})`, { cause }),
    {
      ...(expected ? { level: 'warning' as const } : {}),
      // `stage` and `reason` are TAGS, not just extras: Sentry can only search and
      // group on tags, and chasing BOARDSESH-D7 through `extra.stage` is exactly
      // what made "which phase is this?" unanswerable from the issue page.
      tags: {
        source: 'offline-sync',
        kind: 'snapshot-bootstrap',
        stage,
        reason,
        ...(expected ? { expected_offline: true } : {}),
      },
      extra: {
        scopeKey,
        stage,
        attempt,
        expected,
        reason,
        cause: cause instanceof Error ? cause.message : cause,
        causeName: cause instanceof Error ? cause.name : null,
      },
    },
  );
};

/**
 * The funnel's other missing terminal (issue #4406): the climber removed the
 * board while its download was still running.
 *
 * Routed through `reportSnapshotBootstrapError` rather than a `track()` of its
 * own so the Failed leg has exactly one shape and one call site — the two could
 * otherwise disagree about what a failed download looks like. `aborted: true`
 * keeps it out of Sentry (a Remove tap is not a defect) and out of any failure
 * RATE, while the `abandoned-removed` reason is what makes abandonment
 * countable: it fires at most once per `Offline Board Download Started`, from
 * the teardown that deletes the marker.
 */
export const reportScopeDownloadAbandoned = ({ scopeKey }: AbandonedDownloadInfo): void => {
  reportSnapshotBootstrapError({
    scopeKey,
    stage: 'board-removed',
    // No retry budget was spent — the same "nothing was burned" zero every other
    // teardown report sends.
    attempt: 0,
    cause: new Error(`Offline download for ${scopeKey} was removed before it finished`),
    expected: true,
    reason: 'abandoned-removed',
    aborted: true,
  });
};

/**
 * The same terminal for every OTHER way a download ends for good (issue #4452):
 * the paths that de-list a board instead of deleting it.
 *
 * `removeBoardScopeData` was the only ender that reported, which left the funnel
 * blind to every path that empties `syncEnabledBoards` — all three sign-outs and
 * the My Boards toggle-off. The pull client's board loop iterates only ENABLED
 * scopes, so a de-listed scope's `Offline Board Download Started` stays open
 * forever even when nothing was deleted and the marker is still sitting there.
 *
 * One shape, one call site, same as #4406's: `stage: 'abandoned'` (no bootstrap
 * stage produced this, and it is NOT `board-removed` — nothing was removed),
 * `aborted: true` so it stays out of Sentry and out of any failure rate, and
 * `attempt: 0` because no retry budget was spent. The reason is the only thing
 * that varies, and it names which de-listing it was.
 */
const reportScopeDownloadAbandonedOnDelist = (
  scopeKey: string,
  reason: 'abandoned-signed-out' | 'abandoned-disabled',
  what: string,
): void => {
  reportSnapshotBootstrapError({
    scopeKey,
    stage: 'abandoned',
    attempt: 0,
    cause: new Error(`Offline download for ${scopeKey} was ${what} before it finished`),
    expected: true,
    reason,
    aborted: true,
  });
};

/** Sign-out ended it — the explicit wipe, or any sign-out that de-listed the board. */
export const reportScopeDownloadAbandonedOnSignOut = ({ scopeKey }: { scopeKey: string }): void => {
  reportScopeDownloadAbandonedOnDelist(scopeKey, 'abandoned-signed-out', 'signed out from');
};

/** The climber turned the board off from My Boards, keeping the rows on disk. */
export const reportScopeDownloadAbandonedOnDisable = ({ scopeKey }: { scopeKey: string }): void => {
  reportScopeDownloadAbandonedOnDelist(scopeKey, 'abandoned-disabled', 'turned off');
};

// Fired once per board scope's initial download so the snapshot-bootstrap
// warm-up can be compared against the plain paged crawl in the field (which
// path actually got used, and how long it took).
// The phase breakdown rides on THIS event rather than a new one (issue #4310):
// the question it answers — "of a 2m55s Kilter download, how much is the
// artifact and how much is the grades crawl behind it?" — is a property of the
// download that just completed, and splitting it across two events would make
// every funnel query a join. Only the phases NOT already carried by the
// per-scope timings above are emitted: `phases` also holds cycle-scoped copies
// of download/import/artifact bytes, and the timings' absent-when-unknown
// versions are the honest ones (a 0 from a later-cycle completion would read as
// a real measurement). The same rule now covers the two grade row counts
// (issue #4393): the engine omits `gradesRows` when this cycle only picked up
// the tail of a crawl an earlier cycle started, and omits `gradesArtifactRows`
// when no grades artifact imported this cycle — a 0 for either would read as
// "this board has no grades".
// `bootstrapHealed` is emitted because the engine's own doc makes it the
// required filter for snapshot-vs-paged percentile comparisons (a healed scope's
// duration excludes the paged work earlier cycles did) — it was computed and
// then silently dropped here, which made that comparison unanswerable.
// The import split (issue #4310) follows the SAME absent-when-unknown rule, and
// for the same reason: a cycle that ran no import did not spend that time, and
// most completions are exactly that. `importLockMaxMs` is the longest single
// exclusive-transaction hold — the worst case a concurrent user write has to
// survive (#4314) — and is the number this change is judged on; query the six
// `import*` props with `importMs IS NOT NULL` or the p90 is dominated by
// import-free cycles.
// `gradesDownloadMs` / `gradesVerifyMs` / `gradesLockMs` close the other half:
// `importGradesForScope` runs its own transfer and its own exclusive
// transaction, and neither was visible in any phase field, which is most of the
// ~11s p50 gap between `durationMs` and the sum of the phases. Those three take
// their OWN `IS NOT NULL` filter, NOT `importMs` — the grades retrofit path fires
// them for an already-bootstrapped scope in a cycle with no whole-layout import,
// which is the still-crawling population of #4719.
// `keepAwake` (issue #4310) is always present, `suspendedMs` on iOS only.
// `suspendedMs` covers this cycle only, like the phases, so `suspendedMs = 0`
// is the filter for clean-run phase numbers; see the store for how a gap is
// attributed to a board.
const reportScopeDownloadComplete: ScopeDownloadCompleteReporter = ({
  downloadContext,
  scopeKey,
  method,
  durationMs,
  bootstrapHealed,
  bytes,
  rowCount,
  downloadMs,
  importMs,
  phases,
  downloadRequest,
}) => {
  if (!isDownloadContextCurrent(downloadContext)) return;
  recordDownloadCompleted(scopeKey, downloadRequest);
  track(SHARED_EVENTS.OfflineBoardDownloadCompleted, {
    ...(downloadContext ? { requestId: downloadContext.requestId, attemptId: downloadContext.attemptId } : {}),
    ...downloadFunnelProperties(scopeKey, downloadRequest),
    scopeKey,
    method,
    durationMs,
    // Spread rather than set: the engine omits these when the completing delta
    // pull landed in a later cycle than the import, and an omitted prop is the
    // honest answer where a 0 would look like a real measurement.
    ...(bootstrapHealed === undefined ? {} : { bootstrapHealed }),
    ...(bytes === undefined ? {} : { bytes }),
    ...(rowCount === undefined ? {} : { rowCount }),
    ...(downloadMs === undefined ? {} : { downloadMs }),
    ...(importMs === undefined ? {} : { importMs }),
    manifestMs: phases.manifestMs,
    artifactReused: phases.artifactReused,
    climbsPullMs: phases.climbsPullMs,
    statsPullMs: phases.statsPullMs,
    gradesPullMs: phases.gradesPullMs,
    ...(phases.gradesRows === undefined ? {} : { gradesRows: phases.gradesRows }),
    ...(phases.gradesArtifactRows === undefined ? {} : { gradesArtifactRows: phases.gradesArtifactRows }),
    ...(phases.importVerifyMs === undefined ? {} : { importVerifyMs: phases.importVerifyMs }),
    ...(phases.importReconcileMs === undefined ? {} : { importReconcileMs: phases.importReconcileMs }),
    ...(phases.importRowsMs === undefined ? {} : { importRowsMs: phases.importRowsMs }),
    ...(phases.importLockMaxMs === undefined ? {} : { importLockMaxMs: phases.importLockMaxMs }),
    ...(phases.importLockWaitMs === undefined ? {} : { importLockWaitMs: phases.importLockWaitMs }),
    ...(phases.importBatches === undefined ? {} : { importBatches: phases.importBatches }),
    ...(phases.gradesDownloadMs === undefined ? {} : { gradesDownloadMs: phases.gradesDownloadMs }),
    ...(phases.gradesWaitMs === undefined ? {} : { gradesWaitMs: phases.gradesWaitMs }),
    ...(phases.gradesVerifyMs === undefined ? {} : { gradesVerifyMs: phases.gradesVerifyMs }),
    ...(phases.gradesLockMs === undefined ? {} : { gradesLockMs: phases.gradesLockMs }),
    ...downloadKeepAwakeProps(scopeKey),
    // Stamped so the funnel stays readable once #4312 bakes the flag on: the
    // engine gate, not the raw flag value.
    offlineEngineEnabled: isOfflineEngineEnabled(),
  });
};

// The funnel's missing anchor (issue #4316): without it, abandonment is
// structurally unmeasurable — a download that is never finished emits nothing at
// all. The engine guarantees this fires once ever per scope (durable
// `scope-started:` marker), matching Completed, so the ratio is real.
const reportScopeDownloadStart: ScopeDownloadStartReporter = ({
  scopeKey,
  pathIntent,
  artifactBytes,
  downloadContext,
  downloadRequest,
}) => {
  if (!isDownloadContextCurrent(downloadContext)) return;
  // Disable/re-enable does not purge the cached catalogue. An old queued pull
  // must not consume the replacement request's persisted attribution.
  if (downloadContext && getDownloadRequest(scopeKey)?.requestId !== downloadContext.requestId) return;
  recordDownloadStarted(scopeKey, downloadRequest);
  track(SHARED_EVENTS.OfflineBoardDownloadStarted, {
    ...(downloadContext ? { requestId: downloadContext.requestId, attemptId: downloadContext.attemptId } : {}),
    ...downloadFunnelProperties(scopeKey, downloadRequest),
    scopeKey,
    pathIntent,
    artifactBytes,
    // Consumed here, which both attributes the event and prunes the store. The
    // attribution is persisted rather than in-memory precisely because the
    // interesting case is a board enabled while offline whose download runs on a
    // later launch — an in-memory map loses exactly that one.
    trigger: takeDownloadTrigger(scopeKey),
    offlineEngineEnabled: isOfflineEngineEnabled(),
  });
};

/**
 * Query keys that answer "which board scopes are on this device". They are read
 * by My Boards, the boards picker, More (the Storage row) and every download
 * affordance, and until now only `remove-offline-board.ts` ever invalidated
 * them — so a screen the user never left kept claiming a board was not
 * downloaded long after it had finished (issue #4318).
 *
 * Invalidating from this callback rather than from a hook is deliberate:
 * `useSyncStatus()` publishes a fresh object on every progress frame, so a
 * subscribing hook would churn the hottest virtualised screens. This fires once
 * per COMPLETED scope, so the cost is one SQLite read per completion.
 */
const DOWNLOAD_STATE_QUERY_KEYS: readonly (readonly string[])[] = [['downloadedScopeKeys'], ['offlineStorage']];

function combinedScopeDownloadCompleteReporter(
  onScopeDownloadComplete: ScopeDownloadCompleteReporter | undefined,
  queryClient?: QueryClient,
): ScopeDownloadCompleteReporter {
  const generation = getDownloadActivityGeneration();
  return (info) => {
    if (generation !== getDownloadActivityGeneration()) return;
    reportScopeDownloadComplete(info);
    // After the event has read its telemetry: the download is done, so the
    // screen lock goes back and the store forgets the board.
    clearUserStartedDownload(info.scopeKey);
    if (queryClient) {
      for (const queryKey of DOWNLOAD_STATE_QUERY_KEYS) {
        void queryClient.invalidateQueries({ queryKey });
      }
    }
    onScopeDownloadComplete?.(info);
  };
}

// The deletions-coverage guard rebuilt this device's local user data because it
// had been away longer than the tombstone retention window (issue #3474).
// track(), not reportHandledError(): nothing failed — the guard did its job —
// and the only question anyone will ask is how often it fires. If this shows up
// far more than the "device away for 80+ days" model predicts, the threshold or
// the marker plumbing is wrong, not the user's phone.
const reportCoverageReset: CoverageResetReporter = ({ markerAgeDays, rowsCleared, pendingMutations }) => {
  track(SHARED_EVENTS.OfflineSyncCoverageResetForced, { markerAgeDays, rowsCleared, pendingMutations });
};

// The reset above only fires on the rare wipe. This one reports the verdict for
// every evaluation, including `unknown` — the devices that have never completed
// a deletions pull, which the reset event can never see (issue #4315).
//
// The dedupe lives HERE rather than in the engine on purpose: the engine seam
// fires on every pullSync so it stays deterministic and testable, but
// enforceDeletionsCoverage runs at the top of every cycle and the scheduler has
// no interval — it wakes on foreground and on reconnect. Un-deduped, a device
// stuck on `unknown` would emit indefinitely, and those are precisely the
// devices we care about. Keyed on the verdict so a fresh→stale transition still
// reports; once per launch otherwise.
const reportedCoverageVerdicts = new Set<string>();

const reportCoverageEvaluated: CoverageEvaluatedReporter = ({ verdict, markerAgeDays, outcome }) => {
  const dedupeKey = `${verdict}:${outcome}`;
  if (reportedCoverageVerdicts.has(dedupeKey)) return;
  reportedCoverageVerdicts.add(dedupeKey);
  track(SHARED_EVENTS.OfflineSyncCoverageEvaluated, { verdict, markerAgeDays, outcome });
};

export function __resetCoverageVerdictDedupeForTests(): void {
  reportedCoverageVerdicts.clear();
}

// The retry ladder scheduled another go at the fast download (issue #4313).
// track(), not reportHandledError(): the failure itself already went to Sentry
// via reportSnapshotBootstrapError at its own severity, and what nobody can
// answer today is how often boards give up entirely versus recover.
const reportBootstrapRetryScheduled: BootstrapRetryScheduledReporter = (info) => {
  track(SHARED_EVENTS.OfflineSnapshotRetryScheduled, { ...info });
};

// The other half of that measurement: a board that had failed the fast download
// is back on it, and what brought it back.
const reportBootstrapPathRecovered: BootstrapPathRecoveredReporter = (info) => {
  track(SHARED_EVENTS.OfflineSnapshotPathRecovered, { ...info });
};

// Last connectivity state NetInfo reported. `null` means it has not reported
// yet, which on a cold launch is a real window and not a formality: the
// scheduler's first cycle starts in the effect right after
// startBackgroundTracking's, and NetInfo's first emission is asynchronous.
// Updated by the listener there (one subscription for the app's lifetime) and
// seeded by the probe below.
let isConnectionMetered: boolean | null = null;

const readMetered = (state: NetInfoState): boolean =>
  state.type === 'cellular' || state.details?.isConnectionExpensive === true;

/**
 * Gates ONE decision in the engine: the automatic heal of a partly-crawled
 * scope, which is a ~100 MB download the climber did not ask for that day
 * (issue #4313). A fresh bootstrap — confirmed behind a size-disclosing dialog
 * moments earlier — and a user-requested retry both ignore it.
 *
 * Async on purpose. Before the listener has fired there is nothing to answer
 * from, and answering "unmetered" would hand the FIRST cycle of a cold cellular
 * launch precisely the heal this probe exists to defer — so that once, it asks
 * NetInfo directly and seeds the cache every later cycle reads.
 *
 * Unknown still reads as UNMETERED (a failed fetch, or a platform reporting
 * neither `cellular` nor `isConnectionExpensive`). Deferring forever is the
 * worse failure: the board stays on the 400+-round-trip crawl and nothing ever
 * says why.
 */
const isOnUnmeteredNetwork = async (): Promise<boolean> => {
  if (isConnectionMetered !== null) return !isConnectionMetered;
  try {
    isConnectionMetered = readMetered(await NetInfo.fetch());
  } catch {
    return true;
  }
  return !isConnectionMetered;
};

/**
 * The cached verdict WITHOUT the probe — `null` until NetInfo has reported.
 * Telemetry-only (issue #4394's `Offline Artifact Transfer`), which is why it
 * never falls back to "unmetered" the way the gate above does: an absent prop is
 * honest, a fabricated `false` is not.
 */
export function getLastKnownMetered(): boolean | null {
  return isConnectionMetered;
}

/** Cold-launch state is per-process; tests re-arm it between cases. */
export function __resetMeteredStateForTests(): void {
  isConnectionMetered = null;
}

/**
 * The bucket a failed cycle is grouped by. `server_unavailable` (#4862) is the
 * one that had no home before: a 502/503/504, or any failure while the
 * connectivity store has already CONFIRMED the backend is down, used to land in
 * `server` or `exception` next to real defects. Splitting it out is what makes
 * "the backend was out for nine minutes" legible as an outage rather than a
 * spike of sync bugs — and it wins over `network`, because an outage we have
 * confirmed is a better answer than a transport guess made from error prose.
 */
function classifyCycleErrorKind(error: unknown, expected: boolean, status: number | null): string {
  if (error instanceof Error && error.name === 'AbortError') return 'aborted';
  // `reason`, not `backend`: it is already gated on the kill switch, and it has
  // resolved a captive portal or a dead uplink to `device_offline` rather than
  // blaming our server for the phone's problem.
  if (isServerUnavailableError(error) || getConnectivitySnapshot().reason === 'backend_unreachable') {
    return 'server_unavailable';
  }
  if (expected) return 'network';
  if (status !== null) return 'server';
  return error instanceof Error ? 'exception' : 'non-error';
}

// A failed cycle is recoverable — the scheduler retries after 30 seconds — but
// it still needs an operational terminal event. Artifact events alone cannot
// reveal whether the later deletion/user-data/board-data handoff failed, which
// made the multi-board "Waiting to download" incident look like a CDN wedge.
const warnCycleError = (error: unknown) => {
  const syncStatus = getSyncStatusSnapshot();
  // A drain can throw before this cycle emits progress. Do not attribute that
  // error to the idle frame left by the previous completed cycle.
  const progress = syncStatus.isSyncing ? syncStatus.progress : null;
  const expected = isNetworkError(error);
  const status = getErrorStatus(error);
  const errorKind = classifyCycleErrorKind(error, expected, status);
  const phase = progress?.phase ?? null;
  const currentTable = progress?.currentTable ?? null;
  // Which sync write lost the SQLite lock, when that is what ended the
  // cycle (#5851). The stack stops at expo's CodedError, so without this the
  // statement that lost is a guess.
  const sqliteWriteSite = getSqliteWriteSite(error);
  const errorSignature = `${phase ?? 'unknown'}|${currentTable ?? 'none'}|${errorKind}|${status ?? 'none'}|${sqliteWriteSite ?? 'none'}`;
  const now = Date.now();
  const shouldReport =
    errorSignature !== lastCycleErrorSignature || now < lastCycleErrorAt || now - lastCycleErrorAt >= 300_000;
  if (shouldReport) {
    track(SHARED_EVENTS.OfflineSyncCycleFailed, {
      phase,
      currentTable,
      documentsProcessed: progress?.documentsProcessed ?? 0,
      expected,
      status,
      errorKind,
      offlineEngineEnabled: isOfflineEngineEnabled(),
      // Above zero, this runtime came from a reload; on Android a lock that never
      // frees after one is a transaction the old runtime left open (#6689).
      jsRestartCount: getJsRestartCount(),
      // Absent rather than null when no background write lost the lock, so every
      // older failure shape is unchanged.
      ...(sqliteWriteSite ? { sqliteWriteSite } : {}),
    });
    lastCycleErrorSignature = errorSignature;
    lastCycleErrorAt = now;
  }

  // Expected reachability failures remain out of Sentry: a phone moving between
  // networks is routine and PostHog now carries the retry/funnel signal. A
  // non-transport throw means the engine/database itself failed and deserves a
  // searchable handled exception as well.
  if (!expected && shouldReport) {
    reportHandledError(error, {
      tags: {
        source: 'offline-sync',
        kind: 'cycle',
        phase: progress?.phase ?? 'unknown',
        ...(sqliteWriteSite ? { sqliteWriteSite } : {}),
      },
      extra: {
        currentTable: progress?.currentTable ?? null,
        documentsProcessed: progress?.documentsProcessed ?? 0,
      },
    });
  }

  if (__DEV__) {
    console.warn('[Sync] Sync cycle failed:', error instanceof Error ? error.message : 'unknown');
  }
};

let lastCycleErrorSignature: string | null = null;
let lastCycleErrorAt = 0;

/** Test-only reset for the cycle-error telemetry throttle. */
export function __resetCycleErrorDedupeForTests(): void {
  lastCycleErrorSignature = null;
  lastCycleErrorAt = 0;
}

/**
 * One sync-engine SQLite write lost the lock on its first attempt (#5851). Only
 * contended writes reach here, so the event's count is the contention rate and
 * `elapsedMs` is how long the holder really kept the lock. Never throws: the
 * engine also guards the call, and a broken report must not fail a write.
 */
function reportSyncWriteRetried(report: PullWriteSettledReport): void {
  try {
    track(SHARED_EVENTS.OfflineSyncWriteRetried, {
      site: report.site,
      sizing: report.sizing,
      attempts: report.attempts,
      outcome: report.outcome,
      elapsedMs: report.elapsedMs,
      jsRestartCount: getJsRestartCount(),
    });
  } catch (reportError) {
    if (__DEV__) console.warn('[Sync] sync write report failed:', reportError);
  }
}

// Feeds setBackgrounded() (Sentry BOARDSESH-AN), the metered-link flag above and
// the sync-write telemetry sink; call once for the app's lifetime — see
// OfflineSyncBridge.
export function startBackgroundTracking(): () => void {
  const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
    if (nextState === 'background') setBackgrounded(true);
    if (nextState === 'active') setBackgrounded(false);
  });
  const unsubscribeNetInfo = NetInfo.addEventListener((state) => {
    isConnectionMetered = readMetered(state);
  });
  const unregisterWriteTelemetry = setPullWriteSettledReporter(reportSyncWriteRetried);
  return () => {
    subscription.remove();
    unsubscribeNetInfo();
    unregisterWriteTelemetry();
  };
}

const schedulerTriggers: SchedulerTriggers = {
  subscribeForeground(callback) {
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active') callback();
    });
    return () => subscription.remove();
  },
  subscribeConnectivity(callback) {
    // Reachability, not just "a network is attached". `isConnected` is TRUE for
    // the whole of a captive portal or gym wifi with a dead upstream — the exact
    // connection `armBoardsOffline` exists for — so forwarding it alone gives
    // the scheduler no offline→online edge when that link starts working again:
    // an armed scope would sit pending until the user changed networks or
    // backgrounded and reopened the app. Since #4862 the store folds a confirmed
    // BACKEND outage into the same signal, so a scope armed during a server
    // outage gets its kick when the server returns, not just when the wifi does.
    let lastUsable = isUsableConnection();

    // Emit SYNCHRONOUSLY on subscribe, before returning. `startSyncScheduler`
    // seeds `wasConnected = true` and only runs a cycle on a false→true edge
    // (sync-scheduler.ts), so a scheduler started DURING an outage would never
    // see the recovery: from a seeded-true baseline, `usable` going true is not
    // an edge. Handing it the real current value at subscribe time is what makes
    // the recovery an edge again.
    callback(lastUsable);

    return subscribeConnectivityStore(() => {
      const usable = isUsableConnection();
      if (usable === lastUsable) return;
      lastUsable = usable;
      callback(usable);
    });
  },
};

// A drain that declined because the database still belongs to another account.
// Reported once per credential generation (#6824): after the first, every tick
// save in that session would repeat it, but the next sign-in is a new account
// and gets its own report. The generation moves only on sign-in and sign-out
// (storeTokens / clearTokens), never on a token refresh, so this is at most one
// event per sign-in. No ids ride along, only the reason.
let reportedOtherAccountOutboxGeneration: number | null = null;

function reportOutboxOwnerRefused(reason: OutboxOwnerRefusal): void {
  // The moment between sign-in and the stamp is ordinary; leave a trail only.
  addErrorBreadcrumb({ category: 'offline-sync.outbox-owner', message: `Drain declined: ${reason}`, level: 'info' });
  if (reason !== 'other-account') return;
  const generation = captureAuthCredentialGeneration();
  if (reportedOtherAccountOutboxGeneration === generation) return;
  reportedOtherAccountOutboxGeneration = generation;
  reportHandledError(new Error('Offline outbox held: the local database belongs to another account'), {
    level: 'warning',
    tags: { source: 'offline-sync', kind: 'outbox-owner-hold', reason },
  });
}

export function __resetOutboxOwnerReportForTests(): void {
  reportedOtherAccountOutboxGeneration = null;
}

export function drainMutationQueue(
  db: OfflineDatabase,
  queryClient: QueryClient,
  graphqlFetch: GraphQLFetch,
  // The owner check is not a caller's choice: every mobile drain sends with the
  // token in SecureStore, so every one compares the stamp against that token.
  options?: Partial<Omit<DrainOptions, 'getSignedInUserId'>>,
): Promise<void> {
  const sourceGeneration = captureAuthCredentialGeneration();
  return runDiagnosticOperation('data', 'sync.outbox', async () =>
    drainMutationQueueCore(db, queryClient, graphqlFetch, {
      ...options,
      beforeMutationAcknowledged: async (mutation, fetch) => {
        await acknowledgeClimbWrite(db, mutation, fetch);
        await options?.beforeMutationAcknowledged?.(mutation, fetch);
      },
      isOnline: options?.isOnline ?? isOnline,
      // Whose account the server will file these sends under (#6824). The token
      // the HTTP client attaches, read the same way, so the check and the send
      // cannot disagree about who is signed in.
      getSignedInUserId: readSignedInUserId,
      onOutboxOwnerRefused: (reason) => {
        try {
          options?.onOutboxOwnerRefused?.(reason);
        } finally {
          reportOutboxOwnerRefused(reason);
        }
      },
      // A 5xx is not a reason to burn a queued write's retry budget (#4862): the
      // request was fine, the server was not. The store answers from its backoff
      // ladder when an outage is already known, so this costs a probe only when
      // the failure is the first news of one.
      confirmServerAvailability: options?.confirmServerAvailability ?? confirmBackendAvailability,
      // A probe that throws is "server down" for the drain's purposes, but never
      // silently: a probe broken on every call would end every 5xx cycle with no
      // strike and no operator signal. Warning level — it is handled — tagged so
      // it can be split from real network noise.
      onServerAvailabilityProbeError:
        options?.onServerAvailabilityProbeError ??
        ((error) =>
          reportHandledError(error, {
            level: 'warning',
            tags: { source: 'offline-sync', kind: 'availability-probe' },
          })),
      onMutationStatusError: options?.onMutationStatusError ?? reportMutationStatusListenerFailure,
      onMutationStatus: (event) => {
        if (!isAuthCredentialGenerationCurrent(sourceGeneration)) return;
        try {
          options?.onMutationStatus?.(event);
        } finally {
          if (isAuthCredentialGenerationCurrent(sourceGeneration)) publishMutationDelivery(event);
        }
      },
      // Composed, not defaulted (unlike the reporters above): telemetry for a
      // permanently lost write must not be something a call site can opt out of
      // by passing its own handler.
      onMutationDeadLettered: (info) => {
        try {
          options?.onMutationDeadLettered?.(info);
        } finally {
          reportMutationDeadLettered(info);
        }
      },
    }),
  );
}

/**
 * A user-started download whose board is already complete on disk has nothing
 * left to hold the screen on for. `Offline Board Download Completed` clears the
 * usual case; this catches the ones that event never fires for: a board turned
 * off and on again with its rows kept, and an entry left behind by a crash
 * between the completion marker and the event. Run at the end of each cycle,
 * one primary-key read per pending download, which is almost always none.
 */
async function forgetCompletedUserStartedDownloads(db: OfflineDatabase): Promise<void> {
  const generation = getDownloadActivityGeneration();
  try {
    for (const scopeKey of getPendingUserStartedDownloads()) {
      const completed = await isScopeDownloadComplete(db, scopeKey);
      if (generation !== getDownloadActivityGeneration()) return;
      if (completed) clearUserStartedDownload(scopeKey);
    }
  } catch {
    // A database that cannot answer now is asked again at the end of the next cycle.
  }
}

/**
 * The scheduler's progress sink, with the keep-awake store listening in.
 *
 * The store's half is fenced off: the engine calls this from inside a running
 * cycle, where a throw would read as a failed pull, and holding the screen on
 * is never worth failing a sync over.
 */
function downloadTrackingProgressSink(db: OfflineDatabase, onProgress: SyncProgressSink | undefined): SyncProgressSink {
  const generation = getDownloadActivityGeneration();
  return (progress) => {
    if (generation !== getDownloadActivityGeneration()) return;
    try {
      if (noteDownloadProgress(progress) === 'idle') void forgetCompletedUserStartedDownloads(db);
    } catch (error) {
      if (__DEV__) console.warn('[Sync] download keep-awake tracking failed:', error);
    }
    onProgress?.(progress);
  };
}

// A named bag rather than trailing positionals so callers (and their tests)
// never depend on argument order for the optional seams.
export type SyncRunOptions = {
  onProgress?: SyncProgressSink;
  /** UI invalidation after each bootstrap scope's metadata settles. */
  onBootstrapMetadataChanged?: BootstrapMetadataChangedReporter;
  /** UI invalidation after each scope completes, composed with telemetry. */
  onScopeDownloadComplete?: ScopeDownloadCompleteReporter;
  // Injected whenever the mobile build has a snapshot base URL (see
  // useSnapshotSource). Undefined retains the safe paged fallback for builds
  // without that URL.
  snapshotSource?: SnapshotSource;
};

export type SignedInAccount =
  | { status: 'signed-in'; userId: string }
  /** A token is stored but names no user: nothing can ever be matched against it. */
  | { status: 'no-user-id' }
  /** No token yet, or credentials changed during the read. Ask again later. */
  | { status: 'unsettled' };

/**
 * The signed-in account, from the token in SecureStore: the same token
 * `authenticatedFetch` attaches to every request the drain and the pull make.
 * Unsettled when credentials changed while it was read, so a sign-in landing
 * mid-read is never mistaken for the account that started it.
 *
 * Deliberately not `useStoredUserId`'s cached answer (#6824). That query never
 * goes stale, so an observer mounted on the login screen keeps whatever it read
 * there: nothing on a fresh install, or the previous account's id from an
 * expired token the light signed-out launch left in place. The owner claim in
 * `OfflineSyncBridge`, the drainer and every pull ask this instead.
 */
export async function readSignedInAccount(): Promise<SignedInAccount> {
  const generation = captureAuthCredentialGeneration();
  const token = await getAuthToken();
  if (!token || !isAuthCredentialGenerationCurrent(generation)) return { status: 'unsettled' };
  const userId = userIdFromJwt(token);
  return userId ? { status: 'signed-in', userId } : { status: 'no-user-id' };
}

/**
 * The signed-in account's id, or null while there is none, it is not settled,
 * or the token cannot be read. Never rejects. For callers that must pin a write
 * to one account (the workout write, #6903).
 */
export async function readSignedInUserIdOrNull(): Promise<string | null> {
  try {
    const account = await readSignedInAccount();
    return account.status === 'signed-in' ? account.userId : null;
  } catch {
    return null;
  }
}

async function readSignedInUserId(): Promise<string | undefined> {
  const account = await readSignedInAccount();
  return account.status === 'signed-in' ? account.userId : undefined;
}

export function startSyncScheduler(
  db: OfflineDatabase,
  queryClient: QueryClient,
  graphqlFetch: GraphQLFetch,
  getEnabledBoards: () => string[],
  drainQueue: DrainQueue,
  options?: SyncRunOptions,
): () => void {
  const diagnostics = createSyncDiagnostics('sync.cycle');
  const stop = startSyncSchedulerCore(
    db,
    queryClient,
    graphqlFetch,
    getEnabledBoards,
    () => {
      diagnostics.begin();
      return drainQueue();
    },
    schedulerTriggers,
    {
      prepareScopeDownloadContexts: () => reconcileDownloadRequests(db, getEnabledBoards),
      ...downloadLifecycleOptions(),
      getViewerUserId: readSignedInUserId,
      getSprayWallUuid: resolveSprayWallCapability,
      requireOwnedDatabase: true,
      getPriorityBoards: getPendingUserStartedDownloads,
      getDownloadRequestContext,
      onScopeDownloadObserved: observeDownloadScope,
      isOnline,
      onProgress: downloadTrackingProgressSink(db, (progress) => {
        diagnostics.progress(progress);
        options?.onProgress?.(progress);
      }),
      onCycleError: (error) => {
        diagnostics.error(error);
        warnCycleError(error);
      },
      onSchemaDrift: reportSchemaDrift,
      snapshotSource: options?.snapshotSource,
      onSnapshotBootstrapError: reportSnapshotBootstrapError,
      onBootstrapMetadataChanged: options?.onBootstrapMetadataChanged,
      onScopeDownloadComplete: combinedScopeDownloadCompleteReporter(options?.onScopeDownloadComplete, queryClient),
      onScopeDownloadStart: reportScopeDownloadStart,
      onCoverageReset: reportCoverageReset,
      onCoverageEvaluated: reportCoverageEvaluated,
      onBootstrapRetryScheduled: reportBootstrapRetryScheduled,
      onBootstrapPathRecovered: reportBootstrapPathRecovered,
      // The wall photo is the one asset a row cannot carry; see spray-photo-sink.ts.
      onDocumentsPulled: sprayWallPhotoSink,
      onRowsDeleted: createSprayWallDeletedSink(queryClient),
      isOnUnmeteredNetwork,
      // The device-derived holds index (similar climbs + hold heatmap on device),
      // built at the end of each cycle; see hold-index-parser.ts.
      holdIndex: holdIndexSyncOptions,
    },
  );
  return () => {
    diagnostics.dispose();
    stop();
  };
}

export function triggerSync(
  db: OfflineDatabase,
  queryClient: QueryClient,
  graphqlFetch: GraphQLFetch,
  getEnabledBoards: () => string[],
  drainQueue: DrainQueue,
  options?: SyncRunOptions,
): void {
  const diagnostics = createSyncDiagnostics('sync.manual');
  triggerSyncCore(
    db,
    queryClient,
    graphqlFetch,
    getEnabledBoards,
    () => {
      diagnostics.begin();
      return drainQueue();
    },
    {
      prepareScopeDownloadContexts: () => reconcileDownloadRequests(db, getEnabledBoards),
      ...downloadLifecycleOptions(),
      getViewerUserId: readSignedInUserId,
      getSprayWallUuid: resolveSprayWallCapability,
      requireOwnedDatabase: true,
      getPriorityBoards: getPendingUserStartedDownloads,
      getDownloadRequestContext,
      onScopeDownloadObserved: observeDownloadScope,
      isOnline,
      onProgress: downloadTrackingProgressSink(db, (progress) => {
        diagnostics.progress(progress);
        options?.onProgress?.(progress);
      }),
      onCycleError: (error) => {
        diagnostics.error(error);
        warnCycleError(error);
      },
      onSchemaDrift: reportSchemaDrift,
      snapshotSource: options?.snapshotSource,
      onSnapshotBootstrapError: reportSnapshotBootstrapError,
      onBootstrapMetadataChanged: options?.onBootstrapMetadataChanged,
      onScopeDownloadComplete: combinedScopeDownloadCompleteReporter(options?.onScopeDownloadComplete, queryClient),
      onScopeDownloadStart: reportScopeDownloadStart,
      onCoverageReset: reportCoverageReset,
      onCoverageEvaluated: reportCoverageEvaluated,
      onBootstrapRetryScheduled: reportBootstrapRetryScheduled,
      onBootstrapPathRecovered: reportBootstrapPathRecovered,
      // The wall photo is the one asset a row cannot carry; see spray-photo-sink.ts.
      onDocumentsPulled: sprayWallPhotoSink,
      onRowsDeleted: createSprayWallDeletedSink(queryClient),
      isOnUnmeteredNetwork,
      // The device-derived holds index (similar climbs + hold heatmap on device),
      // built at the end of each cycle; see hold-index-parser.ts.
      holdIndex: holdIndexSyncOptions,
    },
  );
}

// Not wrapped in downloadTrackingProgressSink on purpose. The one caller
// (refresh-published-spray-climbs.ts) refreshes a wall after a publish; a board
// download someone tapped starts through triggerSync or the scheduler, and both
// feed the screen hold.
export async function pullSync(
  db: OfflineDatabase,
  queryClient: QueryClient,
  graphqlFetch: GraphQLFetch,
  options?: SyncOptions,
): Promise<void> {
  const diagnostics = createSyncDiagnostics('sync.pull');
  diagnostics.begin('pull');
  return pullSyncCore(db, queryClient, graphqlFetch, {
    ...downloadLifecycleOptions(),
    ...options,
    getSprayWallUuid: options?.getSprayWallUuid ?? resolveSprayWallCapability,
    viewerUserId: options?.viewerUserId ?? (await readSignedInUserId()),
    requireOwnedDatabase: true,
    onProgress: (progress) => {
      diagnostics.progress(progress);
      options?.onProgress?.(progress);
    },
    isOnline: options?.isOnline ?? isOnline,
    onSchemaDrift: options?.onSchemaDrift ?? reportSchemaDrift,
    onSnapshotBootstrapError: options?.onSnapshotBootstrapError ?? reportSnapshotBootstrapError,
    onScopeDownloadComplete: combinedScopeDownloadCompleteReporter(options?.onScopeDownloadComplete, queryClient),
    onScopeDownloadStart: options?.onScopeDownloadStart ?? reportScopeDownloadStart,
    getDownloadRequestContext: options?.getDownloadRequestContext ?? getDownloadRequestContext,
    onScopeDownloadObserved: options?.onScopeDownloadObserved ?? observeDownloadScope,
    onCoverageReset: options?.onCoverageReset ?? reportCoverageReset,
    onCoverageEvaluated: options?.onCoverageEvaluated ?? reportCoverageEvaluated,
    onBootstrapRetryScheduled: options?.onBootstrapRetryScheduled ?? reportBootstrapRetryScheduled,
    onBootstrapPathRecovered: options?.onBootstrapPathRecovered ?? reportBootstrapPathRecovered,
    isOnUnmeteredNetwork: options?.isOnUnmeteredNetwork ?? isOnUnmeteredNetwork,
    onDocumentsPulled: options?.onDocumentsPulled ?? sprayWallPhotoSink,
    onRowsDeleted: options?.onRowsDeleted ?? createSprayWallDeletedSink(queryClient),
    holdIndex: options?.holdIndex ?? holdIndexSyncOptions,
    // Caller-provided error/drift/coverage reporters keep their existing
    // override semantics; scope completion is the one callback deliberately
    // composed because both telemetry and per-scope UI invalidation are required.
  }).then(
    () => {
      diagnostics.complete();
    },
    (error: unknown) => {
      diagnostics.error(error);
      throw error;
    },
  );
}
