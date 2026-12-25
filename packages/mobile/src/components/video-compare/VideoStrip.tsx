import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import type { VideoPlayer } from 'expo-video';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from './CompareText';
import { formatFrame } from './format-clock';
import { FRAME_SECONDS, lastFrameOf } from './frames';
import { MovePin } from './MovePin';
import { StripArrow } from './StripArrow';
import { STRIP_HEIGHT, stillsAcross, StripStills } from './StripStills';
import { useScrub } from './use-scrub';
import { useStripFrames } from './use-strip-frames';

const PLAYHEAD = 3;
const ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];
const NO_STOPS: readonly number[] = [];

type VideoStripProps = {
  name: string;
  player: VideoPlayer;
  seconds: number;
  aspect: number;
  flipped: boolean;
  at: number;
  /** The lined-up moves in this video, in order. */
  pins: readonly number[];
  /** Numbers of the ones the spot on screen can't be next to. */
  clashes: readonly number[];
  onSeek: (to: number) => void;
  onPin: (index: number) => void;
  onHold: (isHeld: boolean) => void;
};

/** One video as a row of stills, to stop it on an exact frame. */
export const VideoStrip = memo(function VideoStrip({
  name,
  player,
  seconds,
  aspect,
  flipped,
  at,
  pins,
  clashes,
  onSeek,
  onPin,
  onHold,
}: VideoStripProps) {
  const { t } = useTranslation('video');
  const [width, setWidth] = useState(0);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => setWidth(nativeEvent.layout.width), []);
  const count = stillsAcross(width, aspect);
  const stills = useStripFrames(player, seconds, count, STRIP_HEIGHT);

  const last = lastFrameOf(seconds);
  const place = useSharedValue(at);
  const now = useRef(at);
  now.current = at;
  const seek = useCallback((to: number) => onSeek(Math.min(last, Math.max(0, to))), [last, onSeek]);
  const isHeld = useRef(false);
  const grab = useCallback(() => {
    isHeld.current = true;
    onHold(true);
  }, [onHold]);
  const release = useCallback(() => {
    isHeld.current = false;
    onHold(false);
  }, [onHold]);
  const gesture = useScrub({
    width,
    total: seconds,
    stops: NO_STOPS,
    marks: pins,
    onMark: onPin,
    follow: place,
    onGrab: grab,
    onSeek: seek,
    onRelease: release,
  });
  // The scrubber below moves this strip too. Under a finger it is already ahead of the seeks.
  useEffect(() => {
    if (!isHeld.current) {
      place.value = at;
    }
  }, [at, place]);
  const nudge = useCallback(
    (by: number) => {
      const to = Math.min(last, Math.max(0, now.current + by));
      now.current = to;
      place.value = to;
      onSeek(to);
    },
    [last, place, onSeek],
  );
  /** The moment, and between which moves it is, for whoever can't see the pins. */
  const spoken = useCallback(
    (moment: number) => {
      const passed = pins.filter((pin) => pin <= moment).length;
      if (pins.length === 0) {
        return formatFrame(moment);
      }
      const where = passed === 0 ? t('lineUp.beforeFirst') : t('lineUp.afterMove', { number: passed });
      return `${formatFrame(moment)}, ${where}`;
    },
    [pins, t],
  );
  const step = useCallback(
    ({ nativeEvent }: AccessibilityActionEvent) => {
      nudge(nativeEvent.actionName === 'increment' ? 0.5 : -0.5);
      if (Platform.OS === 'ios') {
        AccessibilityInfo.announceForAccessibility(spoken(now.current));
      }
    },
    [nudge, spoken],
  );
  const playheadStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: seconds > 0 ? (place.value / seconds) * width : 0 }],
  }));

  return (
    <View>
      <View style={styles.names}>
        <CompareText variant="footnote" emphasized color={storyColors.label} numberOfLines={1} style={styles.name}>
          {name}
        </CompareText>
        <CompareText variant="footnote" numeric color={storyColors.secondaryLabel}>
          {formatFrame(at)}
        </CompareText>
      </View>
      <View style={styles.row}>
        <StripArrow icon="chevron.left" label={t('lineUp.frameBack', { name })} by={-FRAME_SECONDS} onNudge={nudge} />
        <GestureDetector gesture={gesture}>
          <View
            style={styles.touch}
            onLayout={measure}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={t('lineUp.moment', { name })}
            // VoiceOver reads a value before a step has changed it, so on iOS the announcement says it instead.
            accessibilityValue={Platform.OS === 'ios' ? undefined : { text: spoken(at) }}
            accessibilityActions={ACTIONS}
            onAccessibilityAction={step}
          >
            <StripStills stills={stills} count={count} flipped={flipped} />
            <Animated.View style={[styles.playhead, playheadStyle]} />
            {pins.map((pin, index) => (
              <MovePin
                key={pin}
                number={index + 1}
                left={seconds > 0 ? (pin / seconds) * width : 0}
                clashes={clashes.includes(index + 1)}
              />
            ))}
          </View>
        </GestureDetector>
        <StripArrow
          icon="chevron.right"
          label={t('lineUp.frameForward', { name })}
          by={FRAME_SECONDS}
          onNudge={nudge}
        />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  names: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    marginBottom: 6,
  },
  name: { flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing[1] },
  touch: { flex: 1, height: STRIP_HEIGHT },
  playhead: {
    position: 'absolute',
    left: -PLAYHEAD / 2,
    top: -4,
    bottom: -4,
    width: PLAYHEAD,
    borderRadius: PLAYHEAD / 2,
    backgroundColor: storyColors.progress,
  },
});
