import { memo, useCallback } from 'react';
import { Platform, StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { DESIGN_FRAME } from '@boardsesh/video-edit';
import type { Size } from '../video-compare/stage-layout';
import { BoardCard } from './BoardCard';
import type { StickerSightings } from './PlacedSticker';
import type { StickerClimb } from './sticker-climb';
import { perDesignPoint } from './sticker-geometry';
import { useStickerNames } from './use-sticker-names';

const ACTIVATE = [{ name: 'activate' }];

type PlacedCardProps = {
  id: string;
  ms: number;
  climb: StickerClimb;
  frame: Size;
  playhead: SharedValue<number>;
  /** Where the video starts. The card shows until then. */
  startMs: number;
  isChosen: boolean;
  onChoose: (id: string) => void;
} & StickerSightings;

/** The board before the video, over all of the frame. There is nowhere else for it to go, so it can only be chosen. */
export const PlacedCard = memo(function PlacedCard({
  id,
  ms,
  climb,
  frame,
  playhead,
  startMs,
  isChosen,
  onChoose,
  onStickerShown,
  onStickerFailed,
}: PlacedCardProps) {
  const { kinds, shows, secondsOf } = useStickerNames();
  const transform = [
    { translateX: frame.width / 2 },
    { translateY: frame.height / 2 },
    { scale: perDesignPoint(frame) },
  ];
  const seen = useAnimatedStyle(() => ({ opacity: playhead.value < startMs ? 1 : 0 }));
  const act = useCallback(
    ({ nativeEvent: { actionName } }: AccessibilityActionEvent) => {
      if (actionName === 'activate') {
        onChoose(id);
      }
    },
    [id, onChoose],
  );
  const value = `${shows.before}, ${secondsOf(ms).spoken}`;
  // Said the way the stickers on the video say it: on iOS the name carries the value.
  const isIos = Platform.OS === 'ios';
  return (
    <Animated.View
      style={[styles.card, { transform }, seen]}
      accessible
      accessibilityRole="button"
      accessibilityLabel={isIos ? `${kinds.board}, ${value}` : kinds.board}
      accessibilityValue={isIos ? undefined : { text: value }}
      accessibilityState={{ selected: isChosen }}
      accessibilityActions={ACTIVATE}
      onAccessibilityAction={act}
      testID={`sticker-${id}`}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <BoardCard climb={climb} onShown={onStickerShown} onFailed={onStickerFailed} />
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  // A whole design frame around the middle of the video, and sized to it from there.
  card: { position: 'absolute', left: -DESIGN_FRAME.width / 2, top: -DESIGN_FRAME.height / 2, ...DESIGN_FRAME },
});
