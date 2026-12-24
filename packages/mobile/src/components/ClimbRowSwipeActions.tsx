// The two action panels behind a climb row: Play next (swipe right) and
// Playlist (swipe left).

import { StyleSheet, View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import { hapticLight } from '../lib/haptics';
import { brandColors } from '../theme/colors';
import { iosSystemColors } from '../theme/ios-colors';
import { Icon } from './Icon';
import { PressableSurface, StaticPressableSurface } from './PressableSurface';
import {
  SWIPE_ACTION_REVEAL as ACTION_REVEAL,
  SWIPE_FULL_THRESHOLD as COMMIT_THRESHOLD,
  swipePanelAccessibility,
} from './swipe-action-model';
import { Text } from './Text';

// Per-row swipe perf: the panels below split into a cheap always-mounted shell
// (just the coloured panel + its resting-state icon, zero shared values /
// animated styles / reactions) and a heavy animated inner that carries the
// drag-driven icon interpolation + haptic-detent reaction. FlashList recycles
// rows, so when a row is just sitting in the list the shell is all that mounts.
// The inner mounts lazily the instant a horizontal drag begins (`active`), so
// the animated cost is paid only while the user is actually swiping — not on
// every recycle during a scroll. The shell renders each panel's translation=0
// appearance, so the lazy inner can mount a frame or two late without ever
// showing a blank or wrong-looking panel: the panel is occluded by the opaque
// row at rest and only the first frames of a drag are covered by the shell,
// which already looks identical to the inner at translation≈0.

/**
 * Drag-driven inner of the "Play next" action. The Play next icon flips to a
 * "✓" once you cross the commit threshold (with a haptic detent), so you feel
 * and see that releasing will put the climb at the top of Up next. Only
 * mounted while the row is being dragged; the action itself still fires from
 * the row's onSwipeableWillOpen.
 */
function PlayNextSwipeActionInner({ translation }: { translation: SharedValue<number> }) {
  // Haptic detent the instant the drag crosses the commit threshold.
  useAnimatedReaction(
    () => Math.abs(translation.value) >= COMMIT_THRESHOLD,
    (armed, wasArmed) => {
      if (armed && !wasArmed) {
        runOnJS(hapticLight)();
      }
    },
  );
  const plusStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      Math.abs(translation.value),
      [COMMIT_THRESHOLD - 18, COMMIT_THRESHOLD],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));
  const checkStyle = useAnimatedStyle(() => {
    const armedProgress = interpolate(
      Math.abs(translation.value),
      [COMMIT_THRESHOLD - 8, COMMIT_THRESHOLD + 6],
      [0, 1],
      Extrapolation.CLAMP,
    );
    return { opacity: armedProgress, transform: [{ scale: 0.6 + armedProgress * 0.4 }] };
  });
  return (
    <View style={styles.swipeIcon}>
      <Animated.View style={[styles.swipeIconLayer, plusStyle]}>
        <Icon name="queue.next" size={26} color={iosSystemColors.white} />
      </Animated.View>
      <Animated.View style={[styles.swipeIconLayer, checkStyle]}>
        <Icon name="tick.fill" size={26} color={iosSystemColors.white} />
      </Animated.View>
    </View>
  );
}

/**
 * Leading "Play next" swipe action — Spotify-style commit-on-release
 * (left-to-right swipe). It puts the climb at the top of Up next, not the
 * bottom: a climber with a long queue would never reach a climb swiped onto the
 * end of it (#6772). Cheap shell while resting; mounts the animated inner once
 * a drag starts (`active`). The resting shell shows the icon at full opacity
 * (the translation=0 state, where the "✓" is fully transparent), so the panel
 * looks right from the first frame of a drag.
 */
export function PlayNextSwipeAction({
  translation,
  active,
  revealed,
  onPress,
  label,
}: {
  translation: SharedValue<number>;
  active: boolean;
  /** The row has settled open on this side, so the button can be seen. */
  revealed: boolean;
  onPress: () => void;
  label: string;
}) {
  const ActionSurface = active ? PressableSurface : StaticPressableSurface;
  return (
    <ActionSurface
      {...swipePanelAccessibility(revealed)}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.swipeAction, styles.playNextAction]}
    >
      {active ? (
        <PlayNextSwipeActionInner translation={translation} />
      ) : (
        <View style={styles.swipeIcon}>
          <View style={styles.swipeIconLayer}>
            <Icon name="queue.next" size={26} color={iosSystemColors.white} />
          </View>
        </View>
      )}
      <Text variant="caption1" color={iosSystemColors.white} style={styles.swipeLabel}>
        {label}
      </Text>
    </ActionSurface>
  );
}

/**
 * Drag-driven inner of the "Playlist" action — playlist icon grows in with the
 * drag plus a haptic detent at the threshold. Only mounted while the row is
 * being dragged; the picker still opens from the row's onSwipeableWillOpen.
 */
function PlaylistSwipeActionInner({ translation }: { translation: SharedValue<number> }) {
  useAnimatedReaction(
    () => Math.abs(translation.value) >= COMMIT_THRESHOLD,
    (armed, wasArmed) => {
      if (armed && !wasArmed) {
        runOnJS(hapticLight)();
      }
    },
  );
  const iconStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.abs(translation.value) / (COMMIT_THRESHOLD * 0.35)),
    transform: [
      { scale: interpolate(Math.abs(translation.value), [0, COMMIT_THRESHOLD], [0.6, 1], Extrapolation.CLAMP) },
    ],
  }));
  return (
    <Animated.View style={iconStyle}>
      <Icon name="playlist" size={24} color={iosSystemColors.white} />
    </Animated.View>
  );
}

/**
 * Trailing "Playlist" swipe action (right-to-left swipe) — commit-on-release
 * opens the playlist picker. Cheap shell while resting; mounts the animated
 * inner once a drag starts (`active`). At translation=0 the playlist icon is
 * fully transparent, so the resting shell deliberately renders no icon — the
 * panel matches the inner's first frame.
 */
export function PlaylistSwipeAction({
  translation,
  active,
  revealed,
  onPress,
  label,
}: {
  translation: SharedValue<number>;
  active: boolean;
  /** The row has settled open on this side, so the button can be seen. */
  revealed: boolean;
  onPress: () => void;
  label: string;
}) {
  const ActionSurface = active ? PressableSurface : StaticPressableSurface;
  return (
    <ActionSurface
      {...swipePanelAccessibility(revealed)}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.swipeAction, styles.playlistAction]}
    >
      {active ? (
        <PlaylistSwipeActionInner translation={translation} />
      ) : (
        <Icon name="playlist" size={24} color={iosSystemColors.white} />
      )}
      <Text variant="caption1" color={iosSystemColors.white} style={styles.swipeLabel}>
        {label}
      </Text>
    </ActionSurface>
  );
}

const styles = StyleSheet.create({
  swipeLabel: { textAlign: 'center' },
  swipeAction: {
    width: ACTION_REVEAL,
    justifyContent: 'center',
  },
  // Pin each icon to the OUTER edge of its panel (Play next = right/screen edge,
  // playlist = left/screen edge) so it appears as soon as the panel starts
  // revealing, instead of needing half the panel out to see a centred icon.
  // These are full-bleed panels with WHITE icons, so they use the static brand
  // FILL (white-legible in both schemes); the lifted dark-mode tints would fail
  // white-on-fill contrast, so they intentionally don't vary by colour scheme.
  playNextAction: {
    backgroundColor: brandColors.success,
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  playlistAction: {
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  swipeIcon: {
    width: 28,
    height: 28,
  },
  swipeIconLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
