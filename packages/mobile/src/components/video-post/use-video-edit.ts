import { useCallback, useMemo, useRef, useState } from 'react';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import {
  controlTime,
  coverTime,
  defaultEdit,
  moveCover,
  moveTrim,
  nudge as nudged,
  type EditControl,
  type VideoEdit,
} from '@boardsesh/video-edit';
import { SEEK_EVERY_MS } from '../video-compare/use-scrub';

/** Where the handles and the cover are on the strip, in milliseconds, ahead of the next drawing. */
export type EditPlaces = Record<EditControl, SharedValue<number>>;

const isSameEdit = (one: VideoEdit, other: VideoEdit) =>
  one.trim.startMs === other.trim.startMs &&
  one.trim.endMs === other.trim.endMs &&
  one.muted === other.muted &&
  one.coverAtMs === other.coverAtMs;

/**
 * The trim, the sound and the cover of one picked video. `onShow` gets the moment to show while
 * something moves, so the climber sees the very frame they are choosing. The handles follow a finger on
 * every frame, the words at the pace of the video.
 */
export function useVideoEdit(clipMs: number, onShow: (atMs: number, isDone: boolean) => void) {
  const [initial] = useState(() => defaultEdit(clipMs));
  const [edit, setEdit] = useState(initial);
  // Taps and drags can come faster than React draws.
  const latest = useRef(initial);
  const drawnAt = useRef(0);
  const start = useSharedValue(initial.trim.startMs);
  const end = useSharedValue(initial.trim.endMs);
  const cover = useSharedValue(coverTime(initial));
  const places = useMemo<EditPlaces>(() => ({ start, end, cover }), [start, end, cover]);

  const change = useCallback(
    (next: VideoEdit, control: EditControl, isDone: boolean) => {
      latest.current = next;
      start.value = next.trim.startMs;
      end.value = next.trim.endMs;
      cover.value = coverTime(next);
      const now = Date.now();
      if (isDone || now - drawnAt.current >= SEEK_EVERY_MS) {
        drawnAt.current = now;
        setEdit(next);
      }
      onShow(controlTime(next, control), isDone);
    },
    [start, end, cover, onShow],
  );
  const move = useCallback(
    (control: EditControl, toMs: number, isDone: boolean) => {
      const { current } = latest;
      change(
        control === 'cover' ? moveCover(current, toMs) : moveTrim(current, clipMs, control, toMs),
        control,
        isDone,
      );
    },
    [change, clipMs],
  );
  const nudge = useCallback(
    (control: EditControl, byMs: number) => change(nudged(latest.current, clipMs, control, byMs), control, true),
    [change, clipMs],
  );
  const toggleSound = useCallback(() => {
    latest.current = { ...latest.current, muted: !latest.current.muted };
    setEdit(latest.current);
  }, []);
  const read = useCallback(() => latest.current, []);

  return { edit, isEdited: !isSameEdit(edit, initial), places, move, nudge, toggleSound, read };
}

export type VideoEditor = ReturnType<typeof useVideoEdit>;
