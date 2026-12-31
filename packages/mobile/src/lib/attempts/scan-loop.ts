import { pausedReading, settledReading, type Reading, type ScanView } from './ending-scan-readings';
import type { EndingScanRun } from './ending-scan-run';
import { readEnding } from './read-ending';
import type { ReviewClip } from './review';
import { mayScan, readOnOneDevice, stopWhenAway } from './scan-away';
import { subscribePhoneNeeded } from './scan-rests';
import { scanRun } from './scan-run';
import { keepReading } from './stored-endings';
import type { Archive } from './use-archive';

/** The check that runs. */
export type ReadingTurn = {
  controller: AbortController;
  /** Marks the video that is being read as cut off. */
  pause?: () => void;
  /** Goes on with another video. This one is read again later, if it still has to be. */
  leaveVideo?: () => void;
  /** A manual retry can include a cloud miss from earlier in this same import. */
  retry?: (ids: ReadonlySet<string>) => void;
};

/** Stop can end this turn while the archive looks up results, before it has a system card or a video. */
export type ActiveTurn = ReadingTurn & {
  isStarting: boolean;
  /** A tap asked to retry an iCloud miss during this turn, possibly while stored results were loading. */
  manualRetry?: boolean;
  /** Check these IDs again when the archive answers. Only a stored cloud miss can promote the turn. */
  pendingCloud?: ReadonlySet<string>;
  token: symbol | null;
  stopHearingApp: () => void;
  stopHearingWork: () => void;
};

export function beginReadingTurn(isStarting: boolean, onAway: () => void, onWork: () => void): ActiveTurn {
  const turn: ActiveTurn = {
    controller: new AbortController(),
    isStarting,
    token: null,
    stopHearingApp: stopWhenAway(onAway),
    stopHearingWork: subscribePhoneNeeded(() => {
      // The phone may be free again by the time a video is ready to read.
      if (!turn.isStarting) {
        onWork();
      }
    }),
  };
  return turn;
}

/** An automatic check can turn quiet mid-read, then a tap can put it back on the card. */
export function reportReadingTurn(turn: ActiveTurn, { checked, total, likely, isQuiet }: EndingScanRun) {
  const { token } = turn;
  if (token && isQuiet) {
    turn.token = null;
    scanRun.end(token, { finished: true, checked, likely });
  } else if (turn.manualRetry && !turn.isStarting && !isQuiet && (!token || scanRun.now()?.isByItself)) {
    turn.token = scanRun.begin({ checked, total });
  } else if (token) {
    scanRun.progress(token, { checked, total });
  }
}

const versionOf = ({ id, sourceRevision }: ReviewClip) => `${id}/${sourceRevision}`;

/** How often Vision may stop in the middle of one video before that video is left alone. */
export const VISION_TRIES = 3;

/** Counts them per version of a video, over all the times that the check goes on. */
export class VisionStops {
  private readonly counts = new Map<string, number>();

  /** Whether it was one too many. */
  isLastOf(clip: ReviewClip) {
    const count = (this.counts.get(versionOf(clip)) ?? 0) + 1;
    this.counts.set(versionOf(clip), count);
    return count >= VISION_TRIES;
  }
}

type LoopIO = {
  /** What is known by now, and what is left in the order to read it. */
  view: () => ScanView;
  /** Only the videos that are left now. Otherwise also those that come in meanwhile. */
  onlyThese: boolean;
  /** Null when a tap starts every try. */
  stops: VisionStops | null;
  /** Null after one that says nothing. */
  onReading: (id: string | null) => void;
  /** The end of reading this one. */
  keep: (clip: ReviewClip, reading: Reading) => void;
  onSettled: () => void;
};

/** Goes through the videos one at a time. Resolves with how the run ended, or null when somebody else ended it. */
export async function readVideos(
  archive: Archive,
  mine: ReadingTurn,
  { view, onlyThese, stops, onReading, keep, onSettled }: LoopIO,
): Promise<'done' | 'cooling' | 'interrupted' | null> {
  const { signal } = mine.controller;
  const mayGoOn = () => !signal.aborted && archive.current() && mayScan();
  const wanted = onlyThese ? new Set(view().remaining.map(versionOf)) : null;
  const tried = new Set<string>();
  mine.retry = (ids) => {
    for (const clip of view().targets) {
      if (ids.has(clip.id)) {
        tried.delete(versionOf(clip));
      }
    }
  };
  // Without those that were answered or changed since.
  const next = () =>
    view().remaining.find((clip) => !tried.has(versionOf(clip)) && (!wanted || wanted.has(versionOf(clip))));
  for (let clip = next(); clip && mayGoOn(); clip = next()) {
    const current = clip;
    // A retry goes by what was known before it, not by what it finds on the way.
    const { checked } = view();
    const reader = new AbortController();
    const leave = () => reader.abort();
    signal.addEventListener('abort', leave, { once: true });
    mine.pause = () => keep(current, pausedReading(current, 'interrupted', checked));
    mine.leaveVideo = leave;
    onReading(current.id);
    const reading = await readOnOneDevice((cancel) => readEnding(archive, current, cancel), reader.signal);
    signal.removeEventListener('abort', leave);
    mine.pause = undefined;
    mine.leaveVideo = undefined;
    if (!mayGoOn()) {
      break;
    }
    if (reader.signal.aborted) {
      onReading(null);
      continue;
    }
    tried.add(versionOf(current));
    if (reading === 'cooling') {
      keep(current, pausedReading(current, 'cooling', checked));
      return 'cooling';
    }
    let settled =
      reading === 'moved' ? pausedReading(current, 'interrupted', checked) : settledReading(current, reading, checked);
    if (settled.state === 'interrupted' && stops?.isLastOf(current)) {
      // It was never read to the end, so it can't confirm what the logbook says. A tap still tries it again.
      settled = { ...settled, state: 'skipped', issue: 'unknown', awaitingRead: true };
    } else if (reading === 'moved') {
      keep(current, settled);
      return 'interrupted';
    }
    keep(current, settled);
    // A pause has nothing new to say, so only this is kept. The next video doesn't wait for it.
    void keepReading(archive, current.id, settled);
    if (settled.state === 'cooling' || settled.state === 'interrupted') {
      return settled.state;
    }
    onSettled();
  }
  if (signal.aborted) {
    return null;
  }
  return mayGoOn() ? 'done' : 'interrupted';
}
