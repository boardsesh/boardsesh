import type { Reading } from './ending-scan-readings';
import type { ReviewClip } from './review';
import { storedReadings } from './stored-endings';
import type { Archive } from './use-archive';

/** A screen failed on what was brought back. That says nothing about the archive, so it is reported as what it is. */
function failedToShow(error: unknown) {
  void import('../error-reporting')
    .then(({ reportHandledError }) => reportHandledError(error, { tags: { source: 'ending-scan', op: 'show' } }))
    .catch(() => {});
}

/** Brings back what an earlier check found about videos. Each version is only looked up once. */
export class StoredLookup {
  /** The videos that were looked up in the archive, each with the version it had then. */
  private asked = new Map<string, number | undefined>();
  /** What the archive still has to answer. */
  private pending: Promise<unknown> | null = null;

  constructor(private readonly onFound: (stored: ReadonlyMap<string, Reading>) => void) {}

  ask(archive: Archive, clips: readonly ReviewClip[]) {
    const { asked } = this;
    const wanted = clips.filter(({ id, sourceRevision }) => !(asked.has(id) && asked.get(id) === sourceRevision));
    if (!wanted.length) {
      return;
    }
    wanted.forEach(({ id, sourceRevision }) => asked.set(id, sourceRevision));
    const answer = storedReadings(archive, wanted).then((stored) => {
      if (asked === this.asked && archive.current() && stored.size) {
        this.onFound(stored);
      }
    });
    // Never rejects, because a check waits for it. An archive that can't be read answers with nothing, so what
    // arrives here was thrown by whoever listens.
    const all = Promise.all([this.pending, answer])
      .catch(failedToShow)
      .then(() => {
        if (this.pending === all) {
          this.pending = null;
        }
      });
    this.pending = all;
  }

  /** Undefined at once when nothing is asked. */
  settled(): Promise<void> | undefined {
    const { pending } = this;
    return pending ? pending.then(() => this.settled()) : undefined;
  }

  forget() {
    this.asked = new Map();
    this.pending = null;
  }
}
