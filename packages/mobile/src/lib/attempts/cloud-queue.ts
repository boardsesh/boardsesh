import {
  VideoLibraryError,
  type LibraryErrorCode,
  type VideoOpening,
} from '../../../modules/video-intake/src/library-contract';

/** Beside each other. More only share the same connection, and each of them then takes longer to be watchable. */
const atOnce = 2;

/** `unknown`: between two networks, and nothing large may slip out then. */
export type CloudNetwork = 'free' | 'data' | 'unknown' | 'offline';

/** Why one doesn't move. `data`: they are on mobile data, and nobody said that this one may cost them. */
export type CloudHold = 'offline' | 'data' | null;

export type CloudItem =
  | { state: 'waiting'; hold: CloudHold }
  /** `fraction` is null until the phone says how far it is. */
  | { state: 'fetching'; fraction: number | null }
  | { state: 'done' }
  | { state: 'failed'; code: LibraryErrorCode };

export type CloudRun = {
  /** In the order they were asked for. What is settled stays until the next run. */
  items: ReadonlyMap<string, CloudItem>;
};

type Ports = {
  /** Opens it over the network. The phone keeps what it fetched, so nobody holds on to it. */
  open: (id: string) => VideoOpening;
  /** Asked again when one fails, because the phone can tell us later than the video does. */
  network: () => Promise<CloudNetwork>;
  /** `isPaid`: they said yes to mobile data. */
  onDone: (id: string, isPaid: boolean) => void;
};
type AddOptions = {
  /** They said yes to mobile data for these, and for no others. */
  mayUseData?: boolean;
  /** Before everything that still waits, because they are looking at it. */
  first?: boolean;
};
type Flight = { opening: VideoOpening; wasAway: boolean };

const holds = {
  none: { state: 'waiting', hold: null },
  offline: { state: 'waiting', hold: 'offline' },
  data: { state: 'waiting', hold: 'data' },
} as const satisfies Record<string, CloudItem>;

export const isUnsettled = (item: CloudItem | undefined) => item?.state === 'waiting' || item?.state === 'fetching';

/** Videos on their way out of iCloud. No screen owns one, so they go on wherever the climber is in the app. */
export class CloudQueue {
  private readonly items = new Map<string, CloudItem>();
  private readonly flights = new Map<string, Flight>();
  private readonly listeners = new Set<() => void>();
  private shown: CloudRun = { items: new Map() };
  private network: CloudNetwork = 'unknown';
  /** What may come over mobile data. It holds until that video is in, or isn't wanted any more. */
  private readonly paid = new Set<string>();
  /** More is still being looked for, so what is in stays part of the count. */
  private keepers = 0;
  private isAway = false;
  private isClosed = false;

  constructor(private readonly ports: Ports) {}

  readonly current = () => this.shown;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** One that is on its way already stays where it is. */
  add(ids: readonly string[], { mayUseData = false, first = false }: AddOptions = {}) {
    if (this.isClosed || !ids.length) {
      return;
    }
    if (!this.isRunning()) {
      this.items.clear();
    }
    for (const id of ids) {
      if (!isUnsettled(this.items.get(id))) {
        this.items.delete(id);
        this.items.set(id, holds.none);
      }
      if (mayUseData) {
        this.paid.add(id);
      }
    }
    if (first) {
      this.putFirst(ids);
    }
    this.move();
  }

  /** Whatever of these still waits is next. Nothing that is on its way stops for it. */
  putFirst(ids: readonly string[]) {
    const isNext = new Set(ids.filter((id) => this.items.get(id)?.state === 'waiting'));
    if (isNext.size) {
      const others = [...this.items].filter(([id]) => !isNext.has(id));
      this.items.clear();
      isNext.forEach((id) => this.items.set(id, holds.none));
      others.forEach(([id, item]) => this.items.set(id, item));
      this.move();
    }
  }

  /** From here on it is one run, also when it is empty for a moment, until the answer is called. */
  keepOpen() {
    if (!this.isRunning()) {
      this.items.clear();
      this.show();
    }
    this.keepers += 1;
    let isOpen = true;
    return () => {
      this.keepers -= isOpen ? 1 : 0;
      isOpen = false;
    };
  }

  /** More can still join this run, so nobody knows how many there will be. */
  isOpen() {
    return this.keepers > 0;
  }

  isFull() {
    return [...this.items.values()].some((item) => item.state === 'failed' && item.code === 'full');
  }

  cancel(...ids: string[]) {
    for (const id of ids) {
      this.land(id);
      this.items.delete(id);
      this.paid.delete(id);
    }
    this.move();
  }

  cancelAll() {
    this.cancel(...this.items.keys());
  }

  setNetwork(network: CloudNetwork) {
    if (this.network === network) {
      return;
    }
    this.network = network;
    this.flights.forEach((_, id) => {
      if (this.holdOf(id)) {
        this.putBack(id);
      }
    });
    this.move();
  }

  /** In another app. What is on its way may finish, and nothing starts that iOS would stop halfway. */
  setAway(isAway: boolean) {
    this.isAway = isAway;
    if (isAway) {
      this.flights.forEach((flight) => {
        flight.wasAway = true;
      });
    }
    this.move();
  }

  close() {
    this.cancelAll();
    this.isClosed = true;
    this.listeners.clear();
  }

  private isRunning() {
    return this.isOpen() || [...this.items.values()].some(isUnsettled);
  }

  private holdOf(id: string): CloudHold {
    if (this.network === 'offline') {
      return 'offline';
    }
    return this.network === 'data' && !this.paid.has(id) ? 'data' : null;
  }

  private mayStart(id: string) {
    return !this.holdOf(id) && (this.network !== 'unknown' || this.paid.has(id));
  }

  /** Lets go of it. Whatever the phone still says about it is about something that nobody waits for. */
  private land(id: string) {
    const flight = this.flights.get(id);
    this.flights.delete(id);
    flight?.opening.release();
  }

  /** It keeps its place in the line. */
  private putBack(id: string) {
    this.land(id);
    this.items.set(id, holds.none);
  }

  private move() {
    for (const [id, item] of this.items) {
      if (this.isClosed || this.isAway || this.flights.size >= atOnce) {
        break;
      }
      if (item.state === 'waiting' && this.mayStart(id)) {
        this.start(id);
      }
    }
    this.show();
  }

  private start(id: string) {
    const flight: Flight = { opening: this.ports.open(id), wasAway: false };
    this.flights.set(id, flight);
    this.items.set(id, { state: 'fetching', fraction: null });
    flight.opening.onProgress((fraction) => {
      if (this.flights.get(id) === flight) {
        this.items.set(id, { state: 'fetching', fraction });
        this.show();
      }
    });
    flight.opening.opened.then(
      () => this.settle(id, flight, { state: 'done' }),
      (failure: unknown) => void this.fail(id, flight, failure),
    );
  }

  private settle(id: string, flight: Flight, item: CloudItem) {
    if (this.flights.get(id) !== flight) {
      return;
    }
    this.land(id);
    this.items.set(id, item);
    if (item.state === 'done') {
      this.ports.onDone(id, this.paid.has(id));
    }
    this.paid.delete(id);
    if (item.state === 'failed' && item.code === 'full') {
      this.stopWaiting(item);
    }
    this.move();
  }

  /** There is no room for the others either, and one after the other would only say the same. */
  private stopWaiting(why: CloudItem) {
    for (const [id, item] of this.items) {
      if (item.state === 'waiting') {
        this.items.set(id, why);
        this.paid.delete(id);
      }
    }
  }

  private async fail(id: string, flight: Flight, failure: unknown) {
    const code = failure instanceof VideoLibraryError ? failure.code : 'unreadable';
    const network = await this.ports.network().catch(() => this.network);
    if (this.flights.get(id) !== flight) {
      return;
    }
    // The signal went, or iOS stopped it while they were in another app. Neither says anything about the video.
    const isInterrupted = network === 'offline' || flight.wasAway;
    if (isInterrupted && (code === 'offline' || code === 'unreadable' || code === 'cancelled')) {
      this.putBack(id);
      this.setNetwork(network);
      this.move();
      return;
    }
    this.settle(id, flight, { state: 'failed', code });
  }

  private show() {
    for (const [id, item] of this.items) {
      if (item.state === 'waiting') {
        this.items.set(id, holds[this.holdOf(id) ?? 'none']);
      }
    }
    this.shown = { items: new Map(this.items) };
    this.listeners.forEach((listener) => listener());
  }
}
