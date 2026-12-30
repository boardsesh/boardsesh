import { hasDetail, isSameLook, readKeptLooks, withoutDetail } from './kept-looks';
import type { Look } from './watch-look';

/** What the server takes at a time. */
const MOST_AT_A_TIME = 50;
/** An evening without a signal. After that the oldest go first. */
const MOST_KEPT = 100;
/** Swiping through ten videos is one or two requests, not ten. */
export const GATHER_MS = 10_000;

export type WatchQueueIO = {
  storage: { read: () => string | null; write: (looks: string) => void; remove: () => void };
  /** Has to throw when the server didn't take them. */
  send: (looks: readonly Look[], sentAt: string, signal: AbortSignal) => Promise<unknown>;
  now: () => number;
  /** The account's number, which is another one after every sign-in and sign-out. */
  generation: () => number;
  /** Whether the token on this phone is this account's. */
  isSignedInAs: (account: string) => Promise<boolean>;
  /** Whether how they watch may be told. Unknown until the server has said so since the app started. */
  mayTellHow: () => 'yes' | 'no' | 'unknown';
};

/**
 * The looks that still have to go to the server, for the account that is signed in. A look stays until the
 * server took it, so a gym without a signal loses little. Nobody hears about it when that fails.
 *
 * Whatever empties this also starts a new `round`: what is on its way then can't put anything back.
 */
export class WatchQueue {
  private account: string | null = null;
  private generation = -1;
  private isOff = false;
  private turns = 0;
  private looks: readonly Look[] = [];
  private round = 0;
  private sending: { round: number; stop: AbortController } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly io: WatchQueueIO) {}

  /** Who is signed in, or null. What another account left on this phone goes. */
  setAccount(account: string | null) {
    this.startOver();
    this.turns += 1;
    this.account = account;
    this.generation = this.io.generation();
    const stored = account === null ? null : this.io.storage.read();
    const kept = account === null ? null : readKeptLooks(stored, account);
    if (stored !== null && !kept) {
      this.io.storage.remove();
    }
    this.looks = kept && !kept.isOff ? kept.looks : [];
    this.become(kept?.isOff ?? false);
    this.flush();
  }

  /** Whether this phone thinks the history is off. */
  get thinksItIsOff(): boolean {
    return this.isOff;
  }

  /** Calls each time `thinksItIsOff` changes. Returns the way to stop. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Another number after every turn of the switch and for every account, so an older answer can be told by it. */
  get switched(): number {
    return this.turns;
  }

  /** `generation` is of the account that watched. Only the one that is signed in keeps anything. */
  keep(look: Look, generation: number) {
    if (this.account === null || this.isOff || generation !== this.generation || !this.isCurrent()) {
      return;
    }
    this.looks = [...this.looks, look].slice(-MOST_KEPT);
    this.store();
    this.timer ??= setTimeout(() => this.flush(), GATHER_MS);
  }

  /** Sends what there is now, unless it is being sent. Never throws. */
  flush() {
    this.stopTimer();
    if (this.looks.length > 0 && !this.sending) {
      void this.sendAll();
    }
  }

  /** They cleared it. */
  empty() {
    this.startOver();
    this.looks = [];
    this.store();
  }

  /** The switch, here or by what the server says. Off also empties it. */
  setOff(isOff: boolean) {
    this.turns += 1;
    if (isOff === this.isOff) {
      return;
    }
    this.isOff = isOff;
    this.empty();
    this.tell();
  }

  /** How they watch may not be told. That they watched something stays. */
  dropDetail() {
    if (this.looks.some(hasDetail)) {
      this.looks = this.looks.map(withoutDetail);
      this.store();
    }
  }

  /** The account is leaving. Nothing of it stays on this phone. */
  forget() {
    this.startOver();
    this.turns += 1;
    this.account = null;
    this.looks = [];
    this.io.storage.remove();
    this.become(false);
  }

  private become(isOff: boolean) {
    if (isOff !== this.isOff) {
      this.isOff = isOff;
      this.tell();
    }
  }

  private tell() {
    this.listeners.forEach((listener) => listener());
  }

  private isCurrent() {
    return this.io.generation() === this.generation;
  }

  private startOver() {
    this.round += 1;
    this.stopTimer();
    this.sending?.stop.abort();
    this.sending = null;
  }

  private stopTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private store() {
    if (this.account === null) {
      return;
    }
    if (this.looks.length === 0 && !this.isOff) {
      this.io.storage.remove();
    } else {
      this.io.storage.write(JSON.stringify({ account: this.account, isOff: this.isOff, looks: this.looks }));
    }
  }

  private async sendAll() {
    const { round, account } = this;
    const sending = { round, stop: new AbortController() };
    this.sending = sending;
    const isOurs = () => round === this.round && this.isCurrent();
    try {
      while (this.looks.length > 0 && account !== null) {
        if (!(await this.io.isSignedInAs(account)) || !isOurs()) {
          return;
        }
        const batch = this.looks.slice(0, MOST_AT_A_TIME);
        const mayTell = this.io.mayTellHow();
        if (mayTell === 'unknown' && batch.some(hasDetail)) {
          return;
        }
        const sentAt = new Date(this.io.now()).toISOString();
        await this.io.send(mayTell === 'yes' ? batch : batch.map(withoutDetail), sentAt, sending.stop.signal);
        if (!isOurs()) {
          return;
        }
        this.looks = this.looks.filter((look) => !batch.some((sent) => isSameLook(sent, look)));
        this.store();
      }
    } catch {
      // They stay, for the next look, the next signal or the next start. There is nothing for the climber to
      // do about it, and an error report would say what they watched.
    } finally {
      if (this.sending === sending) {
        this.sending = null;
      }
    }
  }
}
