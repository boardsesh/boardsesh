import { memo, useCallback, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { handleTime, type TrimHandle } from '@boardsesh/video-edit';
import { ADJUST_ACCESSIBILITY_ACTIONS, rowAccessibilityActionsWith } from '../../lib/row-accessibility-actions';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import { formatMoment } from '../video-compare/format-clock';
import { STRIP_HEIGHT } from '../video-compare/StripStills';
import { useSpokenTime } from './use-spoken-time';
import { useStripDrag } from './use-strip-drag';
import type { TrimTouch } from './use-trim-touch';
import type { VideoEditor } from './use-video-edit';

/** The handles stand outside what they keep, so the first and the last frame stay in sight. */
const HANDLE = 16;
/** The room for a handle on either side of the stills. */
export const STRIP_GUTTER = HANDLE;
/** What a screen reader focuses, around the handle that is drawn. */
const FOCUS = 44;
/** The most that the time above a handle takes, with the largest letters. */
const HELD = 120;
const PLAYHEAD = 3;
const EDGE = 3;
const STEP_MS = 500;
const ACTIONS = rowAccessibilityActionsWith(...ADJUST_ACCESSIBILITY_ACTIONS);

type EditStripProps = {
  clipMs: number;
  editor: VideoEditor;
  playhead: SharedValue<number>;
  onLook: (atMs: number, isDone: boolean) => void;
  touch: Pick<TrimTouch, 'held' | 'touch'>;
  /** The names of what can be dragged, for a screen reader. */
  names: Record<TrimHandle, string>;
  /** The whole video as a row of stills this wide. */
  stills: (width: number) => ReactNode;
};

/** The picked video from end to end, with what is kept of it. */
export const EditStrip = memo(function EditStrip({
  clipMs,
  editor,
  playhead,
  onLook,
  touch: { held, touch },
  names,
  stills,
}: EditStripProps) {
  const [width, setWidth] = useState(0);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => setWidth(nativeEvent.layout.width), []);
  const gesture = useStripDrag({ width, gutter: HANDLE, clipMs, editor, onLook, onTouch: touch });
  const { start, end } = editor.places;
  const perMs = width / clipMs;
  const before = useAnimatedStyle(() => ({ width: start.value * perMs }));
  const after = useAnimatedStyle(() => ({ left: end.value * perMs, width: (clipMs - end.value) * perMs }));
  const kept = useAnimatedStyle(() => ({ left: start.value * perMs, width: (end.value - start.value) * perMs }));
  const line = useAnimatedStyle(() => ({ transform: [{ translateX: playhead.value * perMs }] }));

  const control = (which: TrimHandle, at: SharedValue<number>) => (
    <Control name={names[which]} control={which} at={at} perMs={perMs} editor={editor} onTouch={touch}>
      {held === which ? <HeldTime atMs={handleTime(editor.edit, which)} /> : null}
      <Handle side={which} />
    </Control>
  );
  return (
    <GestureDetector gesture={gesture}>
      <View style={styles.touch} testID="post-strip">
        <View style={styles.track} onLayout={measure}>
          {stills(width)}
          <Animated.View style={[styles.left, before]} />
          <Animated.View style={[styles.left, after]} />
          <Animated.View style={[styles.kept, kept]} />
          <Animated.View style={[styles.playhead, line]} />
          {control('start', start)}
          {control('end', end)}
        </View>
      </View>
    </GestureDetector>
  );
});

function Handle({ side }: { side: TrimHandle }) {
  return (
    <View style={[styles.handle, side === 'start' ? styles.startHandle : styles.endHandle]}>
      <View style={styles.grip} />
    </View>
  );
}

/** Where the handle is, above the finger that has hold of it. */
const HeldTime = ({ atMs }: { atMs: number }) => (
  <View style={styles.above} testID="held-time">
    <View style={styles.held}>
      <CompareText variant="footnote" numeric emphasized color={storyColors.label} numberOfLines={1}>
        {formatMoment(atMs / 1000)}
      </CompareText>
    </View>
  </View>
);

type ControlProps = {
  name: string;
  control: TrimHandle;
  at: SharedValue<number>;
  perMs: number;
  editor: VideoEditor;
  onTouch: (control: TrimHandle) => void;
  children: ReactNode;
};

/**
 * One end of the trim. A screen reader moves it half a second at a time, and activating it brings up the small steps,
 * which are ordinary buttons. Fingers go to the strip itself.
 */
function Control({ name, control, at, perMs, editor, onTouch, children }: ControlProps) {
  const spoken = useSpokenTime();
  const { edit, nudge, read } = editor;
  const place = useAnimatedStyle(() => ({ transform: [{ translateX: at.value * perMs }] }));
  const step = useCallback(
    ({ nativeEvent }: AccessibilityActionEvent) => {
      onTouch(control);
      if (nativeEvent.actionName === 'activate') {
        return;
      }
      nudge(control, nativeEvent.actionName === 'increment' ? STEP_MS : -STEP_MS);
      if (Platform.OS === 'ios') {
        AccessibilityInfo.announceForAccessibility(spoken(handleTime(read(), control)));
      }
    },
    [nudge, read, control, onTouch, spoken],
  );
  const pick = useCallback(() => onTouch(control), [onTouch, control]);
  const now = spoken(handleTime(edit, control));
  // VoiceOver reads a value before a step has changed it, so on iOS the name carries it instead.
  const isIos = Platform.OS === 'ios';
  return (
    <Animated.View
      style={[styles.control, place]}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={isIos ? `${name}, ${now}` : name}
      accessibilityValue={isIos ? undefined : { text: now }}
      accessibilityActions={ACTIONS}
      onAccessibilityAction={step}
      onAccessibilityTap={pick}
      testID={`post-${control}`}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Time runs from left to right in every language.
  touch: { flex: 1, height: STRIP_HEIGHT, paddingHorizontal: HANDLE, direction: 'ltr' },
  track: { flex: 1 },
  /** Over what is left out. */
  left: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0, 0, 0, 0.6)' },
  kept: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderTopWidth: EDGE,
    borderBottomWidth: EDGE,
    borderColor: storyColors.progress,
  },
  playhead: {
    position: 'absolute',
    left: -PLAYHEAD / 2,
    top: -4,
    bottom: -4,
    width: PLAYHEAD,
    borderRadius: PLAYHEAD / 2,
    backgroundColor: storyColors.progress,
  },
  control: {
    position: 'absolute',
    left: -FOCUS / 2,
    top: 0,
    bottom: 0,
    width: FOCUS,
    alignItems: 'center',
    justifyContent: 'center',
  },
  above: {
    position: 'absolute',
    left: (FOCUS - HELD) / 2,
    bottom: STRIP_HEIGHT + 6,
    width: HELD,
    alignItems: 'center',
    pointerEvents: 'none',
  },
  held: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 14,
    backgroundColor: storyColors.card,
  },
  handle: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: HANDLE,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: storyColors.progress,
  },
  startHandle: { right: FOCUS / 2, borderTopLeftRadius: 6, borderBottomLeftRadius: 6 },
  endHandle: { left: FOCUS / 2, borderTopRightRadius: 6, borderBottomRightRadius: 6 },
  grip: { width: 3, height: 20, borderRadius: 1.5, backgroundColor: storyColors.ground },
});
