import type { Archive } from '../archive';
import { endingScan } from '../ending-scan-engine';
import type { ReviewClip } from '../review';
import { divide } from './match-run';
import type { ImportCheck, PhaseCount, RunMatch, VideoCheck } from './state';

/** How long a phone that is too hot, or whose Vision stopped, is left alone before the next try. */
export const checkAgainMs = 60_000;

/** What the check of how videos end asks of the phone. Only iOS has one. */
export type CheckPorts = {
  scan: Pick<
    typeof endingScan,
    'state' | 'subscribe' | 'look' | 'known' | 'importView' | 'start' | 'clearRun' | 'dropImport' | 'putLast'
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
  private leaves: (() => void)[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly archive: Archive,
    private readonly phone: CheckPorts,
    private readonly app: FrontPorts,
    /** Whether a tap or a pick came just before. Asked once for each. */
    private readonly takeTap: () => boolean,
    private readonly onChange: () => void,
  ) {}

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
    if (base && archive.current()) {
      this.clips = clips.filter(({ id }) => this.ids.has(id));
      this.phone.scan.look(archive, { clips: byNeed(this.clips, base), outcomes: base.outcomes }, 'import');
    }
  }

  hasLeft() {
    return !this.isStopped && this.phone.scan.importView().remaining.length > 0;
  }

  /** Resolves when all of them were read, the climber stopped it, or the phone saves power. */
  follow(): Promise<void> {
    this.leave();
    const { scan } = this.phone;
    if (scan.state().run?.status === 'stopped') {
      // Of an earlier check.
      scan.clearRun();
    }
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.leaves = [
        scan.subscribe(() => this.decide()),
        this.app.subscribeFront(() => void this.start()),
        this.app.subscribeLibrary(() => void this.read().catch(() => {})),
      ];
      this.decide();
    });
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
    } else if (run?.status === 'stopped') {
      this.isStopped = true;
      this.end();
    } else if (!this.app.isInFront()) {
      this.wait('away');
    } else if (run?.asker !== 'import' || run.status === 'done') {
      void this.start();
    } else if (run.status === 'cooling') {
      this.wait('cooling', checkAgainMs);
    } else if (run.status === 'interrupted') {
      this.wait('busy', checkAgainMs);
    } else {
      // Set aside for the review, which says when it can go on.
      this.wait('busy');
    }
  }

  private wait(hold: ImportCheck['hold'], againAfterMs?: number) {
    this.hold = hold;
    clearTimeout(this.timer);
    if (againAfterMs !== undefined) {
      this.timer = setTimeout(() => void this.start(), againAfterMs);
    }
    this.onChange();
  }

  private async start() {
    const { scan, isLowPower } = this.phone;
    if (this.isStarting || !this.resolve || scan.state().isRunning) {
      return;
    }
    this.isStarting = true;
    const isLow = await isLowPower().catch(() => false);
    this.isStarting = false;
    if (!this.resolve || scan.state().isRunning) {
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

  private end(hold: ImportCheck['hold'] = null) {
    this.leave();
    this.wait(hold);
  }
  /** Nothing is followed any more. Whoever waited goes on. */
  private leave() {
    clearTimeout(this.timer);
    this.leaves.forEach((stop) => stop());
    this.leaves = [];
    const { resolve } = this;
    this.resolve = null;
    resolve?.();
  }

  putLast(id: string) {
    this.phone.scan.putLast(id);
  }

  now(): ImportCheck {
    const { checked, targets, hints } = this.phone.scan.importView();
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
    return { hold: this.hold, videos: new Map(targets.map(({ id }) => [id, stateOf(id)])), hints };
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
    this.leave();
    this.phone.scan.dropImport(this.archive);
  }
}
