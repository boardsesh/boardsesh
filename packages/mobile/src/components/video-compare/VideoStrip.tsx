import { memo, useCallback, useRef, useState } from 'react';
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
import { formatMoment } from './format-clock';
import { FRAME_SECONDS, lastFrameOf } from './frames';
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
  const count = stillsAcross(width, aspect);
  const stills = useStripFrames(player, seconds, count, STRIP_HEIGHT);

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

  return (
    <View>
      <View style={styles.names}>
        <CompareText variant="footnote" emphasized color={storyColors.label} numberOfLines={1} style={styles.name}>
          {name}
        </CompareText>
        <CompareText variant="footnote" numeric color={storyColors.secondaryLabel}>
          {formatMoment(at)}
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
            accessibilityValue={Platform.OS === 'ios' ? undefined : { text: formatMoment(at) }}
            accessibilityActions={ACTIONS}
            onAccessibilityAction={step}
          >
            <StripStills stills={stills} count={count} flipped={flipped} />
            <Animated.View style={[styles.playhead, playheadStyle]} />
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
