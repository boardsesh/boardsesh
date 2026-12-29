import type { CloudDownloads } from '../cloud-downloads';
import type { PhaseCount } from './state';

type Downloads = Pick<CloudDownloads, 'gather' | 'isGathering' | 'subscribe' | 'allowData' | 'cancelAll'> & {
  queue: Pick<CloudDownloads['queue'], 'current' | 'subscribe'>;
};

/** The videos of one run that are only in iCloud. The queue fetches them, and this follows how far it is. */
export class CloudWatch {
  private ids: readonly string[] = [];
  private scope = '';
  private round = 0;
  /** The queue forgets what is settled as soon as something else is asked for. */
  private readonly seen = new Set<string>();
  private readonly fetched = new Set<string>();
  private leave: (() => void) | null = null;
  private resolve: (() => void) | null = null;

  constructor(
    private readonly downloads: Downloads,
    private readonly runId: string,
    private readonly onChange: () => void,
  ) {}

  /** Resolves when nothing moves: all of them are in, or the rest waits for a network that they may use. */
  fetch(ids: readonly string[]): Promise<void> {
    this.close();
    this.ids = ids;
    this.round += 1;
    this.scope = `import/${this.runId}/${this.round}`;
    const { downloads } = this;
    // The queue tells about a new run before it is known that these are being looked for.
    let isAsked = false;
    const listen = () => {
      if (isAsked) {
        this.look();
      }
    };
    const leaves = [downloads.subscribe(listen), downloads.queue.subscribe(listen)];
    this.leave = () => leaves.forEach((stop) => stop());
    return new Promise((resolve) => {
      this.resolve = resolve;
      downloads.gather(this.scope, ids, false);
      isAsked = true;
      this.look();
    });
  }

  allowData() {
    this.downloads.allowData(this.scope, this.ids);
  }
  stop() {
    this.close();
    if (this.ids.length) {
      this.downloads.cancelAll(this.scope, this.ids);
    }
  }
  /** What is on its way goes on, and nobody follows it here. */
  close() {
    this.leave?.();
    this.leave = null;
    this.resolve?.();
    this.resolve = null;
  }

  count(): PhaseCount {
    return { done: this.fetched.size, total: this.seen.size };
  }
  /** How many wait because the phone is on mobile data. */
  heldForData() {
    return this.items().filter((item) => item?.state === 'waiting' && item.hold === 'data').length;
  }

  private items() {
    const { items } = this.downloads.queue.current();
    return this.ids.map((id) => items.get(id));
  }
  private look() {
    let isMoving = this.downloads.isGathering(this.scope);
    this.items().forEach((item, index) => {
      if (item) {
        this.seen.add(this.ids[index]);
      }
      if (item?.state === 'done') {
        this.fetched.add(this.ids[index]);
      }
      isMoving ||= item?.state === 'fetching' || (item?.state === 'waiting' && item.hold === null);
    });
    if (!isMoving) {
      this.resolve?.();
      this.resolve = null;
    }
    this.onChange();
  }
}
