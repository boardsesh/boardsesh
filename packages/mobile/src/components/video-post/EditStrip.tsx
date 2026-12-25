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
import { controlTime, type EditControl } from '@boardsesh/video-edit';
import { storyColors } from '../story-player/story-palette';
import { STRIP_HEIGHT } from '../video-compare/StripStills';
import type { StripTool } from './strip-grab';
import { useSpokenTime } from './use-spoken-time';
import { useStripDrag } from './use-strip-drag';
import type { VideoEditor } from './use-video-edit';

/** The handles stand outside what they keep, so the first and the last frame stay in sight. */
const HANDLE = 16;
/** What a screen reader focuses, around the handle that is drawn. */
const FOCUS = 44;
const COVER = 36;
const PLAYHEAD = 3;
const EDGE = 3;
const STEP_MS = 500;
const ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

type EditStripProps = {
  clipMs: number;
  tool: StripTool;
  editor: VideoEditor;
  playhead: SharedValue<number>;
  onLook: (atMs: number, isDone: boolean) => void;
  /** The names of what can be dragged, for a screen reader. */
  names: Record<EditControl, string>;
  /** The whole video as a row of stills this wide. */
  stills: (width: number) => ReactNode;
};

/** The picked video from end to end, with what is kept of it, or the frame that is its cover. */
export const EditStrip = memo(function EditStrip({
  clipMs,
  tool,
  editor,
  playhead,
  onLook,
  names,
  stills,
}: EditStripProps) {
  const [width, setWidth] = useState(0);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => setWidth(nativeEvent.layout.width), []);
  const gesture = useStripDrag({ width, gutter: HANDLE, clipMs, tool, editor, onLook });
  const { start, end, cover } = editor.places;
  const perMs = width / clipMs;
  const before = useAnimatedStyle(() => ({ width: start.value * perMs }));
  const after = useAnimatedStyle(() => ({ left: end.value * perMs, width: (clipMs - end.value) * perMs }));
  const kept = useAnimatedStyle(() => ({ left: start.value * perMs, width: (end.value - start.value) * perMs }));
  const line = useAnimatedStyle(() => ({ transform: [{ translateX: playhead.value * perMs }] }));

  const control = (which: EditControl, at: SharedValue<number>, drawn: ReactNode) => (
    <Control name={names[which]} control={which} at={at} perMs={perMs} editor={editor}>
      {drawn}
    </Control>
  );
  return (
    <GestureDetector gesture={gesture}>
      <View style={styles.touch} testID="post-strip">
        <View style={styles.track} onLayout={measure}>
          {stills(width)}
          <Animated.View style={[styles.left, before]} />
          <Animated.View style={[styles.left, after]} />
          {tool === 'trim' ? (
            <>
              <Animated.View style={[styles.kept, kept]} />
              <Animated.View style={[styles.playhead, line]} />
              {control('start', start, <Handle side="start" />)}
              {control('end', end, <Handle side="end" />)}
            </>
          ) : (
            control('cover', cover, <View style={styles.cover} />)
          )}
        </View>
      </View>
    </GestureDetector>
  );
});

function Handle({ side }: { side: 'start' | 'end' }) {
  return (
    <View style={[styles.handle, side === 'start' ? styles.startHandle : styles.endHandle]}>
      <View style={styles.grip} />
    </View>
  );
}

type ControlProps = {
  name: string;
  control: EditControl;
  at: SharedValue<number>;
  perMs: number;
  editor: VideoEditor;
  children: ReactNode;
};

/** One thing on the strip that a screen reader moves half a second at a time. Fingers go to the strip itself. */
function Control({ name, control, at, perMs, editor, children }: ControlProps) {
  const spoken = useSpokenTime();
  const { edit, nudge, read } = editor;
  const place = useAnimatedStyle(() => ({ transform: [{ translateX: at.value * perMs }] }));
  const step = useCallback(
    ({ nativeEvent }: AccessibilityActionEvent) => {
      nudge(control, nativeEvent.actionName === 'increment' ? STEP_MS : -STEP_MS);
      if (Platform.OS === 'ios') {
        AccessibilityInfo.announceForAccessibility(spoken(controlTime(read(), control)));
      }
    },
    [nudge, read, control, spoken],
  );
  const now = spoken(controlTime(edit, control));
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
  cover: {
    position: 'absolute',
    top: -4,
    bottom: -4,
    width: COVER,
    borderRadius: 6,
    borderWidth: EDGE,
    borderColor: storyColors.progress,
  },
});
