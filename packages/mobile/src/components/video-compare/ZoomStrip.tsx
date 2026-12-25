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
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import type { VideoPlayer } from 'expo-video';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from './CompareText';
import { formatClock, formatFrame } from './format-clock';
import { frameSecondsOf, lastFrameOf } from './frames';
import { MovePin } from './MovePin';
import { StripArrow } from './StripArrow';
import { STRIP_HEIGHT } from './StripStills';
import { StripTiles } from './StripTiles';
import { useSpokenPlace } from './use-spoken-place';
import { SECOND, useStripPan } from './use-strip-pan';

/** With its dark edges, which keep it visible on a pale wall. */
const LINE = 5;
const ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

type ZoomStripProps = {
  name: string;
  player: VideoPlayer;
  seconds: number;
  aspect: number;
  flipped: boolean;
  at: number;
  /** Hears how to stop this strip when something else takes over from a drag. */
  onStrip: (stopAt: (at: number) => void) => () => void;
  /** One of the videos is being moved or played. */
  isBusy: boolean;
  /** The lined-up moves in this video, in order. */
  pins: readonly number[];
  /** Numbers of the ones the spot on screen can't be next to. */
  clashes: readonly number[];
  onSeek: (to: number) => void;
  onPin: (index: number) => void;
  onHold: (isHeld: boolean) => void;
};

/** A few seconds of one video, sliding under a fixed line, to stop it on an exact frame. */
export const ZoomStrip = memo(function ZoomStrip({
  name,
  player,
  seconds,
  aspect,
  flipped,
  at,
  onStrip,
  isBusy,
  pins,
  clashes,
  onSeek,
  onPin,
  onHold,
}: ZoomStripProps) {
  const { t } = useTranslation('video');
  const [width, setWidth] = useState(0);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => setWidth(nativeEvent.layout.width), []);
  // Read once: asking a player anything waits for it.
  const [frame] = useState(() => frameSecondsOf(player));
  const last = lastFrameOf(seconds);
  const { gesture, spot, goTo } = useStripPan({
    width,
    at,
    onStrip,
    last,
    frame,
    marks: pins,
    onMark: onPin,
    onSeek,
    onHold,
  });

  const now = useRef(at);
  now.current = at;
  const nudge = useCallback(
    (by: number) => {
      now.current = Math.min(last, Math.max(0, now.current + by));
      goTo(now.current);
    },
    [last, goTo],
  );
  const spoken = useSpokenPlace(pins, formatFrame);
  const step = useCallback(
    ({ nativeEvent }: AccessibilityActionEvent) => {
      nudge(nativeEvent.actionName === 'increment' ? 0.5 : -0.5);
      if (Platform.OS === 'ios') {
        AccessibilityInfo.announceForAccessibility(spoken(now.current));
      }
    },
    [nudge, spoken],
  );
  const film = { width: seconds * SECOND };
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: width / 2 - spot.value }] }));

  return (
    <View>
      <View style={styles.names}>
        <CompareText variant="footnote" emphasized color={storyColors.label} numberOfLines={1} style={styles.name}>
          {name}
        </CompareText>
        <CompareText variant="footnote" numeric color={storyColors.secondaryLabel}>
          {`${formatFrame(at)} / ${formatClock(seconds)}`}
        </CompareText>
      </View>
      <View style={styles.row}>
        <StripArrow icon="chevron.left" label={t('lineUp.frameBack', { name })} by={-frame} onNudge={nudge} />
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
            <View style={styles.window}>
              <Animated.View style={[styles.film, film, slide]}>
                {width > 0 ? (
                  <StripTiles
                    player={player}
                    seconds={seconds}
                    aspect={aspect}
                    flipped={flipped}
                    width={width}
                    spot={spot}
                    paused={isBusy}
                  />
                ) : null}
              </Animated.View>
            </View>
            <View style={styles.line} pointerEvents="none" />
            {/* Above the line, so a number stays readable on it. */}
            <View style={styles.pins} pointerEvents="none">
              <Animated.View style={[styles.film, film, slide]}>
                {pins.map((pin, index) => (
                  <MovePin key={pin} number={index + 1} left={pin * SECOND} clashes={clashes.includes(index + 1)} />
                ))}
              </Animated.View>
            </View>
          </View>
        </GestureDetector>
        <StripArrow icon="chevron.right" label={t('lineUp.frameForward', { name })} by={frame} onNudge={nudge} />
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
  window: { ...StyleSheet.absoluteFill, borderRadius: 8, overflow: 'hidden' },
  film: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  pins: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  line: {
    position: 'absolute',
    left: '50%',
    marginLeft: -LINE / 2,
    top: -4,
    bottom: -4,
    width: LINE,
    borderRadius: LINE / 2,
    borderWidth: 1,
    borderColor: storyColors.ground,
    backgroundColor: storyColors.progress,
  },
});
