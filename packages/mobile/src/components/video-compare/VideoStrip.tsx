import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { Image } from 'expo-image';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import type { VideoPlayer } from 'expo-video';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { STEP_TEXT_SCALE } from './compare-styles';
import { formatMoment } from './format-clock';
import { FRAME_SECONDS, lastFrameOf } from './frames';
import { useScrub } from './use-scrub';
import { useStripFrames } from './use-strip-frames';

const HEIGHT = 56;
const PLAYHEAD = 3;
const MOST_FRAMES = 24;
/** Holding an arrow runs on, a frame at a time. */
const RUN_EVERY_MS = 90;
const ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];
const NO_STOPS: readonly number[] = [];

type VideoStripProps = {
  name: string;
  player: VideoPlayer;
  seconds: number;
  aspect: number;
  flipped: boolean;
  at: number;
  onSeek: (to: number) => void;
};

/** One video as a row of stills, to stop it on an exact frame. */
export const VideoStrip = memo(function VideoStrip({
  name,
  player,
  seconds,
  aspect,
  flipped,
  at,
  onSeek,
}: VideoStripProps) {
  const { t } = useTranslation('video');
  const [width, setWidth] = useState(0);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => setWidth(nativeEvent.layout.width), []);
  const count = width > 0 ? Math.min(MOST_FRAMES, Math.ceil(width / (HEIGHT * aspect))) : 0;
  const stills = useStripFrames(player, seconds, count, HEIGHT);

  const last = lastFrameOf(seconds);
  const place = useSharedValue(at);
  const now = useRef(at);
  now.current = at;
  const seek = useCallback((to: number) => onSeek(Math.min(last, Math.max(0, to))), [last, onSeek]);
  const gesture = useScrub({ width, total: seconds, stops: NO_STOPS, follow: place, onSeek: seek });
  const nudge = useCallback(
    (by: number) => {
      const to = Math.min(last, Math.max(0, now.current + by));
      now.current = to;
      place.value = to;
      onSeek(to);
    },
    [last, place, onSeek],
  );
  const step = useCallback(
    ({ nativeEvent }: AccessibilityActionEvent) => {
      nudge(nativeEvent.actionName === 'increment' ? 0.5 : -0.5);
      if (Platform.OS === 'ios') {
        AccessibilityInfo.announceForAccessibility(formatMoment(now.current));
      }
    },
    [nudge],
  );
  const playheadStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: seconds > 0 ? (place.value / seconds) * width : 0 }],
  }));
  const tiles = useMemo(() => Array.from({ length: count }, (_, index) => index), [count]);

  return (
    <View>
      <View style={styles.names}>
        <Text
          variant="footnote"
          emphasized
          color={storyColors.label}
          numberOfLines={1}
          style={styles.name}
          maxFontSizeMultiplier={STEP_TEXT_SCALE}
        >
          {name}
        </Text>
        <Text variant="footnote" numeric color={storyColors.secondaryLabel} maxFontSizeMultiplier={STEP_TEXT_SCALE}>
          {formatMoment(at)}
        </Text>
      </View>
      <View style={styles.row}>
        <Arrow icon="chevron.left" label={t('lineUp.frameBack', { name })} by={-FRAME_SECONDS} onNudge={nudge} />
        <GestureDetector gesture={gesture}>
          <View
            style={styles.touch}
            onLayout={measure}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={t('lineUp.moment', { name })}
            // VoiceOver reads a value before a step has changed it, so on iOS the announcement says it instead.
            accessibilityValue={Platform.OS === 'ios' ? undefined : { text: formatMoment(at) }}
            accessibilityActions={ACTIONS}
            onAccessibilityAction={step}
          >
            <View style={styles.strip}>
              {tiles.map((index) => (
                <Image
                  key={index}
                  source={stills[index]}
                  style={[styles.still, flipped ? styles.flipped : null]}
                  contentFit="cover"
                  transition={120}
                />
              ))}
            </View>
            <Animated.View style={[styles.playhead, playheadStyle]} />
          </View>
        </GestureDetector>
        <Arrow icon="chevron.right" label={t('lineUp.frameForward', { name })} by={FRAME_SECONDS} onNudge={nudge} />
      </View>
    </View>
  );
});

function Arrow({
  icon,
  label,
  by,
  onNudge,
}: {
  icon: 'chevron.left' | 'chevron.right';
  label: string;
  by: number;
  onNudge: (by: number) => void;
}) {
  const running = useRef<ReturnType<typeof setInterval> | null>(null);
  const stop = useCallback(() => {
    if (running.current) {
      clearInterval(running.current);
      running.current = null;
    }
  }, []);
  useEffect(() => stop, [stop]);
  return (
    <PressableSurface
      onPress={() => onNudge(by)}
      onLongPress={() => {
        stop();
        running.current = setInterval(() => onNudge(by), RUN_EVERY_MS);
      }}
      onPressOut={stop}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.arrow}
    >
      <Icon name={icon} size={22} weight="medium" color={storyColors.label} maxFontSizeMultiplier={1} />
    </PressableSurface>
  );
}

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
  arrow: { width: 44, height: HEIGHT, alignItems: 'center', justifyContent: 'center' },
  touch: { flex: 1, height: HEIGHT },
  strip: {
    flex: 1,
    flexDirection: 'row',
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: storyColors.quiet,
  },
  still: { flex: 1 },
  flipped: { transform: [{ scaleX: -1 }] },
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
