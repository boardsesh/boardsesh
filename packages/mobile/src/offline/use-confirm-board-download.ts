// The two ways a board becomes available offline, shared by every surface that
// offers it (the My Boards toggle and the discovery nudges of issue #4318).
//
// Splitting them is the point. A download and an arm are different promises:
//
//   confirmAndDownload — the device is online. Quote the size, ask, then enable
//     and kick a cycle. Byte-identical to what My Boards has always done, so a
//     nudge-triggered download is the same download.
//
//   armWithoutConfirm — the device has no usable connection. Enable only, no
//     cycle, no size dialog (no honest number exists before the manifest is
//     reachable, and there is nothing to consent to yet — nothing downloads).
//     See armBoardsOffline for why kicking a cycle here is actively harmful.

import { useCallback, useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useOfflineDatabase } from '../db/use-offline-database';
import { getSchemaDowngrade } from '../db/schema-downgrade';
import type { UserBoard } from '@boardsesh/shared-schema';
import {
  estimateScopeDownload,
  getCheckpoint,
  getCheckpointKey,
  isBootstrapDone,
  isScopeDownloadComplete,
  readBootstrapRetryState,
  restoreBootstrapRetryBudget,
} from '@boardsesh/offline-sync';
import { offlineBoardKeyForBoard, offlineBoardScopeForBoard } from '../settings';
import {
  captureAuthCredentialGeneration,
  isAuthCredentialGenerationCurrent,
  subscribeAuthCredentialGenerationChanges,
} from '../lib/auth-store';
import { useConfirm } from '../providers/dialog-provider';
import { formatBytes } from '../lib/format-bytes';
import { useBoardDownloads, type BoardDownloadOptions } from './use-board-downloads';
import { useSnapshotManifest } from './use-snapshot-manifest';
import { notifyBootstrapMetadataChanged } from '../sync';

/**
 * Bytes the device-derived holds index adds per downloaded climb (similar
 * climbs and the heatmap read it). Measured: ~67 MB of index for the 295k
 * climbs of one Kilter size scope.
 */
export const HOLD_INDEX_BYTES_PER_CLIMB = 230;

/**
 * The download quote plus a second line for the space the holds index will
 * take on the phone. Only with a row count to multiply: no count, no guess.
 */
export function withHoldIndexLine(
  message: string,
  climbCount: number | null | undefined,
  indexLine: (bytes: number) => string,
): string {
  if (!climbCount || climbCount <= 0) {
    return message;
  }
  return `${message}\n\n${indexLine(climbCount * HOLD_INDEX_BYTES_PER_CLIMB)}`;
}

export function useConfirmBoardDownload() {
  const { t, i18n } = useTranslation('boards');
  // Not `useSQLiteContext()` directly: a dead-handle recovery opens a REPLACEMENT
  // connection without the provider ever re-rendering, so the context value would
  // still be the wrapper around the dead native instance (#5410).
  const db = useOfflineDatabase();
  // A saved menu callback or an onboarding continuation can outlive its owner.
  const generation = useSyncExternalStore(subscribeAuthCredentialGenerationChanges, captureAuthCredentialGeneration);
  const confirm = useConfirm();
  const { enableBoardsOffline, armBoardsOffline } = useBoardDownloads();
  // A ref, not a dep: the manifest arrives asynchronously and must not rebuild
  // the callback (My Boards passes it to every virtualised row).
  const snapshotManifest = useSnapshotManifest();
  const snapshotManifestRef = useRef(snapshotManifest);
  snapshotManifestRef.current = snapshotManifest;

  /**
   * Quote the download size, ask, and start it. Resolves to whether the user
   * confirmed.
   *
   * `options` is the funnel attribution (issue #4316) — which surface asked and
   * what triggered it — forwarded to the enable so the eventual Started event
   * says where the download came from. Every nudge surface passes its own.
   */
  const confirmAndDownload = useCallback(
    async (board: UserBoard, options?: BoardDownloadOptions & { onDialog?: () => void }): Promise<boolean> => {
      // The file belongs to a newer bundle and `db` refuses every call: nothing
      // can be downloaded into it until the app updates (db/schema-downgrade).
      if (!isAuthCredentialGenerationCurrent(generation) || getSchemaDowngrade() !== null) {
        return false;
      }
      const scope = offlineBoardScopeForBoard(board);
      const key = offlineBoardKeyForBoard(board);
      // How big is this download? Only the snapshot path can answer honestly, and
      // only for a scope that would actually bootstrap. An incomplete board
      // toggled off and back on can now heal from the artifact; if that size is
      // quoted and accepted below, the one-shot user-request marker makes the
      // engine honor the consent even on a metered link. Anything the estimator
      // cannot vouch for falls back to the sizeless copy.
      //
      // Concurrent, not sequential: these are four independent reads and the
      // dialog opens behind them, so serialising them would show up as a stall on
      // slow storage. The retry state is read after them because it needs to know
      // whether a board checkpoint exists (a snapshot failure over a partial crawl
      // is budgeted differently from one over an empty scope).
      const now = Date.now();
      const [climbsCheckpoint, statsCheckpoint, scopeComplete, bootstrapAlreadyDone] = await Promise.all([
        getCheckpoint(db, getCheckpointKey('board_climbs', key)),
        getCheckpoint(db, getCheckpointKey('board_climb_stats', key)),
        isScopeDownloadComplete(db, key),
        isBootstrapDone(db, key),
      ]);
      const hasBoardCheckpoint = !!climbsCheckpoint || !!statsCheckpoint;
      const { state: retryState } = await readBootstrapRetryState(
        db,
        key,
        { now, random: Math.random },
        hasBoardCheckpoint,
      );
      const estimate = estimateScopeDownload({
        manifest: snapshotManifestRef.current,
        boardType: scope.boardType,
        layoutId: scope.layoutId,
        retryState,
        hasBoardCheckpoint,
        isScopeComplete: scopeComplete,
        isBootstrapDone: bootstrapAlreadyDone,
        now,
      });
      if (!isAuthCredentialGenerationCurrent(generation)) {
        return false;
      }
      const confirmed = await confirm({
        title: t('mobile.offline.enableTitle', { name: board.name }),
        message:
          estimate.kind === 'snapshot'
            ? withHoldIndexLine(
                t('mobile.offline.enableMessageWithSize', { size: formatBytes(estimate.bytes, i18n.language) }),
                estimate.climbCount,
                (bytes) => t('mobile.offline.enableIndexLine', { index: formatBytes(bytes, i18n.language) }),
              )
            : t('mobile.offline.enableMessage'),
        confirmLabel: t('mobile.offline.enableConfirm'),
        cancelLabel: t('mobile.manage.cancel'),
      });
      if (!isAuthCredentialGenerationCurrent(generation)) {
        return false;
      }
      // A queued Android dialog can sit behind another one indefinitely.
      // Only a settled dialog proves that this offer reached the user.
      options?.onDialog?.();
      if (!confirmed) {
        return false;
      }
      if (estimate.kind === 'snapshot' && hasBoardCheckpoint) {
        // The dialog just disclosed the artifact size. Mark this partial-scope
        // heal as explicitly requested so the engine does not quote ~128 MB and
        // then silently choose 500-row paging solely because the link is metered.
        await restoreBootstrapRetryBudget(db, key);
        if (!isAuthCredentialGenerationCurrent(generation)) {
          return false;
        }
        notifyBootstrapMetadataChanged({ scopeKey: key });
      }
      // Enable + kick a download now via the shared hook (single-flight, reads the
      // latest syncEnabledBoards setting).
      enableBoardsOffline(board, options);
      return true;
    },
    [confirm, t, i18n.language, db, enableBoardsOffline, generation],
  );

  /** Mark the board for offline; the scheduler pulls it on the next reconnect. */
  const armWithoutConfirm = useCallback(
    (board: UserBoard, options?: BoardDownloadOptions): void => {
      armBoardsOffline(board, options);
    },
    [armBoardsOffline],
  );

  return { confirmAndDownload, armWithoutConfirm };
}
