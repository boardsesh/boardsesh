import type { Archive } from '../archive';
import { endingScan } from '../ending-scan-engine';
import type { ReviewClip } from '../review';
import { divide } from './match-run';
import type { ImportCheck, PhaseCount, RunMatch, VideoCheck } from './state';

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
  subscribeLibrary: (listener: () => void) => () => void;
};

/** The take that a logged send most likely shows comes first, then those that nothing says anything about. */
function byNeed(clips: readonly ReviewClip[], { outcomes }: RunMatch) {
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
 */
export class SendCheck {
  private ids: ReadonlySet<string> = new Set();
  private clips: readonly ReviewClip[] = [];
  /** What the logbook alone says. */
  private base: RunMatch | null = null;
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
      app.subscribeLibrary(() => void this.readAgain().catch(() => {})),
    ];
  }

  private hear() {
    const { readings, readingId, archive } = this.phone.scan.state();
    if (this.isClosed || !this.base) {
      return;
    }
    if (archive !== this.archive) {
      // It forgot these videos. What was said about them last stands.
      this.leave();
      return;
    }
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

  /** Brings the match of these videos, and what was found about them before. */
  async look(ids: ReadonlySet<string>, match: RunMatch) {
    this.ids = ids;
    this.base = match;
    await this.read();
    await this.phone.scan.known();
  }

  private async read() {
    const { archive, base } = this;
    const clips = await archive.reviewClips();
    // The run can be over by now, and another one can have brought its own.
    if (base && !this.isClosed && archive.current()) {
      this.clips = clips.filter(({ id }) => this.ids.has(id));
      this.phone.scan.look(archive, { clips: byNeed(this.clips, base), outcomes: base.outcomes }, 'import');
    }
  }

  /** An answer, an edit in Photos or a video that left the review. */
  private async readAgain() {
    await this.read();
    if (!this.isClosed && this.base && !this.resolve) {
      this.tell();
    }
  }

  hasLeft() {
    return !this.isStopped && this.phone.scan.importView().remaining.length > 0;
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

  now(): ImportCheck {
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
      withdrawn: this.withdrawn(),
    };
  }
  private withdrawn(): ReadonlySet<string> {
    const { base, clips, ids } = this;
    if (!base?.isLogbookKnown) {
      return new Set();
    }
    const now = this.match();
    return new Set([...divide(clips, ids, base).sure].filter((id) => now?.needLook.has(id)));
  }
  count(): PhaseCount {
    const { done, targets } = this.phone.scan.importView();
    return { done, total: targets.length };
  }
  /** The match with what the check found by now. It never makes a video sure that the logbook left open. */
  match(): RunMatch | null {
    const { base, clips, ids } = this;
    if (!base?.isLogbookKnown) {
      return base;
    }
    const { defaults, hints } = this.phone.scan.importView();
    return { ...base, ...divide(clips, ids, { matches: base.matches, outcomes: defaults }, hints) };
  }

  /** Stops the check too. */
  close() {
    this.isClosed = true;
    this.leaves.forEach((stop) => stop());
    this.leave();
    this.phone.scan.dropImport(this.archive);
  }
}
