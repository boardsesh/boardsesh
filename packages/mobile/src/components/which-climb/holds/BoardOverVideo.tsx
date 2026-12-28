import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector, type GestureType } from 'react-native-gesture-handler';
import Animated, { runOnJS, useSharedValue } from 'react-native-reanimated';
import Svg from 'react-native-svg';
import type { BoardHoldTarget } from '../../../lib/create-board-holds';
import { holdAt, isLinedUp, spotsOf, zoomedFit, type Fit, type LineUp } from '../../../lib/which-climb/board-line-up';
import { storyColors } from '../../story-player/story-palette';
import { useSprayPhotoViewport } from '../../spray-wall/use-spray-photo-viewport';
import { useEditorInput } from './EditorLayer';
import { LineUpHandle } from './LineUpHandle';
import type { MarkLayer } from './mark-layers';
import { Rings } from './Rings';

/** Half a fingertip, in points. */
const REACH = 22;
/** A tap that moves further is a drag. */
const TAP_SLOP = 12;
/** Somebody who aims at a small hold keeps the finger down for a while. */
const LONGEST_TAP_MS = 5000;
/** Rings of the full size touch each other, and cover the wall they have to be compared with. */
const SMALLER = 0.45;
const SHADE = 'rgba(0, 0, 0, 0.6)';

export type HoldStep = 'lineUp' | 'mark';

export type BoardOverVideoProps = {
  step: HoldStep;
  fit: Fit;
  /** How high the frame is when it is 1 wide. */
  frameHeight: number;
  holds: readonly BoardHoldTarget[];
  /** The corners that they tapped so far. The board is there once it has all four. */
  lineUp: LineUp;
  layers: readonly MarkLayer[];
  label: string;
  /** A tap somewhere in the frame, while lining up. */
  onSpot: (x: number, y: number) => void;
  /** A corner went to another spot. */
  onLineUp: (lineUp: LineUp) => void;
  onHold: (holdId: number) => void;
  /** The video. */
  children: ReactNode;
};

/**
 * The holds of a board, drawn where they are in the video. Fingers zoom in on the video and move it, and the board
 * goes along. While lining up, a tap says where a corner of the board is. While marking, it marks a hold.
 */
export function BoardOverVideo({
  step,
  fit,
  frameHeight,
  holds,
  lineUp,
  layers,
  label,
  onSpot,
  onLineUp,
  onHold,
  children,
}: BoardOverVideoProps) {
  const { t } = useTranslation('boards');
  const { covered, canEdit } = useEditorInput(lineUp);
  const isLiningUp = step === 'lineUp' && !covered;
  /** Goes along with the finger on a corner. `lineUp` hears of it when that lets go. */
  const moving = useSharedValue(lineUp);
  useLayoutEffect(() => {
    // Discard any unfinished drag when returning from the scan.
    if (!covered) {
      moving.value = lineUp;
    }
  }, [lineUp, moving, covered]);

  const topLeft = useRef<GestureType | undefined>(undefined);
  const topRight = useRef<GestureType | undefined>(undefined);
  const bottomRight = useRef<GestureType | undefined>(undefined);
  const bottomLeft = useRef<GestureType | undefined>(undefined);
  const handles = useMemo(() => [topLeft, topRight, bottomRight, bottomLeft], []);
  const viewport = useSprayPhotoViewport(fit.width, fit.height, undefined, true, handles);
  const { zoom, panX, panY, viewportGesture, imageTransform, isPinching, pinchRef, resetViewport } = viewport;
  const isThere = isLinedUp(lineUp) && !covered;
  const wasThere = useRef(isThere);
  useEffect(() => {
    // Show the whole alignment after the last tap and on returning from Scan lights.
    if (isThere && !wasThere.current) {
      resetViewport();
    }
    wasThere.current = isThere;
  }, [isThere, resetViewport]);

  const commit = useCallback(
    (next: LineUp) => {
      if (canEdit()) {
        onLineUp(next);
      }
    },
    [canEdit, onLineUp],
  );
  const settle = useCallback(() => {
    'worklet';
    runOnJS(commit)(moving.value);
  }, [moving, commit]);

  const spots = useMemo(() => spotsOf(holds), [holds]);
  const touch = useCallback(
    (screenX: number, screenY: number, zoomedIn: number, movedX: number, movedY: number) => {
      if (!canEdit()) {
        return;
      }
      const { left, top, scale } = zoomedFit(fit, zoomedIn, movedX, movedY);
      const [x, y] = [(screenX - left) / scale, (screenY - top) / scale];
      if (!isLiningUp) {
        const hold = holdAt(moving.get(), holds, spots, { x, y, reach: REACH / scale });
        if (hold !== null) {
          onHold(hold);
        }
      } else if (x >= 0 && x <= 1 && y >= 0 && y <= frameHeight) {
        onSpot(x, y);
      }
    },
    [canEdit, fit, isLiningUp, moving, holds, spots, frameHeight, onHold, onSpot],
  );
  const isTap = useSharedValue(false);
  const gesture = useMemo(
    () =>
      Gesture.Simultaneous(
        viewportGesture,
        Gesture.Tap()
          .maxDistance(TAP_SLOP)
          .maxDuration(LONGEST_TAP_MS)
          .onBegin(() => {
            isTap.value = true;
          })
          .onTouchesDown(({ numberOfTouches }) => {
            // Android calls a quick pinch a tap as well.
            if (numberOfTouches > 1) {
              isTap.value = false;
            }
          })
          .onEnd(({ x, y }, isDone) => {
            if (isDone && isTap.value && !isPinching.value) {
              runOnJS(touch)(x, y, zoom.value, panX.value, panY.value);
            }
          }),
      ),
    [viewportGesture, touch, isTap, isPinching, zoom, panX, panY],
  );

  const labels = [
    t('sprayWizard.anchors.cornerTopLeft'),
    t('sprayWizard.anchors.cornerTopRight'),
    t('sprayWizard.anchors.cornerBottomRight'),
    t('sprayWizard.anchors.cornerBottomLeft'),
  ];
  const dots = useMemo(() => spots.map((entry, at) => (at % 3 === 2 ? entry * SMALLER : entry)), [spots]);
  const { width, height } = fit;
  const followed = { lineUp: moving, fit, zoom, panX, panY };
  return (
    <GestureDetector gesture={gesture}>
      <View style={[styles.stage, { width, height }]} collapsable={false} testID="board-over-video">
        <Animated.View
          style={[StyleSheet.absoluteFill, imageTransform]}
          pointerEvents="none"
          accessible
          accessibilityRole="image"
          accessibilityLabel={label}
        >
          {children}
        </Animated.View>
        <Svg pointerEvents="none" width={width} height={height} style={StyleSheet.absoluteFill}>
          {/* White on black shows on any wall. While marking, the light of a hold is what has to stand out. */}
          <Rings {...followed} spots={dots} color={SHADE} lineWidth={3} opacity={isLiningUp ? 1 : 0.4} />
          <Rings
            {...followed}
            spots={dots}
            color={storyColors.progress}
            lineWidth={1.25}
            opacity={isLiningUp ? 1 : 0.5}
          />
          {isLiningUp
            ? null
            : layers.map(({ key, color, isExcluded, spots: marked }) => (
                <Fragment key={key}>
                  <Rings {...followed} spots={marked} color={SHADE} lineWidth={7} />
                  <Rings
                    {...followed}
                    spots={marked}
                    color={color}
                    lineWidth={4}
                    fill={isExcluded ? SHADE : undefined}
                  />
                </Fragment>
              ))}
        </Svg>
        {isLiningUp
          ? handles.map((gestureRef, index) => (
              <LineUpHandle
                key={labels[index]}
                index={index}
                label={labels[index]}
                lineUp={moving}
                fit={fit}
                frameHeight={frameHeight}
                isThere={index < lineUp.frame.length}
                zoom={zoom}
                panX={panX}
                panY={panY}
                gestureRef={gestureRef}
                pinchRef={pinchRef}
                isPinching={isPinching}
                settle={settle}
              />
            ))
          : null}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({ stage: { overflow: 'hidden' } });
