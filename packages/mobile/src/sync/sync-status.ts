// Module-level sync-status store. The pull client reports progress through a
// plain `onProgress(SyncProgress)` callback (pull-client.ts) with no React
// dependency; this is the small bridge that lets the Settings screen render that
// progress live without threading a callback down through providers.
//
// OfflineSyncBridge feeds `setSyncProgress` into the scheduler's pullSync call;
// the Settings status row reads `useSyncStatus()`. Kept React-free except for the
// one hook, so non-React callers (the bridge) can publish without a render.

import { useSyncExternalStore } from 'react';
import { completeDownloadActivity, noteDownloadActivity, resetDownloadActivity } from './download-activity-store';
import type { BootstrapMetadataChangedInfo, ScopeDownloadCompleteInfo, SyncProgress } from '@boardsesh/offline-sync';

export type SyncStatus = {
  /** Latest progress frame, or null before the first sync of this session. */
  progress: SyncProgress | null;
  /** Whether a sync cycle is mid-flight (progress emitted, not yet idle). */
  isSyncing: boolean;
  /** Epoch ms of the last cycle that reached a successful idle phase, or null. */
  lastSyncedAt: number | null;
  /**
   * Advances after each bootstrap scope settles. Consumers that read bootstrap
   * markers from SQLite can refresh scope A while scope B is still downloading,
   * without re-querying on every progress frame.
   */
  bootstrapMetadataRevision: number;
  /** Advances immediately after one scope reaches its board-data tail. */
  scopeCompletionRevision: number;
};

const IDLE_STATUS: SyncStatus = {
  progress: null,
  isSyncing: false,
  lastSyncedAt: null,
  bootstrapMetadataRevision: 0,
  scopeCompletionRevision: 0,
};

let currentStatus: SyncStatus = IDLE_STATUS;
/** Not in the status: nothing on screen follows it, and it changes once. */
let isUserDataPulled = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Current sync status without subscribing. Useful for one-shot reads (tests,
 * imperative callers); React components should use `useSyncStatus` instead.
 */
export function getSyncStatusSnapshot(): SyncStatus {
  return currentStatus;
}

/**
 * Publish a progress frame from a running pull. Wire this as pullSync's
 * `onProgress`. The terminal `phase: 'idle'` frame flips `isSyncing` off and —
 * unless it is a failed or lifecycle-interrupted cycle — stamps `lastSyncedAt`;
 * every other frame keeps `isSyncing` true.
 */
export function setSyncProgress(progress: SyncProgress): void {
  noteDownloadActivity(progress);
  const reachedIdle = progress.phase === 'idle';
  const completed = reachedIdle && !progress.failed && !progress.interrupted;
  // Board data starts, or the cycle ends well, only once every user table is in.
  if (currentStatus.progress?.phase === 'user_data' && (progress.phase === 'board_data' || completed)) {
    isUserDataPulled = true;
  }
  currentStatus = {
    progress,
    isSyncing: !reachedIdle,
    lastSyncedAt: completed ? Date.now() : currentStatus.lastSyncedAt,
    bootstrapMetadataRevision: currentStatus.bootstrapMetadataRevision,
    scopeCompletionRevision: currentStatus.scopeCompletionRevision,
  };
  emit();
}

/**
 * Whether this app run has pulled the climber's own tables (logbook, favorites,
 * playlists) to the end. True before the boards that come after them are done.
 */
export function wasUserDataPulled(): boolean {
  return isUserDataPulled;
}

/** Refresh persisted bootstrap facts after one scope reaches a coherent outcome. */
export function notifyBootstrapMetadataChanged(_info: BootstrapMetadataChangedInfo): void {
  currentStatus = {
    ...currentStatus,
    bootstrapMetadataRevision: currentStatus.bootstrapMetadataRevision + 1,
  };
  emit();
}

/**
 * Publish the engine's per-scope completion callback without disturbing live
 * progress for later scopes in the same cycle. SQLite markers are committed
 * before this fires, so revision-keyed queries can read the completed state now.
 */
export function notifyScopeDownloadComplete(info: ScopeDownloadCompleteInfo): void {
  completeDownloadActivity(info.scopeKey);
  currentStatus = {
    ...currentStatus,
    scopeCompletionRevision: currentStatus.scopeCompletionRevision + 1,
  };
  emit();
}

/**
 * Drop back to the never-synced state. Sign-out calls this so the next account on
 * the device doesn't open Settings to "last synced 5 minutes ago" — a timestamp
 * describing somebody else's sync, over data that is gone.
 */
export function resetSyncStatus(): void {
  resetDownloadActivity();
  isUserDataPulled = false;
  currentStatus = IDLE_STATUS;
  emit();
}

/** Test-only: drop back to the never-synced state between cases. */
export function __resetSyncStatusForTests(): void {
  resetSyncStatus();
}

/** Subscribe a React component to the live sync status. */
export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribe, getSyncStatusSnapshot, () => IDLE_STATUS);
}

// Management lists observe lifecycle facts, rather than every incoming byte.
type SyncStatusMetadata = Omit<SyncStatus, 'progress'> & { phase: SyncProgress['phase'] | null };
const IDLE_METADATA: SyncStatusMetadata = {
  isSyncing: false,
  lastSyncedAt: null,
  bootstrapMetadataRevision: 0,
  scopeCompletionRevision: 0,
  phase: null,
};
let metadataSnapshot: SyncStatusMetadata = IDLE_METADATA;
function getMetadataSnapshot(): SyncStatusMetadata {
  if (
    metadataSnapshot.phase !== (currentStatus.progress?.phase ?? null) ||
    metadataSnapshot.isSyncing !== currentStatus.isSyncing ||
    metadataSnapshot.lastSyncedAt !== currentStatus.lastSyncedAt ||
    metadataSnapshot.bootstrapMetadataRevision !== currentStatus.bootstrapMetadataRevision ||
    metadataSnapshot.scopeCompletionRevision !== currentStatus.scopeCompletionRevision
  ) {
    const { progress: _progress, ...metadata } = currentStatus;
    metadataSnapshot = { ...metadata, phase: currentStatus.progress?.phase ?? null };
  }
  return metadataSnapshot;
}
export function useSyncStatusMetadata(): SyncStatusMetadata {
  return useSyncExternalStore(subscribe, getMetadataSnapshot, () => IDLE_METADATA);
}
