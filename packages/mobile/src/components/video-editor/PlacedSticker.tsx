import { memo, useCallback, useMemo } from 'react';
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { DESIGN_FRAME, shownDuring, type Sticker, type VideoTrim } from '@boardsesh/video-edit';
import { ADJUST_ACCESSIBILITY_ACTIONS, rowAccessibilityActionsWith } from '../../lib/row-accessibility-actions';
import type { GhostNudge } from '../video-compare/place-ghost';
import type { Size } from '../video-compare/stage-layout';
import { useNudgeNames } from '../video-compare/use-nudge-names';
import type { StickerClimb } from './sticker-climb';
import { perDesignPoint, type LaidSticker, type StickerSizes } from './sticker-geometry';
import { StickerArt } from './StickerArt';
import { useSpokenPlace } from './use-spoken-place';
import { useStickerNames } from './use-sticker-names';

/** A sticker outside its time stays in sight while the video stands still, so it can be found again. */
const OUT_OF_TIME = 0.4;

export type StickerStage = {
  frame: Size;
  laid: SharedValue<readonly LaidSticker[]>;
  sizes: SharedValue<StickerSizes>;
  chosen: SharedValue<string | null>;
  playhead: SharedValue<number>;
};

/** For whoever takes a picture of the screen: a sticker has everything in it, or never will. */
export type StickerSightings = { onStickerShown?: () => void; onStickerFailed?: () => void };

type PlacedStickerProps = {
  sticker: Sticker;
  climb: StickerClimb;
  stage: StickerStage;
  trim: VideoTrim;
  isPlaying: boolean;
  isChosen: boolean;
  onChoose: (id: string) => void;
  /** Gives back where the sticker is now, to be read out. */
  onNudge: (id: string, nudge: GhostNudge) => Sticker | null;
} & StickerSightings;

/** A sticker where it is on the video. Fingers go to the stage. A screen reader gets every step as an action. */
export const PlacedSticker = memo(function PlacedSticker({
  sticker,
  climb,
  stage,
  trim,
  isPlaying,
  isChosen,
  onChoose,
  onNudge,
  onStickerShown,
  onStickerFailed,
}: PlacedStickerProps) {
  const { frame, laid, sizes, playhead } = stage;
  const { id, content } = sticker;
  const { place, show } = content;
  const { nameOf, shows } = useStickerNames();
  const spokenPlace = useSpokenPlace();
  const nudges = useNudgeNames();
  // The board before the video is not on it, and `PlacedCard` shows that one.
  const shown = show === 'before' ? trim : shownDuring(show, trim);
  const perPoint = perDesignPoint(frame);

  const at = useAnimatedStyle(() => {
    const { x, y, scale, turn } = laid.value.find((each) => each.id === id)?.place ?? place;
    return {
      transform: [
        { translateX: x * frame.width },
        { translateY: y * frame.height },
        { rotate: `${turn}deg` },
        { scale: scale * perPoint },
      ],
    };
  });
  const faint = isPlaying ? 0 : OUT_OF_TIME;
  const seen = useAnimatedStyle(() => {
    const isInTime = playhead.value >= shown.startMs && playhead.value <= shown.endMs;
    return { opacity: isInTime ? 1 : faint };
  });
  const measure = useCallback(
    ({ nativeEvent }: LayoutChangeEvent) => {
      const { width, height } = nativeEvent.layout;
      sizes.value = { ...sizes.value, [id]: { width, height } };
    },
    [sizes, id],
  );

  const actions = useMemo(
    () =>
      rowAccessibilityActionsWith(
        ...ADJUST_ACCESSIBILITY_ACTIONS,
        ...Object.entries(nudges).map(([name, label]) => ({ name, label })),
      ),
    [nudges],
  );
  const choose = useCallback(() => onChoose(id), [id, onChoose]);
  const act = useCallback(
    ({ nativeEvent: { actionName } }: AccessibilityActionEvent) => {
      if (actionName === 'activate') {
        choose();
        return;
      }
      const steps: Record<string, GhostNudge> = { increment: 'bigger', decrement: 'smaller' };
      const nudged = onNudge(id, steps[actionName] ?? (actionName as GhostNudge));
      if (nudged) {
        AccessibilityInfo.announceForAccessibility(spokenPlace(nudged.content.place));
      }
    },
    [id, choose, onNudge, spokenPlace],
  );
  const name = nameOf(sticker);
  const value = `${shows[show]}, ${spokenPlace(place)}`;
  // VoiceOver reads a value before a step has changed it, so on iOS the name carries it instead.
  const isIos = Platform.OS === 'ios';
  return (
    <Animated.View style={[styles.middle, at]}>
      <Animated.View
        style={seen}
        onLayout={measure}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={isIos ? `${name}, ${value}` : name}
        accessibilityValue={isIos ? undefined : { text: value }}
        accessibilityState={{ selected: isChosen }}
        accessibilityActions={actions}
        onAccessibilityAction={act}
        onAccessibilityTap={choose}
        testID={`sticker-${id}`}
      >
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <StickerArt sticker={sticker} climb={climb} onShown={onStickerShown} onFailed={onStickerFailed} />
        </View>
      </Animated.View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  // A whole design frame around one spot, with the sticker in its middle. It is moved, turned and sized
  // around that spot, so how large the sticker itself is doesn't matter here.
  middle: {
    position: 'absolute',
    left: -DESIGN_FRAME.width / 2,
    top: -DESIGN_FRAME.height / 2,
    width: DESIGN_FRAME.width,
    height: DESIGN_FRAME.height,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
