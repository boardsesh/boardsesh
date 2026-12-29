import type { OfflineDatabase } from '../database';
import { hasPurgeLanded, isSigningOut, type PurgeToken } from '../mutation-queue/drainer';
import { parseOfflineBoardKey, purgeNamespaceKey, type OfflineBoardScope } from '../offline-board-key';
import { hasUserRequestedBootstrapRetry } from './bootstrap-retry';
import { isScopeDownloadComplete } from './checkpoints';
import type { createScopeDownloadLifecycle } from './download-lifecycle';
import type { SyncOptions } from './pull-client';
import { isBootstrapDone } from './snapshot-bootstrap';

/** A per-board download target: the parsed scope plus its encoded key. */
export type BoardScope = OfflineBoardScope & { scopeKey: string; sprayWallUuid?: string };

/** One admission decision covers both snapshot and paged paths. A deferred
 * board remains enabled, without holding up another board or the user's data. */
export async function prepareBoardDownloads(
  db: OfflineDatabase,
  purgeToken: PurgeToken,
  options?: SyncOptions,
  lifecycle?: ReturnType<typeof createScopeDownloadLifecycle>,
) {
  const boardScopes: BoardScope[] = [];
  const pendingDownloads = new Set<string>();
  const snapshotDownloads = new Set<string>();
  const deferred = new Set<string>();
  const confirmed = new Set<string>();

  // A handoff can land during a previous board or the manifest request. Once
  // deferred, resume in a fresh cycle, never halfway through the current one.
  function deferIfMetered(scopeKey: string): boolean {
    if (deferred.has(scopeKey)) {
      return true;
    }
    if (!pendingDownloads.has(scopeKey) || confirmed.has(scopeKey) || !options?.shouldDeferDownload?.(scopeKey)) {
      return false;
    }
    deferred.add(scopeKey);
    pendingDownloads.delete(scopeKey);
    lifecycle?.defer(scopeKey, 'metered', 'preparation');
    return true;
  }

  for (const scopeKey of options?.enabledBoards ?? []) {
    const scope = parseOfflineBoardKey(scopeKey);
    if (!scope) {
      continue;
    }
    const complete = await isScopeDownloadComplete(db, scopeKey);
    if (complete) {
      if (!isSigningOut() && !hasPurgeLanded(purgeToken, purgeNamespaceKey(scope))) {
        options?.onScopeDownloadObserved?.({ scopeKey, complete });
      }
      lifecycle?.complete(scopeKey, 'cached');
    } else {
      pendingDownloads.add(scopeKey);
      // A confirmed fast retry has its own durable, single-use consent. The
      // bootstrap phase still owns spending that token.
      if (options?.shouldDeferDownload && (await hasUserRequestedBootstrapRetry(db, scopeKey))) {
        confirmed.add(scopeKey);
      }
      if (deferIfMetered(scopeKey)) {
        continue;
      }
      if (await isBootstrapDone(db, scopeKey)) {
        snapshotDownloads.add(scopeKey);
      }
    }
    const sprayWallUuid = scope.boardType === 'spray' ? await options?.getSprayWallUuid?.(scope) : undefined;
    boardScopes.push({ ...scope, scopeKey, ...(sprayWallUuid ? { sprayWallUuid } : {}) });
  }
  return { boardScopes, pendingDownloads, snapshotDownloads, deferIfMetered };
}
