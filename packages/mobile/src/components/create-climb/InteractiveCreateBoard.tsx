import type { WindowAnchorPoint } from '../navigation/AnchoredPopover.types';
import React, {
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  type ComponentType,
  type ReactNode,
  type RefObject,
} from 'react';
import { View, StyleSheet, PixelRatio, type ViewStyle } from 'react-native';
import Animated, { useDerivedValue } from 'react-native-reanimated';
import { GestureDetector, GestureHandlerRootView, type GestureType } from 'react-native-gesture-handler';
import type { BoardName, LitUpHoldsMap } from '@boardsesh/shared-schema';
import { BoardImageNative } from '../BoardImageNative';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import { ResetZoomButton } from '../board-controls/ResetZoomButton';
import { useZoomPanGesture } from '../play-drawer/use-zoom-pan-gesture';
import type { ZoomViewport } from '../play-drawer/zoom-viewport-clamp';
import { spacing } from '../../theme/tokens';
import { EDITING_VEIL_OPACITY } from '../../lib/board-render-settings';
import type { BoardHoldTarget } from '../../lib/create-board-holds';
import { PaintedHoldsLayer } from './PaintedHoldsLayer';
import { buildHoldHitTargets } from './holdLayout';
import { useRestHoldTapGesture } from './use-rest-hold-tap-gesture';
import { useZoomedHoldTapGesture, PAN_ACTIVATION_OFFSET } from './use-zoomed-hold-tap-gesture';

/** Imperative handle on the board's zoom, mirroring `FilterBoardControls`. */
export type CreateBoardControls = {
  resetZoom: () => void;
};

type InteractiveCreateBoardProps = {
  /**
   * The active frame as an absolute Aurora frames string. The renderer draws the
   * painted holds from this — the same drawing the play view uses — so it changes
   * on every paint.
   */
  frames: string;
  onArtReadinessChange?: (readiness: BoardArtReadiness) => void;
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: string;
  boardWidth: number;
  boardHeight: number;
  holdTargets: BoardHoldTarget[];
  litUpHoldsMap: LitUpHoldsMap;
  onPaint: (holdId: number) => void;
  onLongPressHold: (holdId: number, anchor?: WindowAnchorPoint) => void;
  mirrored?: boolean;
  /** Exact on-screen board size, computed by the drawer up front so the board
   *  renders immediately (no onLayout round-trip while the modal animates in). */
  renderWidth: number;
  renderHeight: number;
  /** Full editing-card clip; the fitted board keeps its resting size inside it. */
  viewport?: ZoomViewport;
  /** Optional overlay (e.g. heatmap) drawn between the board photo and the holds. */
  overlay?: ReactNode;
  /** Lets the drawer reset the zoom — both from its own chrome and on frame change. */
  controlRef?: RefObject<CreateBoardControls | null>;
  /** RNGH ref to the surrounding scroll (CreateDrawer's own RNGH `ScrollView`,
   *  not a plain RN one, specifically so this relation is possible). Declares the pinch
   *  simultaneous with it so a 2-finger pinch with any vertical component
   *  isn't cancelled by the scroll's own touch interception, and makes that
   *  scroll wait on the zoomed-only pan so a 1-finger drag while zoomed pans
   *  the board instead of scrolling the editor. Mirrors PlayDrawer's
   *  scrollRef — see the import comment at the top of CreateDrawer.tsx. */
  scrollRef?: RefObject<ComponentType | undefined | null>;
  /**
   * Holds a remixed climb lost, drawn as grey rings by the `overlay`, as tap
   * targets in the same photo pixels as `holdTargets`. A lost hold's id can
   * never be a live hold's id, so the two sets share one hit list and the
   * nearest centre still decides; a hit on a ring goes to `onGhostPress`
   * instead of painting.
   */
  ghostTargets?: readonly BoardHoldTarget[];
  onGhostPress?: (lostHoldId: number) => void;
};

const NO_GHOST_TARGETS: readonly BoardHoldTarget[] = [];

/**
 * The no-SVG interactive board editor. The board and its painted holds come from
 * the same renderer the play view uses (BoardImageNative, fed the active frame),
 * so a climb looks the same while you build it as it will once it is saved — it
 * mirrors the climber's own Aura settings exactly (mark style, glow, fill) rather
 * than the small-surface `filledStyle`/thumbnail treatment, with one deliberate
 * exception: the veil is off here — the glow lands on an unwashed wall, so the
 * unlit holds you still have to find and tap stay readable. The at-rest tap
 * surface is one full-bleed View placed INSIDE the zoom-transformed
 * Animated.View, so RNGH hands the gesture board-local coordinates with zero
 * manual coordinate math, and `useRestHoldTapGesture` resolves them to the
 * nearest hold centre.
 * PaintedHoldsLayer survives as the fallback for a build with no native renderer,
 * where no overlay ever arrives.
 *
 * Sized by the drawer (renderWidth/renderHeight) so it paints on the first frame.
 * Gesture model mirrors the Play Drawer's board: pinch is always live, but the
 * 1-finger zoom-pan only mounts while zoomed (a conditional overlay) so idle
 * vertical drags fall through to the editor's ScrollView and scroll it instead
 * of being eaten here.
 *
 * Wrapped in its own GestureHandlerRootView: the editor used to live in an
 * `@expo/ui` bottom sheet, which on Android hosts its content in a separate
 * Compose surface the app's root-level GestureHandlerRootView doesn't cover, and
 * no hold could be painted (#4320). It is a modal route now, but the nested root
 * is harmless and keeps the board working wherever it is hosted. RNGH's own docs call out nesting a root per-Modal for exactly
 * this reason; iOS isn't affected since its modal presentation doesn't split the
 * touch-dispatch tree the same way.
 */
export const InteractiveCreateBoard = React.memo(function InteractiveCreateBoard({
  frames,
  onArtReadinessChange,
  boardName,
  layoutId,
  sizeId,
  setIds,
  boardWidth,
  boardHeight,
  holdTargets,
  litUpHoldsMap,
  onPaint,
  onLongPressHold,
  mirrored = false,
  renderWidth,
  renderHeight,
  viewport,
  overlay,
  controlRef,
  scrollRef,
  ghostTargets = NO_GHOST_TARGETS,
  onGhostPress,
}: InteractiveCreateBoardProps) {
  // Shared with both tap overlays so they mark themselves simultaneous with the
  // pinch — otherwise a finger resting on the overlay claims the pointer and
  // pinch-to-zoom stalls on Android.
  const pinchRef = useRef<GestureType | undefined>(undefined);
  const {
    pinchGesture,
    zoomPanGesture,
    isZoomed,
    isPinchingSV,
    scaleSV,
    translateXSV,
    translateYSV,
    containerWidthSV,
    containerHeightSV,
    viewportOffsetXSV,
    viewportOffsetYSV,
    resetZoom,
    animatedZoomStyle,
  } = useZoomPanGesture({
    enabled: true,
    containerWidth: renderWidth,
    containerHeight: renderHeight,
    panActivationOffset: PAN_ACTIVATION_OFFSET,
    pinchRef,
    scrollRef,
    viewport,
  });

  // The zoomed overlay covers the viewport, so its screen coordinates include
  // the resting board's offset. Fold that into the inverse-transform inputs,
  // exactly as InteractiveFilterBoard does for its full-size editing stage.
  const viewportTranslateX = useDerivedValue(() => translateXSV.value + (viewportOffsetXSV?.value ?? 0));
  const viewportTranslateY = useDerivedValue(() => translateYSV.value + (viewportOffsetYSV?.value ?? 0));

  // Rasterize the holds overlay at the size it is actually displayed, not the
  // board's native ~1080px. Clamped to board width inside useNativeClimbRender
  // (never upscales), so on a 3x phone this is a no-op and on 2x devices it is a
  // real saving — which matters here, where every paint tap mints a new PNG.
  const overlayRenderWidth = useMemo(() => Math.round(renderWidth * PixelRatio.get()), [renderWidth]);

  useImperativeHandle(controlRef, () => ({ resetZoom }), [resetZoom]);

  const holdById = useMemo(() => {
    const map = new Map<number, BoardHoldTarget>();
    for (const hold of holdTargets) {
      map.set(hold.id, hold);
    }
    return map;
  }, [holdTargets]);

  // Hit circles both tap overlays resolve a point against, so the two zoom
  // levels agree on which hold a touch belongs to. Rings go FIRST: the nearest
  // centre wins and a tie keeps the earlier target, and a ring often sits right
  // under the live hold that replaced it (a resize or a traced outline keeps
  // the centre). The tap takes the ring away, and the next one paints the hold.
  const hitTargets = useMemo(
    () =>
      buildHoldHitTargets(
        ghostTargets.length > 0 ? [...ghostTargets, ...holdTargets] : holdTargets,
        boardWidth,
        boardHeight,
        renderWidth,
        renderHeight,
        mirrored,
      ),
    [holdTargets, ghostTargets, boardWidth, boardHeight, renderWidth, renderHeight, mirrored],
  );

  // A tap or long-press that resolved to a ring dismisses it; anything else
  // paints (or opens the role sheet) as before.
  const ghostIds = useMemo(() => new Set(ghostTargets.map((target) => target.id)), [ghostTargets]);
  const handleTap = useCallback(
    (holdId: number) => {
      if (onGhostPress && ghostIds.has(holdId)) {
        onGhostPress(holdId);
      } else {
        onPaint(holdId);
      }
    },
    [ghostIds, onGhostPress, onPaint],
  );
  const handleLongPress = useCallback(
    (holdId: number, anchor?: WindowAnchorPoint) => {
      if (onGhostPress && ghostIds.has(holdId)) {
        onGhostPress(holdId);
      } else if (anchor) {
        onLongPressHold(holdId, anchor);
      } else {
        onLongPressHold(holdId);
      }
    },
    [ghostIds, onGhostPress, onLongPressHold],
  );

  // At rest the same circles feed a single full-bleed overlay, so a tap goes to
  // the NEAREST hold instead of whichever inflated per-hold square happened to
  // render last (#4496).
  const restGesture = useRestHoldTapGesture({
    hitTargets,
    onTap: handleTap,
    onLongPress: handleLongPress,
    pinchRef,
    isPinchingSV,
  });

  const overlayGesture = useZoomedHoldTapGesture({
    zoomPanGesture,
    scaleSV,
    translateXSV: viewport ? viewportTranslateX : translateXSV,
    translateYSV: viewport ? viewportTranslateY : translateYSV,
    containerWidthSV,
    containerHeightSV,
    hitTargets,
    onTap: handleTap,
    onLongPress: handleLongPress,
    pinchRef,
    isPinchingSV,
  });

  // Only ever mounted on a build with no native renderer, but memoized anyway:
  // a fresh element every render would defeat BoardImageNative's React.memo and
  // re-render the board on every zoom tick.
  const paintedHoldsFallback = useMemo(
    () => (
      <PaintedHoldsLayer
        litUpHoldsMap={litUpHoldsMap}
        holdById={holdById}
        boardWidth={boardWidth}
        boardHeight={boardHeight}
        measuredWidth={renderWidth}
        mirrored={mirrored}
      />
    ),
    [litUpHoldsMap, holdById, boardWidth, boardHeight, renderWidth, mirrored],
  );

  // Whatever the caller draws on the board (the heatmap) goes UNDER the
  // rendered holds, so it never covers a lit hold's fill and role glyph.
  // Memoized for the same reason as the fallback: a fresh element per render
  // would defeat BoardImageNative's React.memo on every zoom tick.
  const underOverlay = useMemo(
    () =>
      overlay ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {overlay}
        </View>
      ) : null,
    [overlay],
  );

  const boardBoxStyle: ViewStyle | null = viewport
    ? {
        position: 'absolute',
        left: viewport.offsetX,
        top: viewport.offsetY,
        width: renderWidth,
        height: renderHeight,
      }
    : null;

  return (
    <GestureHandlerRootView style={styles.root}>
      <GestureDetector gesture={pinchGesture}>
        <View
          testID="create-board-viewport"
          style={[styles.clip, { width: viewport?.width ?? renderWidth, height: viewport?.height ?? renderHeight }]}
        >
          <Animated.View testID="create-board-render-box" style={[boardBoxStyle ?? styles.board, animatedZoomStyle]}>
            <BoardImageNative
              editorSurface
              onArtReadinessChange={onArtReadinessChange}
              frames={frames}
              boardName={boardName}
              layoutId={layoutId}
              sizeId={sizeId}
              setIds={setIds}
              boardWidth={boardWidth}
              boardHeight={boardHeight}
              mirrored={mirrored}
              renderWidth={overlayRenderWidth}
              backgroundVariant="full"
              maxVeilOpacity={EDITING_VEIL_OPACITY}
              retainPreviousOverlay
              underOverlay={underOverlay}
              emptyOverlayFallback={paintedHoldsFallback}
              showGridLabels
            />

            {/* At-rest tap overlay: one full-bleed detector inside the (identity)
                zoom transform, so its local x/y are already board-local px. It
                replaces the per-hold detectors the board used to mount, whose
                overlapping inflated squares resolved by z-order rather than by
                distance (#4496). Race(longPress, tap) with a small movement
                budget on both legs, so a drag still reaches the CreateDrawer's
                scroll instead of becoming a whole-board long-press. */}
            {!isZoomed && restGesture ? (
              <GestureDetector gesture={restGesture}>
                <View collapsable={false} style={StyleSheet.absoluteFill} />
              </GestureDetector>
            ) : null}
          </Animated.View>

          {/* Pan-while-zoomed overlay: only mounted when zoomed so it doesn't
              claim 1-finger touches at rest (which would block the drawer's
              scroll/close). 2-finger pinches fall through via maxPointers(1).
              It replaces the at-rest overlay above, so its gesture also resolves
              taps/long-presses to holds (Race with the pan) — without that,
              painting and the role sheet are dead while zoomed (#2687). */}
          {isZoomed ? (
            <GestureDetector gesture={overlayGesture}>
              <View style={StyleSheet.absoluteFill}>
                {/* A CHILD of the pan overlay, not a sibling above it. RNGH
                    offers a touch to the handlers on the touched view and its
                    ANCESTORS, so nesting is what keeps a drag that starts on the
                    button panning the board — and this button sits in the corner
                    the panning thumb rests in. As a sibling it would be a 32dp
                    dead zone for panning. Mounting with the overlay also means
                    it re-introduces itself on every zoom, which is the point of
                    the 3s label. */}
                <ResetZoomButton visible onPress={resetZoom} style={styles.resetZoom} />
              </View>
            </GestureDetector>
          ) : null}
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
});

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  clip: {
    overflow: 'hidden',
  },
  board: {
    width: '100%',
    height: '100%',
  },
  // Bottom-right: nearest the thumb on a sheet, and the corner it already
  // covers while panning. See ResetZoomButton for why it is on the board.
  resetZoom: {
    right: spacing[2],
    bottom: spacing[2],
  },
});
