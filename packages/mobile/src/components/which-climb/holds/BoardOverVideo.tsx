import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector, type GestureType } from 'react-native-gesture-handler';
import Animated, { runOnJS, useSharedValue } from 'react-native-reanimated';
import Svg from 'react-native-svg';
import type { BoardHoldTarget } from '../../../lib/create-board-holds';
import {
  holdAt,
  reseat,
  zoomedFit,
  type Fit,
  type LineUp,
  type LineUpRoom,
} from '../../../lib/which-climb/board-line-up';
import { storyColors } from '../../story-player/story-palette';
import { useSprayPhotoViewport } from '../../spray-wall/use-spray-photo-viewport';
import { LineUpHandle } from './LineUpHandle';
import type { MarkLayer } from './mark-layers';
import { Rings } from './Rings';
import { useLineUpGesture } from './use-line-up-gesture';

/** Half a fingertip, in points. */
const REACH = 22;
/** A tap that moves further is a drag. */
const TAP_SLOP = 12;
/** Rings of the full size touch each other, and cover the wall they have to be compared with. */
const SMALLER = 0.45;
const SHADE = 'rgba(0, 0, 0, 0.6)';

export type HoldStep = 'lineUp' | 'mark';

export type BoardOverVideoProps = {
  step: HoldStep;
  fit: Fit;
  holds: readonly BoardHoldTarget[];
  room: LineUpRoom;
  /** Where the board is when this opens, or when another board takes its place. */
  opening: LineUp;
  layers: readonly MarkLayer[];
  label: string;
  onLinedUp: (lineUp: LineUp) => void;
  onHold: (holdId: number) => void;
  /** The video. */
  children: ReactNode;
};

/**
 * The holds of a board, drawn where they are in the video. While lining up, fingers move the board and the video
 * stays put. While marking it is the other way round: fingers zoom in on the video, the board goes along, and a tap
 * marks a hold.
 */
export function BoardOverVideo({
  step,
  fit,
  holds,
  room,
  opening,
  layers,
  label,
  onLinedUp,
  onHold,
  children,
}: BoardOverVideoProps) {
  const { t } = useTranslation('boards');
  const isLiningUp = step === 'lineUp';
  const lineUp = useSharedValue(opening);
  const shown = useRef(opening);
  useLayoutEffect(() => {
    if (shown.current !== opening) {
      shown.current = opening;
      lineUp.value = opening;
    }
  }, [opening, lineUp]);

  const viewport = useSprayPhotoViewport(fit.width, fit.height);
  const { zoom, panX, panY, viewportGesture, imageTransform, isPinching, resetViewport } = viewport;
  useEffect(() => {
    // The handles are for the whole picture.
    if (isLiningUp) {
      resetViewport();
    }
  }, [isLiningUp, resetViewport]);

  const settle = useCallback(() => {
    'worklet';
    lineUp.value = reseat(lineUp.value, room);
    runOnJS(onLinedUp)(lineUp.value);
  }, [lineUp, room, onLinedUp]);
  const topLeft = useRef<GestureType | undefined>(undefined);
  const topRight = useRef<GestureType | undefined>(undefined);
  const bottomRight = useRef<GestureType | undefined>(undefined);
  const bottomLeft = useRef<GestureType | undefined>(undefined);
  const handles = useMemo(() => [topLeft, topRight, bottomRight, bottomLeft], []);
  const lineUpGesture = useLineUpGesture(lineUp, fit, room.frameHeight, handles, settle);

  const mark = useCallback(
    (x: number, y: number, zoomedIn: number, movedX: number, movedY: number) => {
      const { left, top, scale } = zoomedFit(fit, zoomedIn, movedX, movedY);
      const touched = { x: (x - left) / scale, y: (y - top) / scale, reach: REACH / scale };
      const hold = holdAt(lineUp.get(), holds, room.spots, touched);
      if (hold !== null) {
        onHold(hold);
      }
    },
    [fit, lineUp, holds, room, onHold],
  );
  const isTap = useSharedValue(false);
  const markGesture = useMemo(
    () =>
      Gesture.Simultaneous(
        viewportGesture,
        Gesture.Tap()
          .maxDistance(TAP_SLOP)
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
              runOnJS(mark)(x, y, zoom.value, panX.value, panY.value);
            }
          }),
      ),
    [viewportGesture, mark, isTap, isPinching, zoom, panX, panY],
  );

  const labels = [
    t('sprayWizard.anchors.cornerTopLeft'),
    t('sprayWizard.anchors.cornerTopRight'),
    t('sprayWizard.anchors.cornerBottomRight'),
    t('sprayWizard.anchors.cornerBottomLeft'),
  ];
  const { spots } = room;
  const dots = useMemo(() => spots.map((entry, at) => (at % 3 === 2 ? entry * SMALLER : entry)), [spots]);
  const { width, height } = fit;
  const followed = { lineUp, fit, zoom, panX, panY };
  return (
    <GestureDetector gesture={isLiningUp ? lineUpGesture : markGesture}>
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
                lineUp={lineUp}
                fit={fit}
                gestureRef={gestureRef}
                settle={settle}
              />
            ))
          : null}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({ stage: { overflow: 'hidden' } });
