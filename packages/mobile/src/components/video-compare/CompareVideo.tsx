import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, type AccessibilityActionEvent, type AccessibilityActionInfo } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { VideoView, type VideoPlayer } from 'expo-video';
import type { GhostPlacement } from '@boardsesh/video-compare';
import type { VideoCrop } from '../../lib/video-compare/comparison';
import { cropAfter, fillFrame, fitInside, type Rect } from './stage-layout';

/** Laid over the other video: where it sits, and how strongly it shows. */
export type GhostLook = { placement: SharedValue<GhostPlacement>; strength: SharedValue<number> };

type CompareVideoProps = {
  player: VideoPlayer;
  frame: Rect;
  aspect: number;
  flipped: boolean;
  /** Fill the frame around the crop, which can be dragged and pinched. Otherwise the whole video shows. */
  fills: boolean;
  crop: VideoCrop;
  onCrop: (crop: VideoCrop) => void;
  ghost?: GhostLook | null;
  accessibilityLabel: string;
  actions?: AccessibilityActionInfo[];
  onAction?: (event: AccessibilityActionEvent) => void;
};

/**
 * One video on the stage. It stays mounted while the layout around it changes,
 * so switching between Split and Ghost never reloads a player.
 */
export const CompareVideo = memo(function CompareVideo({
  player,
  frame,
  aspect,
  flipped,
  fills,
  crop,
  onCrop,
  ghost = null,
  accessibilityLabel,
  actions,
  onAction,
}: CompareVideoProps) {
  const shown = useSharedValue(crop);
  const start = useSharedValue(crop);
  const pinch = useSharedValue(1);
  const moved = useSharedValue({ x: 0, y: 0 });

  // A crop that did not come from these fingers, such as after a flip.
  const own = useRef(crop);
  useEffect(() => {
    if (crop !== own.current) {
      own.current = crop;
      shown.value = crop;
    }
  }, [crop, shown]);
  const keep = useCallback(
    (next: VideoCrop) => {
      own.current = next;
      onCrop(next);
    },
    [onCrop],
  );

  const gesture = useMemo(() => {
    const begin = () => {
      'worklet';
      start.value = shown.value;
      pinch.value = 1;
      moved.value = { x: 0, y: 0 };
    };
    const apply = () => {
      'worklet';
      shown.value = cropAfter(frame, aspect, start.value, moved.value, pinch.value);
    };
    const save = () => {
      'worklet';
      runOnJS(keep)(shown.value);
    };
    // Every touch begins the pan, also the first finger of a pinch, so it takes the starting point for both.
    const pan = Gesture.Pan()
      .enabled(fills)
      .averageTouches(true)
      .onBegin(begin)
      .onUpdate((event) => {
        moved.value = { x: event.translationX, y: event.translationY };
        apply();
      })
      .onEnd(save);
    const zoom = Gesture.Pinch()
      .enabled(fills)
      .onUpdate((event) => {
        pinch.value = event.scale;
        apply();
      })
      .onEnd(save);
    return Gesture.Simultaneous(pan, zoom);
  }, [frame, aspect, fills, keep, shown, start, pinch, moved]);

  const videoStyle = useAnimatedStyle(() => {
    const rect = fills ? fillFrame(frame, aspect, shown.value) : fitInside(frame, aspect);
    const placement = ghost?.placement.value;
    return {
      ...rect,
      opacity: ghost ? ghost.strength.value : 1,
      transform: placement
        ? [
            { translateX: placement.x * frame.width },
            { translateY: placement.y * frame.height },
            { scale: placement.scale },
            { rotate: `${placement.turn}deg` },
          ]
        : [],
    };
  });

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        style={[styles.frame, frame]}
        accessible
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
        accessibilityActions={actions}
        onAccessibilityAction={onAction}
        pointerEvents={ghost ? 'none' : 'auto'}
      >
        <Animated.View
          style={[styles.video, videoStyle]}
          // Android fades every layer by itself, so the player's black backing would hide the video underneath.
          // Always on: it costs nothing at full strength, and Android ignores a change until the next redraw.
          needsOffscreenAlphaCompositing
        >
          <VideoView
            player={player}
            style={[styles.fill, flipped ? styles.flipped : null]}
            contentFit="contain"
            nativeControls={false}
            // Android can only fade, move and flip a video drawn into a texture.
            surfaceType="textureView"
            // iOS would put its Live Text button on every paused video.
            allowsVideoFrameAnalysis={false}
          />
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  frame: { position: 'absolute', overflow: 'hidden' },
  video: { position: 'absolute' },
  fill: { width: '100%', height: '100%' },
  flipped: { transform: [{ scaleX: -1 }] },
});
