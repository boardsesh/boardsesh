import {
  getPendingUserStartedDownloads,
  isDownloadKeepAwakeActive,
  subscribeDownloadKeepAwake,
} from '../../src/offline/download-keep-awake-store';
import { useSprayImportProgress } from '../../src/lib/spray/use-spray-import-progress';
import { unfinishedSprayWallRoute } from '../../src/lib/spray/spray-import-progress';
import { MY_BOARDS_WITH_IMPORTS_INPUT } from '../../src/lib/graphql/query-keys';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, RefreshControl, StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useNavigation, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useDeleteBoard, useMyBoards, useProfile } from '../../src/lib/graphql/hooks';
import { useActiveBoard } from '../../src/lib/graphql/use-active-board';
import { useAuth } from '../../src/providers/auth-provider';
import { useConfirm } from '../../src/providers/dialog-provider';
import { useTheme } from '../../src/providers/theme-provider';
import {
  useAddBoardWizardEnabled,
  useOfflineDownloadProgressEnabled,
  useOfflineDownloadsEnabled,
} from '../../src/providers/feature-flags-provider';
import { useIsBoardConfigVisible } from '../../src/hooks/use-board-visibility';
import { useBottomChromeMetrics } from '../../src/hooks/use-bottom-chrome-metrics';
import { getSyncStatusSnapshot, useSyncStatusMetadata } from '../../src/sync/sync-status';
import { useDownloadActivity } from '../../src/sync/download-activity-store';
import {
  getCheckpoint,
  getCheckpointKey,
  readBootstrapRetryState,
  isScopeDownloadComplete,
  isBootstrapDone,
  getBootstrapMetadataByScope,
  estimateScopeDownload,
} from '@boardsesh/offline-sync';
import { reportAbandonedDownloadOnDisable } from '../../src/offline/abandoned-download-terminals';
import { useOfflineDatabase } from '../../src/db/use-offline-database';
import { useOfflineSchemaDowngrade } from '../../src/db/use-offline-schema-downgrade';
import { useBoardDownloads } from '../../src/offline/use-board-downloads';
import { useSnapshotManifest } from '../../src/offline/use-snapshot-manifest';
import { useConfirmBoardDownload } from '../../src/offline/use-confirm-board-download';
import { useDownloadedScopeKeys } from '../../src/offline/use-downloaded-scope-keys';
import { useRememberDownloadedBoards } from '../../src/offline/use-remember-downloaded-boards';
import { useSnapshotSource } from '../../src/offline/use-snapshot-source';
import { formatBytes } from '../../src/lib/format-bytes';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../src/lib/analytics';
import { isOfflineEngineEnabled } from '../../src/lib/offline-engine';
import {
  getSetting,
  useSetting,
  setOfflineBoardEnabled,
  forgetDownloadTrigger,
  forgetOfflineBoardScope,
  useOfflineBoards,
  offlineBoardKeyForBoard,
  offlineBoardScopeForBoard,
} from '../../src/settings';
import { Text } from '../../src/components/Text';
import { Icon } from '../../src/components/Icon';
import { Button } from '../../src/components/Button';
import { ActivityIndicator } from '../../src/components/ActivityIndicator';
import { BoardManageRow } from '../../src/components/board-discovery/BoardManageRow';
import {
  boardDownloadNotice,
  boardDownloadState,
  boardIsBootstrapping,
  boardDownloadProgress,
} from '../../src/components/board-discovery/board-offline-state';
import {
  archivedSprayWallSummaries,
  buildManageItems,
  type ManageItem,
} from '../../src/components/board-discovery/manage-items';
import { ArchivedWallManageRow } from '../../src/components/board-discovery/ArchivedWallManageRow';
import { useMySprayWallLifecycle } from '../../src/lib/spray/use-create-spray-wall';
import { forgetDeletedSprayWall } from '../../src/lib/spray/forget-deleted-spray-wall';
import { reportError } from '../../src/lib/error-reporting';
import {
  getActiveBoardWriteGeneration,
  useClearActiveBoardIfCurrentGeneration,
} from '../../src/lib/graphql/use-active-board';
import { useQueueActions } from '../../src/providers/queue-provider';
import type { ArchivedSprayWallSummary } from '../../src/components/board-discovery/manage-items';
import { useOpenSprayWall } from '../../src/lib/spray/use-open-spray-wall';
import { useActivateBoard } from '../../src/lib/boards/use-activate-board';
import { resolveBoardReturnTo } from '../../src/lib/boards/board-return-to';
import { trackBoardPickerAddSelected, type BoardPickerAddKind } from '../../src/lib/boards/board-picker-add-analytics';
import { addBoardRoute } from '../../src/components/board-discovery/add-board-route';
import { AddBoardMenu } from '../../src/components/board-discovery/AddBoardMenu';
import { AddBoardButton } from '../../src/components/board-discovery/AddBoardButton';
import { offlineBoardRows } from '../../src/components/board-discovery/offline-board-items';
import { useConnectivity } from '../../src/lib/connectivity/use-connectivity';
import { pickerNoticeKey } from '../../src/lib/boards/local-only';
import { useStoredUserId } from '../../src/hooks/use-current-user-id';
import { spacing } from '../../src/theme/tokens';
import { openSignIn } from '../../src/lib/routing/open-sign-in';

const EMPTY_BOARDS: UserBoard[] = [];
const EMPTY_ITEMS: ManageItem[] = [];

const keyExtractor = (item: ManageItem) => item.key;
/** The boards modal's default destination; this screen is not given one. */
const MANAGE_RETURN_TO = resolveBoardReturnTo(undefined);
const getItemType = (item: ManageItem) => item.type;

/** A paged frame can temporarily carry the bootstrap envelope; its row count identifies it. */
function isFastDownloadActive(scopeKey: string): boolean {
  const { isSyncing, progress } = getSyncStatusSnapshot();
  const download = progress?.download;
  const isPagedFrame =
    download?.phase === 'downloading' && download.wireBytes === null && download.rowsProcessed !== undefined;
  return (
    isSyncing &&
    progress?.phase === 'bootstrap' &&
    progress.currentTable === scopeKey &&
    download?.phase !== 'finishing' &&
    !isPagedFrame
  );
}

export default function ManageBoards() {
  const router = useRouter();
  const { t, i18n } = useTranslation('boards');
  const { t: tCommon } = useTranslation('common');
  // The offline database belongs to a newer app version, so nothing can be
  // downloaded into it this session. The rows keep their download controls,
  // disabled, and the header says why — the same words Storage uses.
  const offlineStoragePaused = useOfflineSchemaDowngrade() !== null;
  const { isAuthenticated, refreshAuthState } = useAuth();
  const { systemColors, brandColors } = useTheme();
  const confirm = useConfirm();
  const bottomChrome = useBottomChromeMetrics();
  const paddingBottom = bottomChrome.scrollBottomPadding + spacing[4];

  const {
    data: profile,
    isLoading: isProfileLoading,
    isError: isProfileError,
    refetch: refetchProfile,
  } = useProfile({ enabled: isAuthenticated });
  // The profile is the fresher answer but it's network-only. Fall back to the id
  // the signed JWT already carries on this device, so owned-vs-followed survives a
  // cold start with no signal (and an online profile fetch that simply fails).
  const { userId: storedUserId, isLoading: isStoredUserIdLoading } = useStoredUserId(isAuthenticated && !profile?.id);
  const currentUserId = profile?.id ?? storedUserId;
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const { data: activeBoard } = useActiveBoard();
  const activeUuid = activeBoard?.uuid;

  // With My Boards, the only caller that lists unfinished spray walls: they show
  // import progress, and a press on one opens the wizard, never a climbing path.
  const {
    data: boardConnection,
    isLoading,
    isError,
    isFetchedAfterMount: isMyBoardsFetchedAfterMount,
    refetch,
    isRefetching,
  } = useMyBoards(MY_BOARDS_WITH_IMPORTS_INPUT, { enabled: isAuthenticated });
  const {
    boards: allMyBoards,
    stale: importStatusStale,
    unfinishedWallUuids,
  } = useSprayImportProgress(boardConnection?.boards ?? EMPTY_BOARDS);
  const myBoards = useMemo(
    () => allMyBoards.filter((board) => isBoardConfigVisible(board)),
    [allMyBoards, isBoardConfigVisible],
  );

  const openImport = useCallback(
    (board: UserBoard) => {
      const importRoute = unfinishedSprayWallRoute(board, unfinishedWallUuids);
      if (importRoute) {
        router.push(importRoute);
      }
    },
    [router, unfinishedWallUuids],
  );

  // Offline download wiring. Subscribe to the sync status + enabled-boards setting
  // ONCE here (not per row) and derive a primitive state per row, so a download's
  // frequent progress frames only re-render the one row that's changing.
  //
  // The hook preserves the native/web platform split: native offline mode is
  // permanently on, while Expo web remains off because it lacks the native
  // SQLite/filesystem stack. This screen stays the only writer of
  // syncEnabledBoards.
  const offlineDownloadsEnabled = useOfflineDownloadsEnabled();
  const { retryFastDownload } = useBoardDownloads();
  const { confirmAndDownload } = useConfirmBoardDownload();
  // Warmed here on mount so the download-size estimate is already in cache when a
  // row's toggle is tapped — the confirm dialog must never wait on a fetch.
  //
  // Mirrored into a ref because the toggle handler only reads it at tap time:
  // keeping it out of that handler's deps means a manifest refresh can't churn the
  // callback identity and re-render every memoised row. The ref also always reads
  // the freshest manifest, which is exactly what the tap wants.
  const snapshotManifest = useSnapshotManifest();
  const snapshotManifestRef = useRef(snapshotManifest);
  snapshotManifestRef.current = snapshotManifest;
  // Not `useSQLiteContext()` directly: see src/db/use-offline-database.
  const db = useOfflineDatabase();
  const syncStatus = useSyncStatusMetadata();
  const downloadActivity = useDownloadActivity();
  const keepsScreenAwake = useSyncExternalStore(subscribeDownloadKeepAwake, isDownloadKeepAwakeActive, () => false);
  // This must be the same source the sync bridge uses. A build without the
  // snapshot base URL safely gets the ordinary paged downloader.
  const snapshotSource = useSnapshotSource();
  const snapshotSourceAvailable = snapshotSource !== undefined;
  // Keep the source generation defensive for build/runtime source transitions:
  // a paged interval must not reuse stale snapshot metadata if availability ever
  // changes. Production availability is fixed by the build-time URL.
  const [snapshotSourceState, setSnapshotSourceState] = useState(() => ({
    available: snapshotSourceAvailable,
    generation: 0,
  }));
  const snapshotSourceTransitionPending = snapshotSourceState.available !== snapshotSourceAvailable;
  useEffect(() => {
    if (!snapshotSourceTransitionPending) {
      return;
    }
    setSnapshotSourceState((previous) => ({
      available: snapshotSourceAvailable,
      generation: previous.generation + 1,
    }));
  }, [snapshotSourceAvailable, snapshotSourceTransitionPending]);
  const [enabledBoards] = useSetting('syncEnabledBoards');
  const enabledSet = useMemo(() => new Set(enabledBoards), [enabledBoards]);
  const isSyncing = syncStatus.isSyncing;
  const downloadFrame = downloadActivity?.status === 'active' ? downloadActivity.progress : undefined;
  const isPagedFrame =
    downloadFrame?.phase === 'downloading' &&
    downloadFrame.wireBytes === null &&
    downloadFrame.rowsProcessed !== undefined;
  const resolveCurrentTable = () => {
    if (downloadFrame?.phase === 'finishing') {
      return null;
    }
    if (downloadFrame) {
      if (isPagedFrame) {
        return `board_climbs:${downloadFrame.scopeKey}`;
      }
      return downloadFrame.scopeKey;
    }
    return null;
  };
  const currentTable = resolveCurrentTable();
  const currentTableProcessed = downloadFrame?.rowsProcessed;
  const resolveCurrentPhase = () => {
    if (downloadFrame?.phase === 'finishing') {
      return 'user_data' as const;
    }
    if (downloadFrame) {
      if (isPagedFrame) {
        return 'board_data' as const;
      }
      return 'bootstrap' as const;
    }
    return syncStatus.phase;
  };
  const currentPhase = resolveCurrentPhase();
  // Compatibility seam retained while the row API still accepts a boolean;
  // native snapshot progress is permanently enabled.
  const pendingUserStarted = useMemo(() => new Set(getPendingUserStartedDownloads()), [downloadActivity]);
  const downloadProgressEnabled = useOfflineDownloadProgressEnabled();

  // Per-scope "downloaded" signal: which scopes actually have a board_climbs
  // checkpoint. Refetched whenever a cycle finishes (isSyncing → false), so a
  // board flips to "Available offline" only once its own data has landed.
  // Ungated by the flag: the offline fallback below needs it too, and a device that
  // still holds downloads after a kill-switch rollback must not be stranded. One
  // cheap indexed read, shared with the Storage screen's cache entry.
  const { data: downloadedScopeKeys, refetch: refetchDownloaded } = useDownloadedScopeKeys();
  const downloadedSet = useMemo(() => new Set(downloadedScopeKeys ?? []), [downloadedScopeKeys]);
  useEffect(() => {
    if (offlineDownloadsEnabled && (!isSyncing || syncStatus.scopeCompletionRevision > 0)) {
      void refetchDownloaded();
    }
  }, [offlineDownloadsEnabled, isSyncing, refetchDownloaded, syncStatus.scopeCompletionRevision]);

  // Snapshot attempt/done markers are persisted per scope. Read them in one
  // query and keep the resulting map in O(1) row lookups; My Boards is a
  // virtualised list and must never open a SQLite read for every rendered row.
  // Each marker-changing revision gets a distinct cache entry. React Query may
  // retain the previous key's successful value while a refetch is pending or
  // after it fails; the payload revision is a second fail-closed guard so that
  // stale outcome is never rendered or announced as current.
  const bootstrapMetadataQueryRevision = useMemo(
    () =>
      JSON.stringify([
        syncStatus.bootstrapMetadataRevision,
        syncStatus.scopeCompletionRevision,
        snapshotSourceState.generation,
        enabledBoards,
      ]),
    [
      enabledBoards,
      snapshotSourceState.generation,
      syncStatus.bootstrapMetadataRevision,
      syncStatus.scopeCompletionRevision,
    ],
  );
  const { data: bootstrapMetadataResult } = useQuery({
    queryKey: ['bootstrapMetadataByScope', bootstrapMetadataQueryRevision],
    queryFn: async () => ({
      revision: bootstrapMetadataQueryRevision,
      metadataByScope: await getBootstrapMetadataByScope(db, enabledBoards),
    }),
    enabled:
      offlineDownloadsEnabled &&
      snapshotSourceAvailable &&
      !snapshotSourceTransitionPending &&
      enabledBoards.length > 0,
    gcTime: 0,
  });
  const bootstrapMetadataByScope =
    !snapshotSourceTransitionPending && bootstrapMetadataResult?.revision === bootstrapMetadataQueryRevision
      ? bootstrapMetadataResult.metadataByScope
      : undefined;

  const handleToggleOffline = useCallback(
    async (board: UserBoard) => {
      // An unfinished wall has no catalogue to download: finish it first.
      const importRoute = unfinishedSprayWallRoute(board, unfinishedWallUuids);
      if (importRoute) {
        router.push(importRoute);
        return;
      }
      const scope = offlineBoardScopeForBoard(board);
      const key = offlineBoardKeyForBoard(board);
      const alreadyEnabled = getSetting('syncEnabledBoards').includes(key);
      if (alreadyEnabled) {
        // Read the live frame before disabling; telemetry keeps the last visible progress.
        const liveProgress = boardDownloadProgress({
          scopeKey: key,
          isSyncing: getSyncStatusSnapshot().isSyncing,
          currentTable: getSyncStatusSnapshot().progress?.currentTable ?? null,
          phase: getSyncStatusSnapshot().progress?.phase ?? null,
          download: getSyncStatusSnapshot().progress?.download,
          snapshot: getSyncStatusSnapshot().progress?.snapshot,
          // The progress hook is permanently true on native. Keeping the value
          // explicit here makes the cancellation telemetry contract obvious.
          progressEnabled: downloadProgressEnabled,
        });
        // Disabling just drops the setting entry; the cached rows + checkpoint stay
        // so re-enabling resumes instantly, so no confirm is needed.
        setOfflineBoardEnabled(scope, false);
        // Drop the offline picker's snapshots for this scope too, so it stops
        // offering a board the user just opted out of.
        forgetOfflineBoardScope(scope);
        // …and its pending download attribution, so a later re-enable is attributed
        // to the tap that actually caused it rather than to this abandoned one.
        forgetDownloadTrigger(key);
        track(SHARED_EVENTS.OfflineBoardToggled, {
          scopeKey: key,
          enabled: false,
          source: 'manage',
          offlineEngineEnabled: isOfflineEngineEnabled(),
        });
        if (liveProgress) {
          track(SHARED_EVENTS.OfflineBoardDownloadCancelled, {
            scopeKey: key,
            source: 'manage',
            stage: liveProgress.stage,
            fraction: liveProgress.fraction,
            bytesDone: liveProgress.bytesDone,
            offlineEngineEnabled: isOfflineEngineEnabled(),
          });
        }
        // The funnel's terminal (issue #4452). Turning a board off deletes
        // nothing, so there is no teardown to hang this off — but the scope has
        // just left `syncEnabledBoards`, and pullSync only ever visits enabled
        // scopes, so this download is over for good. Reported and its markers
        // cleared, so a re-enable opens a fresh Started → Completed pair rather
        // than resuming a funnel this tap ended.
        await reportAbandonedDownloadOnDisable(db, key);
        return;
      }
      // Size quote + confirm + enable, shared with the discovery-nudge surfaces.
      await confirmAndDownload(board, { trigger: 'toggle', source: 'manage' });
    },
    [confirmAndDownload, db, router, unfinishedWallUuids],
  );

  // The escape from a board that settled onto the slow crawl (issue #4313).
  // Consented and size-disclosed on purpose: this is the largest single download
  // in the app, and the automatic paths deliberately never ask.
  const retryingScopeKeysRef = useRef(new Set<string>());
  const handleRetryFastDownload = useCallback(
    async (board: UserBoard) => {
      const scope = offlineBoardScopeForBoard(board);
      const key = offlineBoardKeyForBoard(board);
      if (retryingScopeKeysRef.current.has(key) || isFastDownloadActive(key)) {
        return;
      }
      retryingScopeKeysRef.current.add(key);
      try {
        const now = Date.now();
        const [climbsCheckpoint, statsCheckpoint, scopeComplete, bootstrapAlreadyDone] = await Promise.all([
          getCheckpoint(db, getCheckpointKey('board_climbs', key)),
          getCheckpoint(db, getCheckpointKey('board_climb_stats', key)),
          isScopeDownloadComplete(db, key),
          isBootstrapDone(db, key),
        ]);
        if (scopeComplete || isFastDownloadActive(key)) {
          return;
        }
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
          // Restoring the budget IS the action being confirmed, so the terminal
          // state the row is showing must not suppress the size.
          userRequested: true,
        });
        if (isFastDownloadActive(key)) {
          return;
        }
        const confirmed = await confirm({
          title: t('mobile.offline.retryFastDownloadTitle'),
          message:
            estimate.kind === 'snapshot'
              ? t('mobile.offline.retryFastDownloadMessageWithSize', {
                  size: formatBytes(estimate.bytes, i18n.language),
                })
              : t('mobile.offline.retryFastDownloadMessage'),
          confirmLabel: t('mobile.offline.retryFastDownloadConfirm'),
          cancelLabel: t('mobile.manage.cancel'),
        });
        if (!confirmed) {
          return;
        }
        if (isFastDownloadActive(key) || (await isScopeDownloadComplete(db, key)) || isFastDownloadActive(key)) {
          return;
        }
        await retryFastDownload(board);
      } finally {
        retryingScopeKeysRef.current.delete(key);
      }
    },
    [confirm, t, i18n.language, db, retryFastDownload],
  );

  // See boards/index.tsx: a hard 401 clears tokens without flipping
  // isAuthenticated, so re-validate on error to escape a stuck retry loop.
  useEffect(() => {
    if (isError) {
      void refreshAuthState();
    }
  }, [isError, refreshAuthState]);

  // The walls a reset replaced. `myBoards` leaves them out, so they come from
  // the owner's own wall list, read through the narrow lifecycle document (no
  // photo URLs). A backend without the archive fields fails that one query and
  // the section is simply absent. Tapping a row opens the wall to browse and
  // log its climbs; its trash deletes it.
  const { data: sprayWallLifecycle, refetch: refetchSprayWallLifecycle } = useMySprayWallLifecycle({
    enabled: isAuthenticated,
  });
  const archivedWalls = useMemo(() => archivedSprayWallSummaries(sprayWallLifecycle), [sprayWallLifecycle]);
  // `rethrow`: a failed write is said by `useOpenSprayWall`'s alert, not a toast
  // the modal route would draw over.
  // A switch here, even with the picker open underneath, says nothing about a
  // box the picker's In range slot is holding (pending-board-recognition.ts).
  const activateBoard = useActivateBoard({
    returnTo: MANAGE_RETURN_TO,
    isLocalOnly: true,
    writeFailure: 'rethrow',
    recognizesHeldBox: false,
  });
  const openSprayWall = useOpenSprayWall(activateBoard);
  const openArchivedWall = useCallback(
    (wallUuid: string) => {
      void openSprayWall(wallUuid);
    },
    [openSprayWall],
  );

  const deleteBoard = useDeleteBoard();
  const deleteBoardAsync = deleteBoard.mutateAsync;
  const clearActiveBoard = useClearActiveBoardIfCurrentGeneration();
  const { clearSession } = useQueueActions();
  // One archived-wall delete at a time: a second trash tap while the first is
  // out must not send a second delete. State as well as a ref, so the row can
  // show its trash disabled while it runs.
  const deletingArchivedWallRef = useRef(false);
  const [deletingArchivedWallUuid, setDeletingArchivedWallUuid] = useState<string | null>(null);
  const deleteArchivedWall = useCallback(
    async (wall: ArchivedSprayWallSummary) => {
      if (deletingArchivedWallRef.current) {
        return;
      }
      deletingArchivedWallRef.current = true;
      setDeletingArchivedWallUuid(wall.uuid);
      try {
        const wasActive = activeUuid === wall.uuid;
        // Captured at action time, as the picker's delete does.
        const activeBoardGeneration = getActiveBoardWriteGeneration();
        const confirmed = await confirm({
          title: t('mobile.manage.deleteWallTitle'),
          message: t('sprayArchive.deleteMessage', { name: wall.name }),
          confirmLabel: t('mobile.manage.deleteConfirm'),
          cancelLabel: t('mobile.manage.cancel'),
          destructive: true,
        });
        if (!confirmed) {
          return;
        }
        try {
          await deleteBoardAsync(wall.uuid);
        } catch {
          // An alert, not a toast: this is a modal route, which the toast draws behind.
          Alert.alert(t('mobile.manage.deleteError'));
          return;
        }
        // The wall is gone on the server. What is left is this phone's own
        // bookkeeping; a failure there is reported, never shown, and never
        // stops the list from refreshing.
        try {
          await forgetDeletedSprayWall(wall, db);
          if (wasActive && activeBoardGeneration === getActiveBoardWriteGeneration()) {
            await clearSession({ notifyServer: true });
            await clearActiveBoard(activeBoardGeneration);
          }
        } catch (error) {
          reportError(error);
        }
      } finally {
        deletingArchivedWallRef.current = false;
        setDeletingArchivedWallUuid(null);
        void refetchSprayWallLifecycle();
      }
    },
    [activeUuid, confirm, t, deleteBoardAsync, db, clearSession, clearActiveBoard, refetchSprayWallLifecycle],
  );
  const onDeleteArchivedWall = useCallback(
    (wall: ArchivedSprayWallSummary) => {
      void deleteArchivedWall(wall);
    },
    [deleteArchivedWall],
  );

  // Split into owned + followed groups (pure helper, unit-tested), then the
  // archived walls. Each board carries precomputed isOwned/isActive so a row
  // never scans for them.
  const items = useMemo(
    () =>
      buildManageItems(
        myBoards,
        currentUserId,
        activeUuid,
        {
          ownedHeader: t('mobile.manage.ownedHeader'),
          followingHeader: t('mobile.manage.followingHeader'),
          archivedHeader: t('sprayArchive.manageHeader'),
        },
        archivedWalls,
      ),
    [myBoards, currentUserId, activeUuid, archivedWalls, t],
  );

  // Offline this screen has TWO independent failures: `useMyBoards` and `useProfile`
  // are both plain network queries. Fall back to the boards this device downloaded,
  // grouped the same way the online list is — `currentUserId` now resolves from the
  // stored JWT, so the user's own wall still lands under "Your boards" instead of
  // being filed as something they follow. Only when even that is missing (a keychain
  // read that failed) do the headers drop and the list goes flat, because an
  // undefined id would confidently mis-file every board.
  // One subscription for both jobs: `effectiveOffline` decides whether the list
  // falls back to downloads, and `reason` is what lets the notice above it name
  // who is down. `useIsOffline()` is the same boolean, but it cannot tell the
  // three offline reasons apart, and taking both would subscribe this screen to
  // the store twice.
  const { effectiveOffline: isOffline, reason: connectivityReason } = useConnectivity();
  const offlineCards = useOfflineBoards();
  // "No id is coming" — both sources have to have settled, or a slow keychain read
  // would briefly look like a missing identity and flip the screen to the offline
  // list on its way to the normal one.
  const noUserIdAvailable = !currentUserId && !isProfileLoading && !isStoredUserIdLoading;
  const shouldUseOfflineList = isOffline || noUserIdAvailable || (isError && myBoards.length === 0);
  // The two reason-less causes (a dead profile query, the lying connection) both
  // have bars and a request that cannot land, so they read as "unreachable".
  const noticeKey = pickerNoticeKey({
    reason: connectivityReason,
    isError: isError || noUserIdAvailable,
  });
  const offlineItems = useMemo(() => {
    if (!shouldUseOfflineList) {
      return EMPTY_ITEMS;
    }
    const rows = offlineBoardRows({
      cards: offlineCards,
      cachedMyBoards: myBoards,
      activeBoard: activeBoard ?? null,
      downloadedScopeKeys: downloadedScopeKeys ?? [],
    }).filter((board) => isBoardConfigVisible(board));
    if (currentUserId !== undefined) {
      return buildManageItems(rows, currentUserId, activeUuid, {
        ownedHeader: t('mobile.manage.ownedHeader'),
        followingHeader: t('mobile.manage.followingHeader'),
      });
    }
    return rows.map((board): ManageItem => ({
      type: 'board',
      key: board.uuid,
      board,
      // `=== true` because a snapshot written by an older build can be missing
      // the field entirely, and the row prop is a plain boolean.
      isOwned: board.isOwned === true,
      isActive: board.uuid === activeUuid,
    }));
  }, [
    shouldUseOfflineList,
    offlineCards,
    myBoards,
    activeBoard,
    downloadedScopeKeys,
    activeUuid,
    currentUserId,
    t,
    isBoardConfigVisible,
  ]);
  // Only take over the screen when there is actually something to show; otherwise the
  // existing loading/error states still tell the more honest story.
  const showOfflineList = shouldUseOfflineList && offlineItems.length > 0;
  // Keep the snapshots fresh from the live list while online (renames, a backfill for
  // boards downloaded before this existed, and a prune of boards the server dropped).
  // Archived walls are not in `myBoards`: name them, or their download cards
  // would be pruned as if the walls were gone. Unknown when the list failed.
  const archivedWallUuids = useMemo(
    () => (sprayWallLifecycle ? archivedWalls.map((wall) => wall.uuid) : undefined),
    [sprayWallLifecycle, archivedWalls],
  );
  useRememberDownloadedBoards(boardConnection, archivedWallUuids, {
    fetchFailed: isError,
    fetchedAfterMount: isMyBoardsFetchedAfterMount,
  });

  // With the add-a-board wizard on, Create board and the + open its step 1,
  // "Where's the board?". Off, the builder and the + menu as before.
  const wizardEnabled = useAddBoardWizardEnabled();
  const openAddRoute = useCallback(
    (kind: BoardPickerAddKind) => {
      trackBoardPickerAddSelected({ kind, surface: 'manage' });
      const wizardEntry = kind === 'board' && wizardEnabled ? 'manage' : undefined;
      router.push(addBoardRoute(kind, { wizardEntry }));
    },
    [router, wizardEnabled],
  );
  const onCreate = useCallback(() => openAddRoute('board'), [openAddRoute]);

  // The same + as the picker's top bar, in place of the outlined Create board
  // button that sat over the list. Online and signed in only: every way behind
  // it needs a connection and an account.
  const navigation = useNavigation();
  const canAddBoards = isAuthenticated && !shouldUseOfflineList;
  useLayoutEffect(() => {
    const resolveHeaderRight = () => {
      if (canAddBoards) {
        if (wizardEnabled) {
          return () => <AddBoardButton onPress={onCreate} />;
        }
        return () => <AddBoardMenu onSelect={openAddRoute} />;
      }
      return undefined;
    };
    navigation.setOptions({
      headerRight: resolveHeaderRight(),
    });
  }, [navigation, canAddBoards, openAddRoute, onCreate, wizardEnabled]);

  const renderItem = useCallback(
    ({ item }: { item: ManageItem }) => {
      if (item.type === 'header') {
        return (
          <Text variant="title3" style={styles.sectionHeader}>
            {item.title}
          </Text>
        );
      }
      if (item.type === 'archivedWall') {
        return (
          <ArchivedWallManageRow
            wall={item.wall}
            isActive={item.isActive}
            onOpen={openArchivedWall}
            onDelete={onDeleteArchivedWall}
            deleting={deletingArchivedWallUuid === item.wall.uuid}
          />
        );
      }
      const scopeKey = offlineBoardKeyForBoard(item.board);
      const bootstrapMetadata = bootstrapMetadataByScope?.get(scopeKey);
      // The metadata batch and downloaded-scope query refetch together on the
      // per-scope callback. Let either committed marker win so a scheduling race
      // between those two reads cannot briefly put a completed row back in pending.
      const isDownloaded = downloadedSet.has(scopeKey) || (bootstrapMetadata?.isScopeComplete ?? false);
      // undefined is reserved for platforms without native offline support.
      const downloadStateInput = {
        scopeKey,
        enabled: enabledSet.has(scopeKey),
        isBootstrapDone: bootstrapMetadata?.isBootstrapDone ?? false,
        isSyncing,
        downloaded: isDownloaded,
        currentTable,
        phase: currentPhase,
        download: downloadFrame,
      };
      const downloadState = offlineDownloadsEnabled ? boardDownloadState(downloadStateInput) : undefined;
      const isBootstrapping = downloadState === 'downloading' && boardIsBootstrapping(downloadStateInput);
      const isPagedDownloadActive = downloadState === 'downloading' && !isBootstrapping;
      const downloadNotice = offlineDownloadsEnabled
        ? boardDownloadNotice({
            enabled: enabledSet.has(scopeKey),
            downloaded: isDownloaded,
            snapshotSourceAvailable,
            bootstrapAttempts: bootstrapMetadata?.attempts ?? 0,
            isTerminal: bootstrapMetadata?.isTerminal ?? false,
            retryAfter: bootstrapMetadata?.retryAfter ?? null,
            isBootstrapDone: bootstrapMetadata?.isBootstrapDone ?? false,
            isPagedFallback: bootstrapMetadata?.isPagedFallback ?? false,
            hasBoardCheckpoint: bootstrapMetadata?.hasBoardCheckpoint ?? false,
            isScopeComplete: bootstrapMetadata?.isScopeComplete ?? false,
            isBootstrapping,
            isPagedDownloadActive,
          })
        : null;
      // Only the board actually downloading gets the live count / bootstrap
      // flag; every other row gets undefined/false (stable props), so its
      // memo skips the per-frame churn.
      const downloadCount = downloadState === 'downloading' ? currentTableProcessed : undefined;
      const downloadProgress =
        downloadState === 'downloading' || downloadState === 'finalizing'
          ? boardDownloadProgress({
              scopeKey,
              isSyncing,
              currentTable,
              phase: currentPhase,
              download: downloadFrame,
              progressEnabled: downloadProgressEnabled,
            })
          : null;
      // An explicit retry can replace an active, unfinished imported download:
      // the engine yields after its committed page and tries a verified snapshot.
      // Completed scopes already hold the full catalogue and stay excluded.
      const canRetryFastDownload =
        offlineDownloadsEnabled &&
        snapshotSourceAvailable &&
        enabledSet.has(scopeKey) &&
        !isDownloaded &&
        !isBootstrapping &&
        ((bootstrapMetadata?.isTerminal ?? false) || (bootstrapMetadata?.isBootstrapDone ?? false));
      return (
        <BoardManageRow
          board={item.board}
          importStatusStale={importStatusStale}
          onOpenImport={openImport}
          isOwned={item.isOwned}
          isActive={item.isActive}
          downloadState={downloadState}
          downloadCount={downloadCount}
          isBootstrapping={isBootstrapping}
          downloadProgress={downloadProgress}
          keepsScreenAwake={
            keepsScreenAwake &&
            pendingUserStarted.has(scopeKey) &&
            (downloadState === 'downloading' || downloadState === 'finalizing')
          }
          downloadNotice={downloadNotice}
          canRetryFastDownload={canRetryFastDownload}
          onRetryFastDownload={handleRetryFastDownload}
          onToggleOffline={handleToggleOffline}
          offlineControlsDisabled={offlineStoragePaused}
        />
      );
    },
    [
      offlineDownloadsEnabled,
      importStatusStale,
      openImport,
      enabledSet,
      isSyncing,
      downloadedSet,
      currentTable,
      currentTableProcessed,
      currentPhase,
      downloadFrame,
      pendingUserStarted,
      keepsScreenAwake,
      downloadProgressEnabled,
      bootstrapMetadataByScope,
      snapshotSourceAvailable,
      handleToggleOffline,
      handleRetryFastDownload,
      offlineStoragePaused,
      openArchivedWall,
      onDeleteArchivedWall,
      deletingArchivedWallUuid,
    ],
  );

  if (!isAuthenticated) {
    return (
      <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
        <Icon name="person" size={40} color={systemColors.secondaryLabel} />
        <Text variant="headline" style={styles.stateTitle}>
          {t('mobile.signInTitle')}
        </Text>
        <Text tone="secondary" variant="subheadline" style={styles.stateSubtitle}>
          {t('mobile.signInSubtitle')}
        </Text>
        <Button title={t('mobile.signInCta')} onPress={() => openSignIn(router, 'boards')} style={styles.stateButton} />
      </View>
    );
  }

  // Wait for an id too: owned-vs-followed is keyed on currentUserId, so rendering
  // before either source resolves would file the user's own boards under
  // "Following" (myBoards can win the race on a cold open / deep link).
  if (
    !showOfflineList &&
    ((isLoading && myBoards.length === 0) || ((isProfileLoading || isStoredUserIdLoading) && !currentUserId))
  ) {
    return (
      <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  // Boards failed with nothing cached, OR neither the profile nor the stored JWT
  // yielded an id — without currentUserId we can't classify owned vs followed, so
  // never render the list; offer a retry that refetches both.
  if (!showOfflineList && ((isError && myBoards.length === 0) || !currentUserId)) {
    return (
      <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
        <Icon name="error" size={40} color={systemColors.error} />
        <Text variant="headline" style={styles.stateTitle}>
          {t('mobile.errorTitle')}
        </Text>
        <Button
          title={t('mobile.errorRetry')}
          variant="outlined"
          loading={isRefetching}
          onPress={() => {
            void refetch();
            if (isProfileError || !currentUserId) {
              void refetchProfile();
            }
          }}
          style={styles.stateButton}
        />
      </View>
    );
  }

  const resolveListHeaderComponent = () => {
    if (showOfflineList) {
      const resolveBoardPickerNotice = () => {
        if (noticeKey === 'pickerNoticeOfflineMode') {
          return t('mobile.offline.pickerNoticeOfflineMode');
        } else {
          if (noticeKey === 'pickerNoticeUnreachable') {
            return t('mobile.offline.pickerNoticeUnreachable');
          } else {
            return t('mobile.offline.pickerNotice');
          }
        }
      };
      return (
        <View style={styles.listHeader}>
          {/* Only a phone with no signal actually has "no signal" — Offline
                  mode, a Boardsesh outage, the profile failure and the lying
                  connection each read differently. Literal `t()` keys: the i18n
                  linter rejects a computed one. */}
          <Text tone="secondary" variant="subheadline">
            {resolveBoardPickerNotice()}
          </Text>
        </View>
      );
    }
    if (items.length > 0 && offlineStoragePaused && offlineDownloadsEnabled) {
      return (
        <View style={styles.listHeader}>
          <View style={styles.pausedNotice}>
            <Text variant="headline">{tCommon('mobile.settings.storage.downgradeTitle')}</Text>
            <Text tone="secondary" variant="subheadline">
              {tCommon('mobile.settings.storage.downgradeSubtitle')}
            </Text>
          </View>
        </View>
      );
    }
    return null;
  };
  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      <FlashList
        data={showOfflineList ? offlineItems : items}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        getItemType={getItemType}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom }}
        ListHeaderComponent={resolveListHeaderComponent()}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Icon name="boards" size={48} color={systemColors.tertiaryLabel} />
            <Text tone="secondary" variant="headline" style={styles.emptyTitle}>
              {t('mobile.emptyTitle')}
            </Text>
            <Text tone="tertiary" variant="subheadline" style={styles.emptySubtitle}>
              {t('mobile.emptySubtitle')}
            </Text>
            <Button title={t('mobile.discovery.create')} onPress={onCreate} style={styles.emptyCta} />
          </View>
        }
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => {
              void refetch();
              // The Archived section comes from its own query; refresh it with the list.
              void refetchSprayWallLifecycle();
            }}
            tintColor={brandColors.primary}
          />
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  listHeader: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[4],
    paddingBottom: spacing[2],
  },
  pausedNotice: {
    gap: spacing[1],
    paddingBottom: spacing[3],
  },
  sectionHeader: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[5],
    paddingBottom: spacing[2],
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[8],
  },
  stateTitle: {
    marginTop: spacing[3],
    textAlign: 'center',
  },
  stateSubtitle: {
    marginTop: spacing[1],
    textAlign: 'center',
  },
  stateButton: {
    marginTop: spacing[4],
  },
  emptyState: {
    alignItems: 'center',
    paddingHorizontal: spacing[8],
    paddingVertical: spacing[16],
    gap: spacing[2],
  },
  emptyTitle: {
    marginTop: spacing[3],
  },
  emptySubtitle: {
    textAlign: 'center',
  },
  emptyCta: {
    marginTop: spacing[5],
  },
});
