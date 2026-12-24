import { useMemo, useRef } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { controlTime } from '@boardsesh/video-edit';
import { hapticSelection } from '../../lib/haptics';
import { grabAt, type StripGrab, type StripTool } from './strip-grab';
import type { VideoEditor } from './use-video-edit';

type StripDrag = {
  /** Points the stills take, and the room beside them that takes a finger too. */
  width: number;
  gutter: number;
  clipMs: number;
  tool: StripTool;
  editor: Pick<VideoEditor, 'read' | 'move'>;
  /** Looks at a moment without changing anything. */
  onLook: (atMs: number, isDone: boolean) => void;
};

/** `offset` keeps a handle where it was under the finger, so grabbing one never makes it jump. */
type Held = { grab: StripGrab; offset: number; x: number };

/** One drag for the whole strip. The cover and the playhead also go to where a finger taps. */
export function useStripDrag({ width, gutter, clipMs, tool, editor, onLook }: StripDrag) {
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
      // Up or down is the page.
      .failOffsetY([-16, 16])
      .onStart(({ x, translationX }) => {
        const touched = x - translationX - gutter;
        const edit = read();
        const grab = grabAt(touched, width, clipMs, edit.trim, tool);
        const isHandle = grab === 'start' || grab === 'end';
        const offset = isHandle ? touched - (controlTime(edit, grab) / clipMs) * width : 0;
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
      .onEnd(({ x }) => place({ grab: tool === 'cover' ? 'cover' : 'playhead', offset: 0, x }, true));
    return Gesture.Race(drag, tap);
  }, [width, gutter, clipMs, tool, read, move, onLook]);
}
