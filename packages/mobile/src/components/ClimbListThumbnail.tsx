import type { BoardRenderStyle } from '../lib/board-render-style';
import React, { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import { PixelRatio, View, StyleSheet, type ColorValue } from 'react-native';
import type { BoardName } from '@boardsesh/shared-schema';
import { getBoardImageMirrored } from '../lib/board-image-mirroring';
import { useNativeClimbRender } from '../hooks/use-native-climb-render';
import { isBoardArtInMemory, warmBoardArtMemory } from '../lib/board-render/warm-board-art-memory';
import { useTheme } from '../providers/theme-provider';
import { borderRadius } from '../theme/tokens';
import { LayeredClimbImage } from './LayeredClimbImage';
import {
  climbListThumbnailRenderWidth,
  sizedThumbnailRenderWidth,
  useClimbListThumbnailSize,
} from './climb-list-thumbnail-metrics';
import type { ReadyBoardArtSource } from '../lib/board-render/ready-board-art';

type ClimbListThumbnailPrewarmProps = {
  frames: string;
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: string;
};

/**
 * Renders a list thumbnail's holds overlay before its row exists, and decodes it
 * into expo-image's memory cache. Draws nothing.
 *
 * A row that mounts onto a climb nobody has rendered yet shows the bare board
 * until the native render, the PNG decode and a cross-fade have all finished —
 * the "board first, holds flash in later" a fast scroll is full of. The climbs
 * list mounts one of these for each loaded climb just outside the viewport, so
 * by the time the row arrives the overlay is an index hit and a memory-cache
 * hit, and it paints with the board.
 *
 * `prefetch` puts the render at the scheduler's idle-only rank: it never takes a
 * slot from a thumbnail somebody can already see.
 */
export const ClimbListThumbnailPrewarm = React.memo(function ClimbListThumbnailPrewarm({
  frames,
  boardName,
  layoutId,
  sizeId,
  setIds,
}: ClimbListThumbnailPrewarmProps) {
  const { width: cellWidth } = useClimbListThumbnailSize();
  const { overlayUri } = useNativeClimbRender({
    frames,
    boardName,
    layoutId,
    sizeId,
    setIds,
    // Must match ClimbListThumbnail's call exactly, or this warms a PNG no row
    // ever looks up.
    filledStyle: true,
    renderWidth: climbListThumbnailRenderWidth(cellWidth, PixelRatio.get()),
    prefetch: true,
  });
  useEffect(() => {
    // Rows just above the viewport were on screen a moment ago and are usually
    // still decoded; nothing to ask for then.
    if (overlayUri && !isBoardArtInMemory(overlayUri)) {
      warmBoardArtMemory([overlayUri]);
    }
  }, [overlayUri]);
  return null;
});

type ClimbListThumbnailProps = {
  climbUuid?: string;
  readyBoardArtRef?: MutableRefObject<ReadyBoardArtSource | null>;
  frames: string;
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: string;
  mirrored?: boolean;
  /**
   * Override the list cell. The session feed hero passes a larger size
   * (84×104); ClimbListRow omits it and takes the list's cell
   * (`useClimbListThumbnailSize`: 76×96, or 88×112 in two columns). The
   * internal render width scales with `width` so the enlarged cell stays crisp.
   */
  size?: { width: number; height: number };
  onArtDisplayed?: () => void;
  renderStyleOverride?: BoardRenderStyle;
  onArtError?: (error: unknown) => void;
  /** Overrides the cell's corner radius (a playlist cover's render sits flush against its spine: 0). */
  cornerRadius?: number;
  /**
   * What fills the cell until the holds have painted. Defaults to the system
   * fill; a playlist cover passes its own ground so the cover never flashes grey.
   */
  placeholderColor?: ColorValue;
  /**
   * Overrides the overlay width a sized cell renders at. A playlist cover asks
   * for the list's width (`LIST_RENDER_WIDTH_FLOOR`) so it shares the climb
   * list's cached render instead of drawing one of its own.
   */
  renderWidth?: number;
  /**
   * `false`: draw a spray wall only from what the phone already holds, never
   * asking the loader for it. A playlist cover passes `false`.
   */
  loadSprayWall?: boolean;
  /**
   * Caps the render's veil (the wash that darkens the wall between the lit
   * holds). A playlist cover passes 0, so its gradient shows between the holds;
   * the list and the player leave it unset.
   */
  maxVeilOpacity?: number;
  /**
   * The board photo's opacity under the lit holds. A playlist cover passes 0.4,
   * so the unlit holds recede and the climb stands out; unset elsewhere.
   */
  backgroundOpacity?: number;
  /**
   * The player's render instead of the list's: thin rings on the full board photo, at the board's own
   * size. For a picture of the board that fills a screen. `renderWidth` does nothing then.
   */
  isFullSize?: boolean;
};

/**
 * Layered climb thumbnail for the list view. Wraps the shared
 * LayeredClimbImage stack in the list's portrait cell (override via `size`)
 * with rounded corners, using the filled hold style so the lit climb reads as
 * solid dots against the board photo at this small size.
 *
 * Mirror with the same physical placements as the player so the thumbnail
 * can cover the full board while its overlay loads.
 */
const ClimbListThumbnail = React.memo(function ClimbListThumbnail({
  climbUuid,
  readyBoardArtRef,
  frames,
  boardName,
  layoutId,
  sizeId,
  setIds,
  mirrored: requestedMirrored,
  size,
  onArtDisplayed,
  renderStyleOverride,
  onArtError,
  cornerRadius,
  placeholderColor,
  renderWidth,
  loadSprayWall,
  maxVeilOpacity,
  backgroundOpacity,
  isFullSize = false,
}: ClimbListThumbnailProps) {
  const mirrored = getBoardImageMirrored(boardName, requestedMirrored);
  const { systemColors } = useTheme();
  const listCell = useClimbListThumbnailSize();
  const cell = size ?? listCell;
  const cellRenderWidth =
    renderWidth ??
    (size ? sizedThumbnailRenderWidth(size.width) : climbListThumbnailRenderWidth(listCell.width, PixelRatio.get()));
  const {
    overlayUri,
    overlayLoadKey,
    overlayImmediate,
    overlayUnavailable,
    onOverlayLoad,
    onOverlayError,
    backgroundPaths,
    missingBackgroundCount,
    backgroundsLoading,
    backgroundBaseColor,
    artworkIdentity,
    getReadyBoardArtSnapshot,
    mirrorHoldIds,
  } = useNativeClimbRender({
    mirrored,
    frames,
    boardName,
    layoutId,
    sizeId,
    setIds,
    filledStyle: !isFullSize,
    renderStyleOverride,
    loadSprayWall,
    maxVeilOpacity,
    renderWidth: isFullSize ? undefined : cellRenderWidth,
  });

  useEffect(() => {
    if (missingBackgroundCount > 0 && !backgroundsLoading) {
      onArtError?.(new Error('Board background artwork unavailable'));
    } else if (frames.length > 0 && overlayUnavailable) {
      onArtError?.(new Error('Climb hold overlay unavailable'));
    }
  }, [missingBackgroundCount, backgroundsLoading, overlayUnavailable, frames, onArtError]);

  // Rendered when the row took this climb (a revisit, or a row the list warmed
  // ahead of the scroll) is not enough on its own: on a hard flick the row can
  // mount before the warm-up's decode has finished, and the view then shows the
  // bare board for the frames its own decode takes.
  const overlayPaintsWithBoard = overlayImmediate && isBoardArtInMemory(overlayUri);
  const displayIdentity = JSON.stringify([
    climbUuid,
    artworkIdentity,
    mirrored,
    overlayUri,
    overlayLoadKey,
    backgroundPaths,
    backgroundsLoading,
    missingBackgroundCount,
    overlayUnavailable,
  ]);
  const displayedRef = useRef<{ identity: string; loadKey: string | null; notified: boolean }>({
    identity: displayIdentity,
    loadKey: null,
    notified: false,
  });
  if (displayedRef.current.identity !== displayIdentity) {
    displayedRef.current = { identity: displayIdentity, loadKey: null, notified: false };
  }
  const artworkAvailable =
    !backgroundsLoading &&
    missingBackgroundCount === 0 &&
    backgroundPaths.length > 0 &&
    (frames.length === 0 || (!!overlayUri && !overlayUnavailable));
  // Layer display events alone can describe an empty or partial stack. Only
  // the strict readiness signal confirms that all required layers painted.
  const handleArtReadinessChange = useCallback(
    (ready: boolean) => {
      const displayed = displayedRef.current;
      if (!ready || !artworkAvailable || displayed.identity !== displayIdentity || displayed.notified) {
        return;
      }
      displayed.notified = true;
      onArtDisplayed?.();
    },
    [artworkAvailable, displayIdentity, onArtDisplayed],
  );
  if (readyBoardArtRef) {
    readyBoardArtRef.current = {
      read: () => {
        if (!climbUuid || !artworkAvailable || displayedRef.current.identity !== displayIdentity) {
          return undefined;
        }
        return getReadyBoardArtSnapshot(climbUuid, mirrored ?? false, displayedRef.current.loadKey);
      },
    };
  }

  return (
    <View style={[styles.container, cell, cornerRadius !== undefined && { borderRadius: cornerRadius }]}>
      <LayeredClimbImage
        onArtError={onArtError}
        onArtReadinessChange={handleArtReadinessChange}
        overlayRequired={frames.length > 0}
        overlayUri={overlayUri}
        overlayLoadKey={overlayLoadKey}
        displayIdentity={displayIdentity}
        onArtDisplayed={(loadKey) => {
          if (displayedRef.current.identity === displayIdentity) {
            displayedRef.current.loadKey = loadKey;
          }
        }}
        onOverlayLoad={onOverlayLoad}
        onOverlayError={onOverlayError}
        backgroundPaths={backgroundPaths}
        backgroundOpacity={backgroundOpacity}
        baseColor={backgroundBaseColor}
        missingBackgroundCount={missingBackgroundCount}
        mirrored={mirrored && !mirrorHoldIds}
        recyclingKey={frames}
        // Rendered AND decoded: it is on the layer the frame the row mounts, so a
        // cross-fade from nothing would only put the bare board on screen.
        suppressOverlayTransition={overlayPaintsWithBoard}
        // Anything else — not rendered yet, or rendered but still to be decoded —
        // holds the whole thumbnail back until its holds have painted. Never for
        // an overlay that is not coming.
        revealWithOverlay={
          frames.length > 0 && !overlayPaintsWithBoard && !overlayUnavailable ? 'each-climb' : undefined
        }
        revealPlaceholderColor={placeholderColor ?? systemColors.fill}
      />
    </View>
  );
});

export { ClimbListThumbnail };

const styles = StyleSheet.create({
  // Sized at the call site: the caller's `size`, or the list's cell.
  container: {
    borderRadius: borderRadius.md,
    overflow: 'hidden',
  },
});
