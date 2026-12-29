import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BoardFrame } from '../../../lib/which-climb/board-video';
import { useFrameTitle } from '../frame-title-context';
import { canReadVideo, readLightVideo } from '../light-video';
import type { HoldSteps } from '../use-hold-search';
import { useEditorInput } from './EditorLayer';
import type { HoldsVideo } from './FindByHolds';

const SETTLE_MS = 200;
type Options = {
  boardKey: string;
  alignment: string;
  lights: HoldSteps['lights'];
  video: HoldsVideo;
  hasMarks: boolean;
};

/**
 * One editor visit owns the winning still, including while the scanner is in front of it.
 * Pinning the scrubber asks about exactly that frame. Touching the board leaves control
 * with the climber for the rest of this visit.
 */
export function useAutoGrid({ boardKey, alignment, lights, video, hasMarks }: Options) {
  const { covered } = useEditorInput();
  const { inspect, clear } = useFrameTitle() ?? {};
  const { source, target } = lights ?? {};
  const { uri, seconds } = video;
  const file = source && 'uri' in source ? source.uri : undefined;
  const archive = source && 'archive' in source ? source.archive : undefined;
  const id = source && 'archive' in source ? source.id : undefined;
  const [edited, setEdited] = useState<string>();
  const [pin, setPin] = useState<{ at: number }>();
  const pinned = pin?.at;
  const [grabbing, setGrabbing] = useState(false);
  const request = useMemo(
    // A temporary Photos URI can change without changing the recording or the still in use.
    () => ({ key: source?.key, archive, id, file, boardKey, generation: target?.generation, alignment, pin }),
    [source?.key, archive, id, file, boardKey, target?.generation, alignment, pin],
  );
  const [answer, setAnswer] = useState<{ request: typeof request; best: BoardFrame | null }>();
  if (answer && answer.request !== request) {
    setAnswer(undefined);
  }
  const result = answer?.request === request ? answer : undefined;
  const ready = !!source && !!uri && seconds > 0 && lights?.active !== false;
  const searching = ready && !covered && !grabbing && !hasMarks && !lights?.accepted && boardKey !== edited && !result;
  // Update a pending frame comparison without replacing a grid already on screen.
  const allowPair = pinned === undefined ? lights?.allowPair : undefined;
  const controller = useRef<AbortController | undefined>(undefined);
  const held = useRef<BoardFrame | null>(null);
  const latest = useRef(lights);
  useLayoutEffect(() => {
    latest.current = lights;
  }, [lights]);

  useEffect(() => {
    return () => {
      held.current?.frame.still.release();
      held.current = null;
    };
  }, [request]);

  useLayoutEffect(() => {
    const current = latest.current;
    const videoSource = current?.source;
    if (!searching || !current || !videoSource) {
      return;
    }
    const job = new AbortController();
    controller.current = job;
    const { signal } = job;
    const choose = async () => {
      const { findBoardFrame } = await import('../../../lib/which-climb/board-video');
      const best = await readLightVideo(videoSource, signal, (path) =>
        findBoardFrame(path, current.target, signal, pinned, allowPair, ...(inspect ? [inspect] : [])),
      );
      if (!canReadVideo(videoSource, signal)) {
        best?.frame.still.release();
        if (!signal.aborted) {
          setAnswer({ request, best: null });
        }
        return;
      }
      held.current = best ?? null;
      setAnswer({ request, best: held.current });
      // A manual seek should never cause navigation. Let them scrub again or confirm.
      if (best?.confident && pinned === undefined) {
        latest.current?.onScan(best.lineUp, best.atSeconds, best.frame);
      }
    };
    const timer = setTimeout(
      () => {
        void choose().catch(() => {
          if (!signal.aborted) {
            setAnswer({ request, best: null });
          }
        });
      },
      pinned === undefined ? 0 : SETTLE_MS,
    );
    return () => {
      clearTimeout(timer);
      job.abort();
    };
  }, [request, searching, pinned, allowPair, inspect]);

  const freezeGrid = useCallback(() => {
    controller.current?.abort();
    setEdited(boardKey);
  }, [boardKey]);
  const takeOver = useCallback(() => {
    freezeGrid();
    clear?.();
  }, [freezeGrid, clear]);
  const onGrab = useCallback(() => {
    controller.current?.abort();
    setGrabbing(true);
  }, []);
  const onSeek = useCallback(
    (at: number) => {
      // Taps and accessibility increments don't send a grab.
      controller.current?.abort();
      clear?.();
      // Preserve their latest time on re-entry without rerendering the list on every scrub.
      const acceptedAt = latest.current?.acceptedAt;
      if (acceptedAt) {
        acceptedAt.current = at;
      }
      setPin({ at });
    },
    [clear],
  );
  const onRelease = useCallback(() => setGrabbing(false), []);
  return {
    selected: result?.best,
    pinned: pinned !== undefined,
    acceptedAt: lights?.acceptedAt,
    searching,
    takeOver,
    freezeGrid,
    onGrab,
    onSeek,
    onRelease,
  };
}
