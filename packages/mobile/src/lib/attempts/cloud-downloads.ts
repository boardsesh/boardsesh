import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import { VideoLibraryError } from '../../../modules/video-intake/src/library-contract';
import { isMetered } from '../connectivity/metered';
import type { Archive } from './archive';
import { CloudQueue, isUnsettled, type CloudNetwork } from './cloud-queue';

const networkOf = (state: NetInfoState): CloudNetwork => {
  if (state.type === 'none' || state.isConnected === false) {
    return 'offline';
  }
  if (state.type === 'unknown') {
    return 'unknown';
  }
  return isMetered(state) ? 'data' : 'free';
};
/** Asks the phone. `NetInfo.fetch` answers with what it heard last, which can be from before a trip to another app. */
const readNetwork = async () => networkOf(await NetInfo.refresh());

/** A video that is here can be gone from the phone later. One that isn't is asked about whenever they come back. */
const knownForMs = 10 * 60 * 1000;
/** Photos doesn't always answer. */
const waitMs = 5000;

/** From this many on a list says something about them. One has its own button where it plays. */
export const worthSaying = 2;

/** Every video of a list, on its way into the queue. */
type Gathering = { ids: readonly string[]; mayUseData: boolean; leaving: AbortController; letGo: () => void };

/** The queue of one account, and which of its videos the phone says are only in iCloud. */
export class CloudDownloads {
  readonly queue: CloudQueue;
  /** With whether they said yes to mobile data for it. */
  private readonly fetched = new Map<string, boolean>();
  private inCloud: ReadonlySet<string> = new Set();
  /** When the phone last said something about it, or stayed silent. */
  private readonly asked = new Map<string, number>();
  /** What the phone ever gave an answer about. It can be an old one. */
  private readonly answered = new Set<string>();
  private readonly gatherings = new Map<string, Gathering>();
  /** On screen, with how many rows show it. Those are asked about first. */
  private readonly inSight = new Map<string, number>();
  private visit = 0;
  private asking: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<() => void>();
  private stopListening: (() => void) | null = null;
  private isClosed = false;

  constructor(private readonly archive: Archive) {
    this.queue = new CloudQueue({
      open: (id) => archive.openVideo(id, { network: true }),
      network: readNetwork,
      onDone: (id, isPaid) => {
        this.fetched.set(id, isPaid);
        this.asked.set(id, Date.now());
        this.answer(id, false);
      },
    });
  }

  add(ids: readonly string[], options?: { mayUseData?: boolean; first?: boolean }) {
    this.listen();
    this.queue.add(ids, options);
  }

  cancel(...ids: string[]) {
    ids.forEach((id) => this.fetched.delete(id));
    this.queue.cancel(...ids);
  }

  /** These never change while nothing is new, so a screen can wait for them. */
  readonly cloudOnly = () => this.inCloud;
  readonly visits = () => this.visit;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * Finds out which of these are only in iCloud. The phone only says so when a video is opened, so they go one at a
   * time, and never over the network. Of `rest`, which the list has not read yet, it only looks for enough to say that
   * there are some.
   */
  async find(ids: readonly string[], signal: AbortSignal, rest: readonly string[] = []) {
    this.listen();
    while (this.mayAsk(signal)) {
      const open = ids.filter((id) => !this.isKnown(id));
      const next = open.find((id) => this.inSight.has(id)) ?? open[0];
      if (next === undefined) {
        break;
      }
      await this.ask(next, signal);
    }
    const count = () => [...ids, ...rest].filter((id) => this.inCloud.has(id)).length;
    let found = count();
    for (const id of rest) {
      if (!this.mayAsk(signal)) {
        return;
      }
      const isWanted = this.inCloud.has(id) || (found < worthSaying && !this.answered.has(id));
      if (isWanted && !this.isKnown(id)) {
        await this.ask(id, signal);
        found = count();
      }
    }
  }

  /**
   * Gets every one of `ids` that is only in iCloud. What is known goes into the queue at once, and the others as the
   * phone says so. It belongs to no screen, and goes on until it is through, stopped, or the phone is full.
   */
  gather(scope: string, ids: readonly string[], mayUseData: boolean) {
    if (this.isClosed || this.gatherings.has(scope)) {
      return;
    }
    this.listen();
    const { items } = this.queue.current();
    const known = ids.filter((id) => this.inCloud.has(id) || items.get(id)?.state === 'failed');
    const gathering = { ids, mayUseData, leaving: new AbortController(), letGo: this.queue.keepOpen() };
    this.gatherings.set(scope, gathering);
    this.add(known, { mayUseData });
    this.changed();
    void this.walk(ids, new Set(known), gathering).finally(() => {
      if (this.gatherings.get(scope) === gathering) {
        this.stopGathering(scope);
      }
    });
  }

  private async walk(ids: readonly string[], known: ReadonlySet<string>, gathering: Gathering) {
    const { signal } = gathering.leaving;
    for (const id of ids) {
      if (!this.mayAsk(signal) || this.queue.isFull()) {
        return;
      }
      if (known.has(id) || isUnsettled(this.queue.current().items.get(id))) {
        continue;
      }
      // They can leave the app in the middle of a question, and then its answer is not used.
      for (let turn = 0; turn < 2 && this.mayAsk(signal) && !this.isKnown(id); turn += 1) {
        await this.ask(id, signal);
      }
      if (this.mayAsk(signal) && !this.queue.isFull() && this.inCloud.has(id)) {
        this.add([id], { mayUseData: gathering.mayUseData });
      }
    }
  }

  readonly isGathering = (scope: string) => this.gatherings.has(scope);

  /** What is in the queue already stays there. */
  stopGathering(scope: string) {
    const gathering = this.gatherings.get(scope);
    if (gathering) {
      this.gatherings.delete(scope);
      gathering.leaving.abort();
      gathering.letGo();
      this.changed();
    }
  }

  /** All of a list, with what is still being looked for. */
  cancelAll(scope: string, ids: readonly string[]) {
    this.stopGathering(scope);
    const { items } = this.queue.current();
    this.cancel(...ids.filter((id) => isUnsettled(items.get(id))));
  }

  /**
   * Everything on its way, whichever list or page asked for it. What is in or failed stays as it is. So does the work
   * for `kept`: those videos, and every search that is only about them.
   */
  stopAll(kept: ReadonlySet<string> = new Set()) {
    const others = [...this.gatherings].filter(([, { ids }]) => ids.some((id) => !kept.has(id)));
    others.forEach(([scope]) => this.stopGathering(scope));
    const { items } = this.queue.current();
    this.cancel(...[...items].flatMap(([id, item]) => (isUnsettled(item) && !kept.has(id) ? [id] : [])));
  }

  /** They said yes to mobile data for this batch, also for those of it that are still being looked for. */
  allowData(scope: string, ids: readonly string[]) {
    const gathering = this.gatherings.get(scope);
    if (gathering) {
      gathering.mayUseData = true;
    }
    const { items } = this.queue.current();
    this.add(
      ids.filter((id) => isUnsettled(items.get(id))),
      { mayUseData: true },
    );
  }

  /** How many the phone gave an answer about, which only grows. */
  readonly answers = () => this.answered.size;
  readonly isAnswered = (id: string) => this.answered.has(id);

  private mayAsk(signal: AbortSignal) {
    return !signal.aborted && !this.isClosed && this.archive.current();
  }

  /** One question at a time, whoever asks. Two lists take turns. */
  private ask(id: string, signal: AbortSignal) {
    this.asking = this.asking
      .then(async () => {
        if (this.mayAsk(signal) && !this.isKnown(id)) {
          await this.findOne(id, signal);
        }
      })
      // The next question still gets its turn, and this one isn't asked over and over.
      .catch(() => void this.asked.set(id, Date.now()));
    return this.asking;
  }

  /** While a row is on screen. */
  see(id: string) {
    this.inSight.set(id, (this.inSight.get(id) ?? 0) + 1);
    return () => {
      const rows = (this.inSight.get(id) ?? 1) - 1;
      if (rows) {
        this.inSight.set(id, rows);
      } else {
        this.inSight.delete(id);
      }
    };
  }

  private isKnown(id: string) {
    const at = this.asked.get(id);
    return at !== undefined && Date.now() - at < knownForMs;
  }

  private async findOne(id: string, signal: AbortSignal) {
    const { visit } = this;
    const opening = this.archive.openVideo(id, { network: false });
    let giveUp = () => {};
    const silence = new Promise<null>((resolve) => {
      giveUp = () => resolve(null);
    });
    const timer = setTimeout(giveUp, waitMs);
    signal.addEventListener('abort', giveUp);
    try {
      const isInCloud = await Promise.race([
        silence,
        opening.opened.then(
          () => false,
          (failure: unknown) => failure instanceof VideoLibraryError && failure.code === 'cloud',
        ),
      ]);
      if (this.visit !== visit || signal.aborted) {
        return;
      }
      this.asked.set(id, Date.now());
      if (isInCloud !== null) {
        this.answer(id, isInCloud);
      }
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', giveUp);
      opening.release();
    }
  }

  /**
   * For one that came in a moment ago, in case the phone didn't keep it. Once: what they said about that download
   * says nothing about the next one. Anything else stays off the network.
   */
  readonly mayFetchAgain = async (id: string) => {
    const isPaid = this.fetched.get(id);
    if (isPaid === undefined || (!isPaid && (await readNetwork()) !== 'free')) {
      return false;
    }
    return this.fetched.delete(id);
  };

  wasFetched(id: string) {
    return this.fetched.has(id);
  }

  close() {
    this.isClosed = true;
    this.stopListening?.();
    [...this.gatherings.keys()].forEach((scope) => this.stopGathering(scope));
    this.queue.close();
    this.listeners.clear();
  }

  /** They can have left the Wi-Fi meanwhile, so nothing starts before the phone says what it is on now. */
  private async comeBack(visit: number) {
    const network = await readNetwork().catch(() => 'unknown' as const);
    if (this.visit === visit && !this.isClosed) {
      this.queue.setNetwork(network);
      this.queue.setAway(false);
    }
  }

  private changed() {
    this.listeners.forEach((listener) => listener());
  }

  private answer(id: string, isInCloud: boolean) {
    const isNew = !this.answered.has(id);
    this.answered.add(id);
    if (!this.mark(id, isInCloud) && isNew) {
      this.changed();
    }
  }

  private mark(id: string, isInCloud: boolean) {
    const isNews = this.inCloud.has(id) !== isInCloud;
    if (isNews) {
      const next = new Set(this.inCloud);
      if (isInCloud) {
        next.add(id);
      } else {
        next.delete(id);
      }
      this.inCloud = next;
      this.changed();
    }
    return isNews;
  }

  private listen() {
    if (this.stopListening || this.isClosed) {
      return;
    }
    const stopNetwork = NetInfo.addEventListener((state) => this.queue.setNetwork(networkOf(state)));
    this.queue.setAway(AppState.currentState === 'background');
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'inactive') {
        return;
      }
      this.visit += 1;
      if (state === 'background') {
        this.queue.setAway(true);
        return;
      }
      void this.comeBack(this.visit);
      this.inCloud.forEach((id) => this.asked.delete(id));
      this.changed();
    });
    this.stopListening = () => {
      stopNetwork();
      app.remove();
    };
  }
}

const downloads = new WeakMap<Archive, CloudDownloads>();

export function cloudDownloads(archive: Archive): CloudDownloads {
  const known = downloads.get(archive);
  if (known) {
    return known;
  }
  const made = new CloudDownloads(archive);
  downloads.set(archive, made);
  return made;
}

/** With the account. Nothing of theirs goes on after that. */
export const closeCloudDownloads = (archive: Archive) => downloads.get(archive)?.close();
