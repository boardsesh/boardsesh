import { isOfflineDownloadsEnabled } from './offline-downloads-enabled';

// The offline download path's former rollout flags, now permanent; kept as hooks while call sites migrate.

/**
 * Mobile offline mode is a shipped capability, not a remotely gated rollout.
 * The platform split remains in `isOfflineDownloadsEnabled`: native is always
 * on, while the Expo web fork stays off because it lacks the native SQLite and
 * filesystem stack.
 */
export function useOfflineDownloadsEnabled(): boolean {
  return isOfflineDownloadsEnabled(undefined);
}

/** Snapshot bootstrap is the permanent native download path; kept while call sites migrate. */
export function useSnapshotBootstrapEnabled(): boolean {
  return true;
}

/** Real byte/percent progress is part of the permanent snapshot path; a compatibility seam. */
export function useOfflineDownloadProgressEnabled(): boolean {
  return true;
}
