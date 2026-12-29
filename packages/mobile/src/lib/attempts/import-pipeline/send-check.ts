import type { Archive } from '../archive';
import { endingScan } from '../ending-scan-engine';
import type { CheckContext } from '../check-questions/types';
import { currentReadings, viewScan, type Outcomes, type Readings } from '../ending-scan-readings';
import type { ReviewClip } from '../review';
import type { Attempt } from '../types';
import type { LabelledClip } from './filings';
import type { ImportCheck, PhaseCount, VideoCheck } from './state';

/** How long a phone that is too hot, or whose Vision stopped, is left alone before the next try. */
export const checkAgainMs = 60_000;
/** After Vision stopped again on the same video. */
const longestWaitMs = 4 * checkAgainMs;

/** What the check of how videos end asks of the phone. Only iOS has one. */
export type CheckPorts = {
  scan: Pick<
    typeof endingScan,
    | 'state'
    | 'subscribe'
    | 'look'
    | 'known'
    | 'importView'
    | 'start'
    | 'clearRun'
    | 'dropImport'
    | 'putLast'
    | 'onImportGoesOn'
  >;
  isLowPower: () => Promise<boolean>;
  subscribeLowPower: (listener: () => void) => () => void;
  /** The app went to the background, or the phone was locked. */
  subscribeAway: (onAway: () => void) => () => void;
};
type FrontPorts = {
  isInFront: () => boolean;
  subscribeFront: (onFront: () => void) => () => void;
};

/** The take that a logged send most likely shows comes first, then those that nothing says anything about. */
function byNeed(clips: readonly ReviewClip[], outcomes: Outcomes) {
  const rank = ({ id }: ReviewClip) => {
    const said = outcomes.get(id);
    if (!said) {
      return 1;
    }
    return said.source === 'log' && said.outcome === 'send' ? 0 : 2;
  };
  return [...clips].sort((left, right) => rank(left) - rank(right));
}

/**
 * The check of how the videos of one run end, from the moment they are in. It starts by itself and needs no screen:
 * the reading is done by `ending-scan-engine.ts`, and this says which videos, when it may start and when it goes on.
 * What the readings make of the logbook is for `verdict.ts`.
 */
export class SendCheck {
  /** It was told which videos there are. */
  private hasVideos = false;
  /** The last ones of this archive. The engine can forget it, and what was said about its videos then stands. */
  private readings: Readings = new Map();
  /** It is not going to read the rest, or not by itself, so nobody waits for that. */
  private hasGivenUp = true;
  private hold: ImportCheck['hold'] = null;
  /** The climber stopped it. It doesn't start again for this run. */
  private isStopped = false;
  private isStarting = false;
  private resolve: (() => void) | null = null;
  private isClosed = false;
  /** Until the run is over, whoever reads its videos: the climber can ask for more after the run ended. */
  private readonly leaves: (() => void)[];
  /** What was said last. */
  private said: { readings: unknown; readingId: string | null } | null = null;
  /** Vision's last stop, and how many there were without a video that was read in between. */
  private stop = { ofRunAt: 0, done: 0, inARow: 0, againAt: 0 };
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly archive: Archive,
    private readonly phone: CheckPorts,
    private readonly app: FrontPorts,
    /** Whether a tap or a pick came just before. Asked once for each. */
    private readonly takeTap: () => boolean,
    private readonly onChange: () => void,
  ) {
    this.leaves = [
      phone.scan.subscribe(() => this.hear()),
      phone.scan.onImportGoesOn(() => void this.goOn()),
      app.subscribeFront(() => void this.start()),
    ];
  }

  private hear() {
    const { readings, readingId, archive } = this.phone.scan.state();
    if (this.isClosed || !this.hasVideos) {
      return;
    }
    if (archive !== this.archive) {
      // It forgot these videos. What was said about them last stands.
      this.hasGivenUp = true;
      this.leave();
      return;
    }
    this.readings = readings;
    const isNew = this.said?.readings !== readings || this.said.readingId !== readingId;
    if (this.resolve) {
      this.decide();
    } else if (isNew) {
      this.tell();
    }
  }
  private tell() {
    const { readings, readingId } = this.phone.scan.state();
    this.said = { readings, readingId };
    this.onChange();
  }

  /**
   * The videos in review that it is about, and the labels that the logbook has for them. Those that were `filed` count
   * too: after their turn so that no progress goes back, and without one because they still get it, as the last.
   */
  bring(clips: readonly ReviewClip[], outcomes: Outcomes = new Map(), filed: readonly LabelledClip[] = []) {
    if (!this.isClosed && this.archive.current()) {
      this.hasVideos = true;
      const labels = new Map(outcomes);
      filed.forEach(({ clip, outcome }) => labels.set(clip.id, { outcome, source: 'log' }));
      const saved = filed.map(({ clip }) => ({ ...clip, outcome: null }));
      const all = [
        ...saved.filter((clip) => this.isDoneWith(clip)),
        ...byNeed(clips, outcomes),
        ...saved.filter((clip) => !this.isDoneWith(clip)),
      ];
      this.phone.scan.look(this.archive, { clips: all, outcomes: labels }, 'import');
      this.readings = this.phone.scan.state().readings;
    }
  }

  /** Waits for what was found about them before. From here on nobody files what it still has to read. */
  async prepare() {
    await this.phone.scan.known();
    this.readings = this.phone.scan.state().readings;
    this.hasGivenUp = false;
  }

  hasLeft() {
    return !this.isStopped && this.phone.scan.importView().remaining.length > 0;
  }
  /** Nobody is going to read by itself, so nothing is held for it any more. */
  letGo() {
    this.hasGivenUp = true;
  }
  /**
   * One of these is still to be read, and nobody does or waits to: they were filed before the check could begin, or
   * after it was over. Not for as long as something is in the way that says itself when it is gone.
   */
  owes(ids: ReadonlySet<string>) {
    const { archive, isRunning, run } = this.phone.scan.state();
    const isFree =
      !this.isClosed && !this.resolve && archive === this.archive && !isRunning && run?.status !== 'stopped';
    const isLeft = () => this.phone.scan.importView().remaining.some(({ id }) => ids.has(id));
    return isFree && this.hold !== 'low-power' && !this.isPaused() && this.hasLeft() && isLeft();
  }

  /** Resolves when all of them were read, the climber stopped it, or the phone saves power. */
  follow(): Promise<void> {
    this.leave();
    const { scan } = this.phone;
    const { run } = scan.state();
    if (run?.status === 'stopped' && run.asker === 'import') {
      // Of an earlier check. One that the climber stopped in the review stays theirs.
      scan.clearRun();
    }
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.decide();
    });
  }

  /** The climber paused it in the list of tasks, and goes on there. */
  private isPaused() {
    const { run } = this.phone.scan.state();
    return run?.asker === 'import' && run.status === 'set-aside' && run.isPaused === true;
  }

  private decide() {
    if (!this.resolve) {
      return;
    }
    const { run, isRunning } = this.phone.scan.state();
    if (!this.archive.current() || !this.hasLeft()) {
      this.end();
    } else if (isRunning) {
      this.wait(null);
    } else if (run?.status === 'stopped' && run.asker === 'import') {
      this.isStopped = true;
      this.end();
    } else if (this.isPaused()) {
      this.wait('paused');
    } else if (!this.app.isInFront()) {
      this.wait('away');
    } else if (run?.asker !== 'import' || run.status === 'done') {
      void this.start();
    } else if (run.status === 'cooling') {
      this.wait('cooling', checkAgainMs);
    } else if (run.status === 'interrupted') {
      this.wait('busy', this.untilNextTry(run.resumedAt));
    } else {
      // Set aside for the review, which says when it can go on.
      this.wait('busy');
    }
  }

  /** Twice as long after each stop in a row. The engine gives a video up after a few (`scan-loop.ts`). */
  private untilNextTry(ofRunAt: number) {
    const { done } = this.phone.scan.importView();
    const { stop } = this;
    if (stop.ofRunAt !== ofRunAt) {
      const inARow = stop.done === done ? stop.inARow + 1 : 1;
      const againAt = Date.now() + Math.min(longestWaitMs, checkAgainMs * 2 ** (inARow - 1));
      this.stop = { ofRunAt, done, inARow, againAt };
    }
    return Math.max(0, this.stop.againAt - Date.now());
  }

  private wait(hold: ImportCheck['hold'], againAfterMs?: number) {
    this.hold = hold;
    clearTimeout(this.timer);
    if (againAfterMs !== undefined) {
      this.timer = setTimeout(() => void this.start(), againAfterMs);
    }
    this.tell();
  }

  private async start() {
    const { scan, isLowPower } = this.phone;
    if (this.isStarting || !this.resolve || scan.state().isRunning || this.isPaused()) {
      return;
    }
    this.isStarting = true;
    const isLow = await isLowPower().catch(() => false);
    // So that the engine has nothing left to wait for, and starts for this run or not at all.
    await scan.known();
    this.isStarting = false;
    if (!this.resolve || scan.state().isRunning || this.isPaused()) {
      return;
    }
    if (isLow) {
      this.end('low-power');
    } else if (!this.app.isInFront()) {
      this.wait('away');
    } else {
      // Until it runs. The review that is open can refuse it, and lets it go on later.
      this.wait('busy');
      void scan.start('import', { isByItself: !this.takeTap() });
    }
  }

  /** It made room for something else, and that is over. The same is asked as before any other start. */
  private async goOn() {
    if (this.resolve) {
      await this.start();
      return;
    }
    // The run had ended, and a tap started this check.
    const { scan, isLowPower } = this.phone;
    const isLow = await isLowPower().catch(() => false);
    if (!isLow && !this.isClosed && scan.state().run?.status !== 'stopped') {
      void scan.start('import', { isByItself: true });
    }
  }

  private end(hold: ImportCheck['hold'] = null) {
    this.hasGivenUp = true;
    this.leave();
    this.wait(hold);
  }
  /** Starts nothing any more. Whoever waited goes on. */
  private leave() {
    clearTimeout(this.timer);
    const { resolve } = this;
    this.resolve = null;
    resolve?.();
  }

  putLast(id: string) {
    this.phone.scan.putLast(id);
  }

  /**
   * It still has to read this one, or somebody does right now, so it can't be filed yet. Not once the check ended,
   * was stopped, or skipped it: no video waits for a reading that may never come.
   */
  holds(id: string) {
    const { archive, readingId } = this.phone.scan.state();
    if (this.isClosed || archive !== this.archive) {
      return false;
    }
    const isAwaited = !this.hasGivenUp && !this.isStopped;
    return readingId === id || (isAwaited && this.phone.scan.importView().remaining.some((clip) => clip.id === id));
  }

  /**
   * What was read about these, by whoever asked for it. One that could not be read counts as never checked, unless
   * something was seen in it before that needs the climber.
   */
  found(clips: readonly ReviewClip[]): Pick<CheckContext, 'readScan' | 'playbackLengths'> {
    const { skipped, hints, playbackLengths } = currentReadings(clips, this.readings);
    const readings = new Map([...this.readings].filter(([id]) => !skipped.has(id) || hints.has(id)));
    return {
      readScan: (videos, outcomes) => viewScan({ clips: videos, readings, outcomes, isRunning: true }),
      playbackLengths,
    };
  }
  /** It was read, or it can't be. */
  isDoneWith(clip: ReviewClip) {
    const { visited, skipped } = currentReadings([clip], this.readings);
    return visited.has(clip.id) || skipped.has(clip.id);
  }
  /** For one that left the review with this label. A video that could not be read says nothing. */
  speaksAgainst(clip: ReviewClip, outcome: Attempt['outcome']) {
    const outcomes: Outcomes = new Map([[clip.id, { outcome, source: 'log' }]]);
    const unanswered = { ...clip, outcome: null };
    const { hints, defaults, checked } = viewScan({
      clips: [unanswered],
      readings: this.readings,
      outcomes,
      isRunning: true,
    });
    return checked.visited.has(clip.id) && (!defaults.has(clip.id) || hints.get(clip.id)?.priority === 'check');
  }

  now(): Omit<ImportCheck, 'withdrawn'> {
    const { checked, targets, hints, remaining } = this.phone.scan.importView();
    const { readingId } = this.phone.scan.state();
    const stateOf = (id: string): VideoCheck => {
      if (id === readingId) {
        return 'reading';
      }
      if (checked.visited.has(id)) {
        return 'checked';
      }
      return checked.skipped.has(id) ? 'skipped' : 'waiting';
    };
    return {
      // They can have read the rest from the review.
      hold: remaining.length ? this.hold : null,
      videos: new Map(targets.map(({ id }) => [id, stateOf(id)])),
      hints,
    };
  }
  count(): PhaseCount {
    const { done, targets } = this.phone.scan.importView();
    return { done, total: targets.length };
  }

  /** Stops the check too. */
  close() {
    this.isClosed = true;
    this.leaves.forEach((stop) => stop());
    this.leave();
    this.phone.scan.dropImport(this.archive);
  }
}
