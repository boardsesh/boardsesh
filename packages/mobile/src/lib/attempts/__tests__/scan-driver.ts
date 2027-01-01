// Drives the check of how videos end the way a screen with a list of them does, with plain calls to the engine.
import type { VideoTrim } from '@boardsesh/video-edit';
import { afterEach } from 'vitest';
import { isLongTasksOn } from '../../long-tasks/long-tasks-flag';
import { canCheckEndings, endingScan } from '../ending-scan-engine';
import { suggestedTrim, viewScan, type Outcomes, type Readings, type ScanView } from '../ending-scan-readings';
import type { ScanIssue } from '../read-ending';
import type { ReviewClip } from '../review';
import type { Archive } from '../use-archive';

type Review = [archive: Archive, clips: readonly ReviewClip[], enabled: boolean, outcomes?: Outcomes];

/** What a screen has on it: its videos, whether the check may run, and what the logbook already says. */
export const reviewOf = (...review: Review) => review;

const NO_READINGS: Readings = new Map();

/** The finished suggestions on screen, and the taps that answer them. */
function trimsOf(clips: readonly ReviewClip[], checked: ScanView['checked'], readings: Readings) {
  const offered = new Map<string, VideoTrim>();
  const selected = new Map<string, VideoTrim>();
  const remaining = new Map<string, VideoTrim>();
  for (const { id, missing } of clips) {
    const trim = suggestedTrim({ hint: checked.hints.get(id), opening: checked.openings.get(id) });
    if (trim && !missing && checked.visited.has(id)) {
      offered.set(id, trim);
      const isUsed = readings.get(id)?.isTrimUsed;
      if (isUsed) {
        selected.set(id, trim);
      } else if (isUsed === undefined) {
        remaining.set(id, trim);
      }
    }
  }
  if (!offered.size) {
    return undefined;
  }
  return {
    offered,
    remaining: remaining.size,
    selected,
    choose: (id: string, use: boolean) => {
      const trim = offered.get(id);
      if (trim) {
        endingScan.answerTrims(new Map([[id, trim]]), () => use);
      }
    },
    apply: () => endingScan.answerTrims(remaining, (before) => before ?? true),
    clear: () => endingScan.answerTrims(selected, (before) => (before ? undefined : before)),
  };
}

/** What the screen can show right now. Undefined while there is nothing to offer. */
function seenNow([archive, clips, enabled, outcomes]: Review) {
  const state = endingScan.state();
  const owned = state.archive === archive && archive.current() ? state : undefined;
  const running = owned?.isRunning ?? false;
  const readings = owned?.readings ?? NO_READINGS;
  const view = viewScan({ clips, readings, outcomes, requested: owned?.requested, isRunning: running });
  const { checked, hints, defaults, targets, remaining, likely, uncertain, done } = view;
  const trims = trimsOf(clips, checked, readings);
  if (!canCheckEndings() || !archive.current() || (!targets.length && !trims && !checked.playbackLengths.size)) {
    return undefined;
  }
  const paused = running ? undefined : remaining.find(({ id }) => checked.interrupted.has(id));
  const skipReasons = new Map<string, ScanIssue>();
  for (const { id } of remaining) {
    const reason = checked.skipped.get(id);
    if (reason) {
      skipReasons.set(id, reason);
    }
  }
  return {
    running,
    start: async () => {
      if (enabled) {
        await endingScan.start();
      }
    },
    stop: endingScan.stop,
    interrupted: !!paused,
    cooling: !!paused && checked.interrupted.get(paused.id) === 'cooling',
    trims,
    ...(owned?.readingId && { readingId: owned.readingId }),
    ...(checked.verifiedOpenings.size && { verifiedOpenings: checked.verifiedOpenings }),
    ...(checked.playbackLengths.size && { playbackLengths: checked.playbackLengths }),
    hints,
    defaults,
    likely,
    uncertain,
    checked: done,
    total: targets.length,
    skipped: skipReasons.size,
    skipReasons,
  };
}

const stillOpen = new Set<() => void>();
// The engine is one for the whole app, so no test may leave a screen on it.
afterEach(() => [...stillOpen].forEach((close) => close()));

/**
 * Opens a screen on these videos. `rerender` changes what is on it and `unmount` closes it. Closing does not end a
 * check, except with the `long-tasks` flag off, when nothing else would show it.
 */
export function renderScan<Props = void>(
  screen: (props: Props) => Review,
  { initialProps }: { initialProps?: Props } = {},
) {
  let review = screen(initialProps as Props);
  /** The archive whose videos this screen has seen. One that opens has none yet, whatever is being checked. */
  let seen: Archive | null = null;
  let couldGoOn = false;
  let closed: { current: ReturnType<typeof seenNow> } | null = null;
  const tell = (before: Review | null) => {
    const [archive, clips, enabled, outcomes] = review;
    const isNewList = !before || before[0] !== archive || before[1] !== clips;
    if (isNewList || before[3] !== outcomes) {
      if (clips.length > 0) {
        seen = archive;
      }
      endingScan.look(archive, seen === archive ? { clips, outcomes } : null);
    }
    // Only a turn away from the list pauses it.
    if ((isNewList || before[2] !== enabled) && seen === archive) {
      if (couldGoOn && !enabled) {
        endingScan.setAside();
      }
      couldGoOn = enabled;
    }
    if (!before || before[2] !== enabled) {
      // An import that waited for the climber to come back to the list.
      endingScan.freeForImport();
    }
  };
  tell(null);
  const unguard = endingScan.guard(() => !review[2]);
  const unmount = () => {
    stillOpen.delete(unmount);
    closed = { current: seenNow(review) };
    if (!isLongTasksOn()) {
      endingScan.closeReview();
    }
    unguard();
  };
  stillOpen.add(unmount);
  return {
    result: {
      get current() {
        return closed ? closed.current : seenNow(review);
      },
    },
    rerender(this: void, props?: Props) {
      const before = review;
      review = screen(props as Props);
      tell(before);
    },
    unmount,
  };
}
