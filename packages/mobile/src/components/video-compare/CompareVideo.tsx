import { memo } from 'react';
import { StyleSheet, type AccessibilityActionEvent, type AccessibilityActionInfo } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import type { VideoPlayer } from 'expo-video';
import type { GhostPlacement } from '@boardsesh/video-compare';
import type { VideoCrop } from '../../lib/video-compare/comparison';
import { PlainVideo } from './PlainVideo';
import { fillFrame, fitInside, type Rect } from './stage-layout';
import { useCropGesture } from './use-crop-gesture';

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
  const { shown, gesture } = useCropGesture({ frame, aspect, isEnabled: fills, crop, onCrop });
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
          <PlainVideo player={player} style={flipped ? styles.flipped : null} />
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  frame: { position: 'absolute', overflow: 'hidden' },
  video: { position: 'absolute' },
  flipped: { transform: [{ scaleX: -1 }] },
});
