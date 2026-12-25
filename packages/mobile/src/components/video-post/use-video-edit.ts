import { useCallback, useMemo, useRef, useState } from 'react';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import {
  addSticker,
  changedPart,
  controlTime,
  coverTime,
  defaultEdit,
  isSameEdit,
  moveCover,
  moveTrim,
  NO_HISTORY,
  nudge as nudged,
  redo,
  remember,
  undo,
  type EditControl,
  type EditPart,
  type Sticker,
  type VideoEdit,
} from '@boardsesh/video-edit';
import { SEEK_EVERY_MS } from '../video-compare/use-scrub';

/** Where the handles and the cover are on the strip, in milliseconds, ahead of the next drawing. */
export type EditPlaces = Record<EditControl, SharedValue<number>>;

/** Every drag is a step of its own, also two in a row on the same handle. */
const DRAG = 'drag';
const NO_STICKERS: readonly Sticker[] = [];

/**
 * Everything there is to change about one picked video, with undo and redo. `onShow` gets the moment to
 * show while something moves, so the climber sees the very frame they are choosing. The handles follow a
 * finger on every frame, the words at the pace of the video. It starts with the `first` stickers on it.
 */
export function useVideoEdit(
  clipMs: number,
  onShow: (atMs: number, isDone: boolean) => void,
  first: readonly Sticker[] = NO_STICKERS,
  saved?: VideoEdit,
  maxDuration?: number,
) {
  const [initial] = useState(() => first.reduce(addSticker, saved ?? defaultEdit(clipMs)));
  const [edit, setEdit] = useState(initial);
  // Taps and drags can come faster than React draws.
  const latest = useRef(initial);
  const steps = useRef(NO_HISTORY);
  const [history, setHistory] = useState(NO_HISTORY);
  /** What it was before the drag that is still going on. */
  const beforeDrag = useRef<VideoEdit | null>(null);
  const drawnAt = useRef(0);
  const start = useSharedValue(initial.trim.startMs);
  const end = useSharedValue(initial.trim.endMs);
  const cover = useSharedValue(coverTime(initial));
  const places = useMemo<EditPlaces>(() => ({ start, end, cover }), [start, end, cover]);

  const take = useCallback(
    (next: VideoEdit) => {
      latest.current = next;
      start.value = next.trim.startMs;
      end.value = next.trim.endMs;
      cover.value = coverTime(next);
    },
    [start, end, cover],
  );
  const keepStep = useCallback((before: VideoEdit, what: string) => {
    if (isSameEdit(before, latest.current)) {
      return;
    }
    const last = what === DRAG ? { ...steps.current, last: null } : steps.current;
    steps.current = remember(last, before, what, Date.now());
    setHistory(steps.current);
  }, []);
  const forget = useCallback(() => {
    beforeDrag.current = null;
    steps.current = NO_HISTORY;
    setHistory(NO_HISTORY);
  }, []);

  const move = useCallback(
    (control: EditControl, toMs: number, isDone: boolean) => {
      const { current } = latest;
      beforeDrag.current ??= current;
      const next =
        control === 'cover' ? moveCover(current, toMs) : moveTrim(current, clipMs, control, toMs, maxDuration);
      take(next);
      const now = Date.now();
      if (isDone || now - drawnAt.current >= SEEK_EVERY_MS) {
        drawnAt.current = now;
        setEdit(next);
      }
      if (isDone) {
        keepStep(beforeDrag.current, DRAG);
        beforeDrag.current = null;
      }
      onShow(controlTime(next, control), isDone);
    },
    [take, keepStep, clipMs, onShow, maxDuration],
  );
  /** Any change that is done in one go. Fast ones with the same name are taken back together. */
  const change = useCallback(
    (make: (now: VideoEdit) => VideoEdit, what: string) => {
      const before = latest.current;
      take(make(before));
      setEdit(latest.current);
      keepStep(before, what);
      return latest.current;
    },
    [take, keepStep],
  );
  const nudge = useCallback(
    (control: EditControl, byMs: number) => {
      const next = change((now) => nudged(now, clipMs, control, byMs, maxDuration), `nudge ${control}`);
      onShow(controlTime(next, control), true);
    },
    [change, clipMs, onShow, maxDuration],
  );
  const toggleSound = useCallback(
    () => void change((now) => ({ ...now, muted: !now.muted }), latest.current.muted ? 'sound on' : 'sound off'),
    [change],
  );

  const step = useCallback(
    (which: typeof undo): EditPart | null => {
      const before = latest.current;
      const taken = which(steps.current, before);
      if (!taken) {
        return null;
      }
      steps.current = taken.history;
      setHistory(taken.history);
      take(taken.edit);
      setEdit(taken.edit);
      const part = changedPart(before, taken.edit);
      if (part === 'trim') {
        const isStart = before.trim.startMs !== taken.edit.trim.startMs;
        onShow(controlTime(taken.edit, isStart ? 'start' : 'end'), true);
      } else if (part === 'cover') {
        onShow(coverTime(taken.edit), true);
      }
      return part;
    },
    [take, onShow],
  );
  /** Both answer with the part they changed, or null when there was nothing to do. */
  const goBack = useCallback(() => step(undo), [step]);
  const goForth = useCallback(() => step(redo), [step]);
  /** Puts back an edit from before, for Cancel. There is nothing to undo after that. */
  const restore = useCallback(
    (before: VideoEdit) => {
      take(before);
      setEdit(before);
      forget();
    },
    [take, forget],
  );
  const read = useCallback(() => latest.current, []);

  return {
    edit,
    isEdited: !isSameEdit(edit, initial),
    places,
    move,
    nudge,
    toggleSound,
    read,
    change,
    undo: goBack,
    redo: goForth,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    forget,
    restore,
  };
}

export type VideoEditor = ReturnType<typeof useVideoEdit>;
