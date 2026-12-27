import { useMemo, useRef } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { handleTime, type TrimHandle } from '@boardsesh/video-edit';
import { hapticSelection } from '../../lib/haptics';
import { grabAt, type StripGrab } from './strip-grab';
import type { VideoEditor } from './use-video-edit';

/** Further up or down than this is the page. */
const OFF_THE_STRIP = 16;
/** As long as a finger likes to rest. Without this the phone gives up on it after half a second. */
const REST_MS = 60_000;

type StripDrag = {
  /** Points the stills take, and the room beside them that takes a finger too. */
  width: number;
  gutter: number;
  clipMs: number;
  editor: Pick<VideoEditor, 'read' | 'move'>;
  /** Looks at a moment without changing anything. */
  onLook: (atMs: number, isDone: boolean) => void;
  /** A finger that lands on a handle and leaves again picks it, and moves nothing. */
  onTouch: (handle: TrimHandle) => void;
};

/** `offset` keeps a handle where it was under the finger, so grabbing one never makes it jump. */
type Held = { grab: StripGrab; offset: number; x: number };

/** One drag for the whole strip. The playhead also goes to where a finger taps. */
export function useStripDrag({ width, gutter, clipMs, editor, onLook, onTouch }: StripDrag) {
  const held = useRef<Held | null>(null);
  const { read, move } = editor;
  return useMemo(() => {
    const place = ({ grab, offset, x }: Held, isDone: boolean) => {
      const atMs = Math.min(clipMs, Math.max(0, ((x - gutter - offset) / width) * clipMs));
      if (grab === 'playhead') {
        onLook(atMs, isDone);
      } else {
        move(grab, atMs, isDone);
      }
    };
    const drag = Gesture.Pan()
      .runOnJS(true)
      .enabled(width > 0)
      .activeOffsetX([-4, 4])
      .failOffsetY([-OFF_THE_STRIP, OFF_THE_STRIP])
      .onStart(({ x, translationX }) => {
        const touched = x - translationX - gutter;
        const edit = read();
        const grab = grabAt(touched, width, clipMs, edit.trim);
        const offset = grab === 'playhead' ? 0 : touched - (handleTime(edit, grab) / clipMs) * width;
        held.current = { grab, offset, x };
        hapticSelection();
      })
      .onUpdate(({ x }) => {
        if (held.current) {
          held.current.x = x;
          place(held.current, false);
        }
      })
      // Also when the phone takes the touch away: the last place stays, and gets drawn.
      .onFinalize(() => {
        if (held.current) {
          place(held.current, true);
          held.current = null;
        }
      });
    const tap = Gesture.Tap()
      .runOnJS(true)
      .enabled(width > 0)
      .maxDuration(REST_MS)
      .maxDistance(OFF_THE_STRIP)
      .onEnd(({ x }) => {
        const edit = read();
        const grab = grabAt(x - gutter, width, clipMs, edit.trim);
        if (grab === 'playhead') {
          place({ grab, offset: 0, x }, true);
          return;
        }
        hapticSelection();
        onTouch(grab);
        onLook(handleTime(edit, grab), true);
      });
    return Gesture.Race(drag, tap);
  }, [width, gutter, clipMs, read, move, onLook, onTouch]);
}
