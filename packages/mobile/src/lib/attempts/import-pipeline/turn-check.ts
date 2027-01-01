import { LONGEST_MS } from '@boardsesh/video-edit';
import type { Archive } from '../archive';
import type { CheckContext } from '../check-questions/types';
import type { readTurns } from '../read-ending';
import type { ReviewClip } from '../review';
import { VisionStops } from '../scan-loop';
import { isPhoneNeeded, onOtherPhoneRequest, subscribePhoneNeeded } from '../scan-rests';
import { sameTurnSource, type TurnSuggestions } from '../turns';

/** How long a phone that is too hot, or whose Vision stopped, is left alone before the next try. */
export const lookAgainMs = 60_000;

/** What looking for several tries in one video asks of the phone. */
export type TurnPorts = { canRead: (clip: ReviewClip) => boolean; read: typeof readTurns };
type AppPorts = {
  isInFront: () => boolean;
  subscribeFront: (onFront: () => void) => () => void;
  subscribeAway: (onAway: () => void) => () => void;
  isLowPower: () => Promise<boolean>;
};
type Found = NonNullable<CheckContext['turns']>;

/**
 * Looks for several tries in the videos of one run that are too long for one post, so that they are asked about
 * splitting. In memory only: after a restart the videos that still wait are looked at again.
 */
export class TurnCheck {
  /** Of the videos that were looked at, also when nothing was found. Of the version that they were then. */
  private readonly known = new Map<string, { source: ReviewClip; turns: TurnSuggestions }>();
  /** Another one after every change to it, and only then. */
  found: Found = new Map();
  private waiting: readonly ReviewClip[] = [];
  /** Nobody waits for the rest. */
  private hasGivenUp = false;
  private reading: Promise<void> | null = null;
  private readonly stops = new VisionStops();
  private readonly over = new AbortController();
  /** Of the video that is being read. */
  private look: AbortController | null = null;

  constructor(
    private readonly archive: Archive,
    private readonly phone: TurnPorts,
    private readonly app: AppPorts,
    private readonly onChange: () => void,
  ) {}

  /** The videos in review that it is about. */
  bring(clips: readonly ReviewClip[]) {
    let isStale = false;
    for (const clip of clips) {
      const known = this.known.get(clip.id);
      if (known && !sameTurnSource(clip, known.source)) {
        isStale = this.known.delete(clip.id);
      }
    }
    if (isStale) {
      this.tell();
    }
    this.waiting = clips;
  }
  private tell() {
    const those = [...this.known].filter(([, { turns }]) => turns.breaks.length > 0);
    this.found = new Map(those.map(([id, { turns }]) => [id, turns]));
  }

  private left() {
    return this.waiting.filter(
      (clip) =>
        // Its result is the climber's own word, so it isn't taken for several tries any more.
        (!clip.outcome || clip.isPutBack) &&
        // It was split, or is a part of one.
        !clip.needsConfirmation &&
        clip.durationMs > LONGEST_MS &&
        !this.known.has(clip.id) &&
        this.phone.canRead(clip),
    );
  }
  hasLeft() {
    return !this.over.signal.aborted && this.left().length > 0;
  }
  /** It still has to be looked at, so it can't be filed yet. Not for a look that may never come. */
  holds(id: string) {
    return !this.hasGivenUp && this.left().some((clip) => clip.id === id);
  }
  expect() {
    this.hasGivenUp = false;
  }
  letGo() {
    this.hasGivenUp = true;
  }

  /** Resolves when all of them were looked at, or the phone can't do it now. */
  follow(): Promise<void> {
    this.reading ??= this.readAll().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  private async readAll() {
    const { signal } = this.over;
    while (this.hasLeft() && (await this.isReady())) {
      // Answered or taken out while it waited.
      const [clip] = this.left();
      if (!clip || signal.aborted || !this.archive.current()) {
        break;
      }
      if (!this.app.isInFront() || isPhoneNeeded()) {
        continue;
      }
      const look = new AbortController();
      this.look = look;
      const interrupt = () => look.abort();
      const leaveApp = this.app.subscribeAway(interrupt);
      const leavePhone = onOtherPhoneRequest(look.signal, interrupt);
      let scan;
      try {
        scan = await this.phone.read(this.archive, clip, look.signal, LONGEST_MS).catch(() => undefined);
      } finally {
        leavePhone();
        leaveApp();
        this.look = null;
      }
      if (signal.aborted || !this.archive.current()) {
        break;
      }
      if (look.signal.aborted || !this.waiting.some((current) => sameTurnSource(current, clip))) {
        // An interrupted read or an edit during it says nothing about the movie that is waiting now.
        continue;
      }
      const isHot = scan?.breaks === 'cooling';
      if (isHot || scan?.issue === 'interrupted') {
        if (!this.app.isInFront()) {
          // The app was left meanwhile. That says nothing about the video.
          continue;
        }
        if (!this.stops.isLastOf(clip)) {
          await this.rest();
          continue;
        }
        if (isHot) {
          break;
        }
      }
      // One that can't be looked at is asked about as one try.
      const breaks = scan && typeof scan.breaks !== 'string' ? scan.breaks : [];
      this.known.set(clip.id, { source: clip, turns: { breaks, openedMs: scan?.openedMs } });
      this.tell();
      this.onChange();
    }
    this.letGo();
  }

  /** In front, and with nothing else that needs the same parts of the phone. False in Low Power Mode and once it is over. */
  private async isReady() {
    while (!this.over.signal.aborted) {
      if (!this.app.isInFront()) {
        await this.until(this.app.subscribeFront);
      } else if (isPhoneNeeded()) {
        await this.until(subscribePhoneNeeded);
      } else {
        if (await this.app.isLowPower().catch(() => false)) {
          return false;
        }
        // They can have left while the phone answered, and there was no read to interrupt yet.
        if (this.app.isInFront() && !isPhoneNeeded()) {
          return !this.over.signal.aborted;
        }
      }
    }
    return false;
  }
  private rest() {
    return this.until((goOn) => {
      const timer = setTimeout(goOn, lookAgainMs);
      return () => clearTimeout(timer);
    });
  }
  private until(subscribe: (goOn: () => void) => () => void) {
    const { signal } = this.over;
    return new Promise<void>((resolve) => {
      const goOn = () => {
        signal.removeEventListener('abort', goOn);
        leave();
        resolve();
      };
      const leave = subscribe(goOn);
      signal.addEventListener('abort', goOn);
    });
  }

  /** Stops the read that is on its way and keeps nothing of it. The next one waits until the app has room again. */
  interrupt() {
    this.look?.abort();
  }

  close() {
    this.letGo();
    this.over.abort();
    this.interrupt();
  }
}
