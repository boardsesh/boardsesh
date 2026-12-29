import { PressableSurface } from '../PressableSurface';
import { sprayImportCopy } from '../../lib/spray/spray-import-progress';
import { memo, useEffect, useMemo, useRef } from 'react';
import { AccessibilityInfo, Platform, View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import { boardRowSubtitle, toBoardName } from '@boardsesh/board-config';
import { offlineBoardKeyForBoard } from '@boardsesh/offline-sync';
import { useWaitingForWifi } from '../../offline/automatic-download-network';
import { BoardImageNative } from '../BoardImageNative';
import { BoardOfflineToggle } from './BoardOfflineToggle';
import type { BoardDownloadNotice, BoardDownloadProgress, BoardDownloadState } from './board-offline-state';
import { OfflineDownloadProgressBar } from './OfflineDownloadProgressBar';
import { useBoardRenderData } from '../../lib/use-board-render-data';
import { useSprayLabelOptions } from '../../lib/spray/use-spray-label-options';
import { formatBytes } from '../../lib/format-bytes';
import { Text } from '../Text';
import { Icon } from '../Icon';
import { useTheme } from '../../providers/theme-provider';
import { opacity, spacing, borderRadius } from '../../theme/tokens';

const THUMB_SIZE = 56;

type BoardManageRowProps = {
  board: UserBoard;
  importStatusStale?: boolean;
  onOpenImport?: (board: UserBoard) => void;
  /**
   * True when the viewer owns this board. Still needed after the edit/delete
   * affordances moved to the picker's cards: it is what decides whether the
   * subtitle names the place or the owner.
   */
  isOwned: boolean;
  isActive: boolean;
  /**
   * Offline download state for this board's (type, layout, size) scope.
   * `undefined` means offline downloads are unavailable (feature-flagged off) —
   * the toggle and status caption are not rendered at all.
   */
  downloadState: BoardDownloadState | undefined;
  /** Climbs pulled so far while this board is the one downloading (paged crawl only). */
  downloadCount?: number;
  /**
   * True while `downloadState === 'downloading'` is the snapshot-bootstrap
   * warm-up rather than the paged crawl — shows a distinct "Downloading
   * board…" caption instead of a live climb count (the bootstrap phase has
   * no per-row count to show).
   */
  isBootstrapping?: boolean;
  /**
   * Live byte/percent and phase detail for the whole download, for THIS
   * row only — null on every other row, so their memo holds while this one
   * re-renders. Null also covers a build where the progress flag is off or the
   * downloader emits nothing, in which case the row keeps the plain
   * "Downloading board…" caption.
   */
  downloadProgress?: BoardDownloadProgress | null;
  keepsScreenAwake?: boolean;
  /** Durable context for a retrying snapshot or a paged-crawl fallback. */
  downloadNotice?: BoardDownloadNotice;
  /**
   * This board has settled onto the slow crawl and can be put back on the fast
   * download by hand (issue #4313). Shows an inline action under the caption —
   * the only escape from a settled scope short of removing and re-adding it.
   */
  canRetryFastDownload?: boolean;
  onRetryFastDownload?: (board: UserBoard) => void;
  onToggleOffline: (board: UserBoard) => void;
  /**
   * True when offline storage is paused for the session (the database belongs to
   * a newer app version, see db/schema-downgrade). The toggle and the retry stay
   * where they are, dimmed and not tappable; the screen says why in its header.
   */
  offlineControlsDisabled?: boolean;
};

/**
 * One board in the management list: name, what it is, and its offline-download
 * console. Editing, deleting and unfollowing a board now live on the board cards
 * in the /boards picker, so this row is read-only apart from the download
 * toggle. Memoised; its props are referentially stable from the screen except
 * `board` (rebuilt on refetch), so it re-renders only when its own board data
 * changes.
 */
function BoardManageRowComponent({
  board,
  importStatusStale = false,
  onOpenImport,
  isOwned,
  isActive,
  downloadState,
  downloadCount,
  isBootstrapping,
  downloadProgress = null,
  keepsScreenAwake = false,
  downloadNotice = null,
  canRetryFastDownload = false,
  onRetryFastDownload,
  onToggleOffline,
  offlineControlsDisabled = false,
}: BoardManageRowProps) {
  const { t, i18n } = useTranslation('boards');
  const waitingForWifi = useWaitingForWifi(
    downloadState === 'pending' && !board.sprayImport ? offlineBoardKeyForBoard(board) : undefined,
  );
  const importCopy = board.sprayImport ? sprayImportCopy(board.sprayImport, importStatusStale) : null;
  const { systemColors, brandColors, selection } = useTheme();

  const boardName = toBoardName(board.boardType);
  const renderData = useBoardRenderData(
    boardName
      ? {
          boardName,
          layoutId: board.layoutId,
          sizeId: board.sizeId,
          setIds: board.setIds,
        }
      : null,
  );

  // Board art isn't square; fit it inside the square thumb at its native aspect
  // (passing height:'100%' would override BoardImageNative's aspectRatio and stretch it).
  const thumbFit = useMemo(() => {
    if (!renderData) {
      return null;
    }
    const aspect = renderData.boardWidth / renderData.boardHeight;
    return aspect >= 1
      ? { width: THUMB_SIZE, height: THUMB_SIZE / aspect }
      : { width: THUMB_SIZE * aspect, height: THUMB_SIZE };
  }, [renderData]);

  // Owned: where the board is (or what it is) tells one of your walls apart.
  // Followed: whose board it is — the group header only says "Following", it
  // names nobody, and the picker's cards never show an owner either, so this is
  // the one place in the app that answers "whose board is this".
  const labelOptions = useSprayLabelOptions();
  const subtitle = isOwned
    ? boardRowSubtitle(board, labelOptions)
    : (board.ownerDisplayName ?? boardRowSubtitle(board, labelOptions));

  // A live bootstrap or Wi-Fi wait takes precedence over retry and fallback
  // notices saved by an earlier run.
  const effectiveDownloadNotice = isBootstrapping || waitingForWifi ? null : downloadNotice;
  const showsPagedFallbackCount = effectiveDownloadNotice === 'paged-fallback' && downloadState === 'downloading';

  // Keep live finishing counts in the existing caption rather than adding a
  // text row after FlashList has measured the board.
  const finishingRowsStatus =
    downloadProgress?.phase === 'finishing' &&
    downloadProgress.fraction === null &&
    downloadProgress.rowsProcessed !== undefined
      ? t('mobile.offline.pill.rows', { count: downloadProgress.rowsProcessed })
      : null;

  // The staged bootstrap caption (issue #4311). Every byte figure comes from the
  // engine on the WIRE scale, so this renders the same number the enable-confirm
  // dialog quoted. Falls back to the plain "Downloading board…" string whenever
  // there is no frame yet — first render, flag off, or a downloader that never
  // reports.
  const resolveBootstrapProgressStatus = () => {
    if (downloadProgress) {
      if (downloadProgress.phase === 'grades') {
        return t('mobile.offline.bootstrapGrades');
      }
      if (downloadProgress.phase === 'finishing') {
        return finishingRowsStatus ?? t('mobile.offline.finalizing');
      }
      if (downloadProgress.stage === 'manifest') {
        return t('mobile.offline.bootstrapPreparing');
      }
      if (downloadProgress.stage === 'import') {
        return t('mobile.offline.bootstrapImporting');
      }
      if (downloadProgress.bytesDone !== null && downloadProgress.bytesTotal !== null) {
        return t('mobile.offline.bootstrapDownloading', {
          done: formatBytes(downloadProgress.bytesDone, i18n.language),
          total: formatBytes(downloadProgress.bytesTotal, i18n.language),
        });
      }
      if (downloadProgress.rowsProcessed !== undefined) {
        return t('mobile.offline.downloadingCount', {
          count: downloadProgress.rowsProcessed,
        });
      }
      return t('mobile.offline.bootstrapDownloadingUnknown', {
        total: formatBytes(downloadProgress.bytesTotal ?? 0, i18n.language),
      });
    }
    return null;
  };
  const bootstrapProgressStatus = resolveBootstrapProgressStatus();

  const resolveOfflineStatus = () => {
    if (effectiveDownloadNotice === 'snapshot-retrying') {
      return t('mobile.offline.snapshotRetrying');
    }
    if (effectiveDownloadNotice === 'paged-fallback') {
      if (showsPagedFallbackCount) {
        return t('mobile.offline.pagedFallbackActive');
      }
      return t('mobile.offline.pagedFallbackPending');
    }
    if (downloadState === 'downloading') {
      return (
        bootstrapProgressStatus ??
        (isBootstrapping
          ? (bootstrapProgressStatus ?? t('mobile.offline.bootstrapping'))
          : t('mobile.offline.downloadingCount', {
              count: downloadCount ?? 0,
            }))
      );
    }
    if (downloadState === 'downloaded') {
      return t('mobile.offline.available');
    }
    if (downloadState === 'finalizing') {
      return finishingRowsStatus ?? t('mobile.offline.finalizing');
    }
    if (downloadState === 'pending') {
      return waitingForWifi ? t('mobile.offline.waitingForWifi') : t('mobile.offline.pending');
    }
    return null;
  };
  const offlineStatus = resolveOfflineStatus();

  const resolveOfflineStatusAccessibilityLabel = () => {
    if (waitingForWifi) {
      return offlineStatus ?? undefined;
    }
    if (effectiveDownloadNotice === 'snapshot-retrying') {
      return t('mobile.offline.snapshotRetryingAria', {
        name: board.name,
      });
    }
    if (effectiveDownloadNotice === 'paged-fallback') {
      if (showsPagedFallbackCount) {
        return t('mobile.offline.pagedFallbackActiveAria', {
          name: board.name,
        });
      }
      return t('mobile.offline.pagedFallbackPendingAria', {
        name: board.name,
      });
    }
    return undefined;
  };
  const offlineStatusAccessibilityLabel = resolveOfflineStatusAccessibilityLabel();
  const pagedFallbackProgress = showsPagedFallbackCount
    ? (finishingRowsStatus ?? t('mobile.offline.downloadingCount', { count: downloadCount ?? 0 }))
    : null;

  // Android's polite live region handles semantic notice transitions. React
  // Native does not implement that prop for iOS, so announce the same localized
  // label imperatively there. Seed the ref from the first render to avoid every
  // persisted fallback row speaking when a virtualized list mounts; later
  // appearance, kind/state change, or locale change announces once. The live
  // count is deliberately absent from the label, so count-only frames stay quiet.
  const previousNoticeLabelRef = useRef(offlineStatusAccessibilityLabel);
  useEffect(() => {
    const previousNoticeLabel = previousNoticeLabelRef.current;
    previousNoticeLabelRef.current = offlineStatusAccessibilityLabel;
    if (
      Platform.OS === 'ios' &&
      offlineStatusAccessibilityLabel !== undefined &&
      offlineStatusAccessibilityLabel !== previousNoticeLabel
    ) {
      AccessibilityInfo.announceForAccessibility(offlineStatusAccessibilityLabel);
    }
  }, [offlineStatusAccessibilityLabel]);

  const offlineToggleAria =
    downloadState === 'downloaded'
      ? t('mobile.offline.removeAria', { name: board.name })
      : t('mobile.offline.makeAvailableAria', { name: board.name });

  return (
    <View style={[styles.row, { backgroundColor: systemColors.background, borderBottomColor: systemColors.separator }]}>
      <View
        style={[
          styles.thumb,
          {
            backgroundColor: systemColors.tertiaryBackground,
            borderColor: isActive ? selection.checkmark : systemColors.separator,
            borderWidth: isActive ? 2 : StyleSheet.hairlineWidth,
          },
        ]}
      >
        {renderData && boardName && thumbFit ? (
          // 400px source matches the discovery cards / climb thumbnails so the
          // board-art cache entry is shared across surfaces.
          <BoardImageNative
            frames=""
            boardName={boardName}
            layoutId={board.layoutId}
            sizeId={board.sizeId}
            setIds={board.setIds}
            boardWidth={renderData.boardWidth}
            boardHeight={renderData.boardHeight}
            renderWidth={400}
            style={thumbFit}
          />
        ) : (
          <Icon name="boards" size={26} color={systemColors.tertiaryLabel} />
        )}
      </View>

      <View style={styles.textCol}>
        <Text variant="body" numberOfLines={1}>
          {board.name}
        </Text>
        <Text variant="subheadline" color={systemColors.secondaryLabel} numberOfLines={1}>
          {subtitle}
        </Text>
        {importCopy ? (
          <Text variant="caption1" color={brandColors.primary} accessibilityLiveRegion="polite">
            {t(importCopy.textI18nKey, importCopy.params)}
          </Text>
        ) : null}
        {board.sprayImport && onOpenImport ? (
          <PressableSurface onPress={() => onOpenImport(board)} accessibilityRole="button" hitSlop={8}>
            <Text variant="caption1" color={brandColors.primary}>
              {board.sprayImport.stage === 'ready' ? t('sprayImport.review') : t('sprayImport.open')}
            </Text>
          </PressableSurface>
        ) : null}
        {offlineStatus && !board.sprayImport ? (
          <Text
            variant="caption1"
            color={downloadState === 'downloaded' ? brandColors.primary : systemColors.secondaryLabel}
            numberOfLines={effectiveDownloadNotice ? undefined : 1}
            accessibilityLabel={offlineStatusAccessibilityLabel}
            accessibilityLiveRegion={
              Platform.OS === 'android' && offlineStatusAccessibilityLabel ? 'polite' : undefined
            }
          >
            {offlineStatus}
          </Text>
        ) : null}
        {keepsScreenAwake ? (
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {t('mobile.offline.screenAwakeHint')}
          </Text>
        ) : null}
        {pagedFallbackProgress ? (
          <Text variant="caption1" color={systemColors.secondaryLabel} numberOfLines={1} accessibilityLiveRegion="none">
            {pagedFallbackProgress}
          </Text>
        ) : null}
        {/* Rendered unconditionally when the row can download at all, so the
            first progress frame cannot change the row's height inside the
            FlashList and jump the scroll position. */}
        {downloadState !== undefined && !board.sprayImport ? (
          <OfflineDownloadProgressBar fraction={downloadProgress?.fraction} />
        ) : null}
        {canRetryFastDownload && onRetryFastDownload ? (
          <PressableSurface
            onPress={() => onRetryFastDownload(board)}
            disabled={offlineControlsDisabled}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('mobile.offline.retryFastDownloadAria', { name: board.name })}
            accessibilityState={{ disabled: offlineControlsDisabled }}
            style={({ pressed }) => [
              styles.retryFastDownload,
              pressed && styles.pressed,
              offlineControlsDisabled && styles.controlDisabled,
            ]}
          >
            <Text variant="caption1" color={brandColors.primary}>
              {t('mobile.offline.retryFastDownload')}
            </Text>
          </PressableSurface>
        ) : null}
      </View>

      {downloadState !== undefined && !board.sprayImport ? (
        <BoardOfflineToggle
          state={downloadState}
          onPress={() => onToggleOffline(board)}
          accessibilityLabel={offlineToggleAria}
          disabled={offlineControlsDisabled}
        />
      ) : null}

      {isActive ? (
        <View style={styles.activeBadge}>
          <Icon name="tick.fill" size={14} color={selection.checkmark} />
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {t('mobile.boardDetail.alreadyActive')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export const BoardManageRow = memo(BoardManageRowComponent);

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: spacing[3],
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[4],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pressed: {
    opacity: 0.5,
  },
  controlDisabled: {
    opacity: opacity.disabled,
  },
  retryFastDownload: {
    alignSelf: 'flex-start',
    paddingVertical: spacing[1],
  },
  thumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: borderRadius.md,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: {
    flex: 1,
    minWidth: 0,
  },
  activeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
});
