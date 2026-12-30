// A phone made by hand for the tests of the card that keeps posts running: the system's card, the run of posts,
// the cut and the app.

import type { Transfer, Upload } from '../background-card';
import type { ExpiredReason } from '../../background-work/share-work';
import type { KeepRunningIO } from '../background-work';
import type { PostView } from '../post-views';
import type { PostingNow } from '../posting-now';
import { CLIMB } from './fake-phone';
export const run = (change: Partial<PostingNow> = {}): PostingNow => ({
  line: 'posting',
  number: 1,
  total: 1,
  onTheirWay: 1,
  failed: 0,
  preparing: 0,
  waiting: 0,
  percent: null,
  ...change,
});
export const sending = (id: string, bytes: number, landed: number | null, kind = 'uploading') =>
  ({ id, bytes, landed, stage: { kind } }) as Upload;
export const upOn = (name: string) => ({ id: name, climb: { ...CLIMB, name } }) as unknown as PostView;
/** Lets a promise that is already settled be heard. */
export const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export type Options = { isAvailable?: boolean; isFront?: boolean; says?: boolean };

/** A phone with the system's card, the run of posts and the app, all by hand. */
export function phone({ isAvailable = true, isFront = true, says = true }: Options = {}) {
  const heard: string[] = [];
  const heardBytes: (Transfer & { channel?: string; tapUrl?: string })[] = [];
  const listeners = {
    posting: new Set<() => void>(),
    app: new Set<() => void>(),
    cut: new Set<() => void>(),
    waits: new Set<() => void>(),
  };
  const done = new Set<(up: readonly PostView[]) => void>();
  const expired = new Set<(reason: ExpiredReason) => void>();
  const asked = new Set<() => void>();
  const state = {
    posting: null as PostingNow | null,
    /** Only where the card is about fewer of them. */
    card: null as PostingNow | null,
    isFront,
    isAway: !isFront,
    cut: 0,
    cutWaits: false,
    uploads: [] as Upload[],
    says,
  };
  const add = <Listener>(to: Set<Listener>, listener: Listener) => {
    to.add(listener);
    return () => void to.delete(listener);
  };
  const io: KeepRunningIO = {
    work: {
      isAvailable: () => isAvailable,
      begin: async ({ subtitle, channel, tapUrl, transfer }) => {
        heard.push(`begin ${subtitle}`);
        heardBytes.push({ ...transfer, channel, tapUrl });
        return state.says;
      },
      update: ({ fraction, subtitle, transfer }) => {
        heard.push(`update ${Math.floor(fraction * 100)} ${subtitle}`);
        heardBytes.push(transfer);
      },
      end: (succeeded) => heard.push(`end ${succeeded ? 'done' : 'not done'}`),
      onExpired: (listener) => add(expired, listener),
    },
    posting: {
      now: () => state.posting,
      subscribe: (listener) => add(listeners.posting, listener),
      onDone: (listener) => add(done, listener),
    },
    card: {
      now: () => state.card ?? state.posting,
      subscribe: (listener) => add(listeners.posting, listener),
      uploads: () => state.uploads,
    },
    cut: {
      done: () => state.cut,
      subscribe: (listener) => add(listeners.cut, listener),
      waitsForApp: () => state.cutWaits,
      subscribeWaits: (listener) => add(listeners.waits, listener),
    },
    asked: (listener) => add(asked, listener),
    app: {
      isFront: () => state.isFront,
      isAway: () => state.isAway,
      subscribe: (listener) => add(listeners.app, listener),
    },
    words: ({ line, number, total, percent }) => ({
      title: 'Posting to Boardsesh',
      subtitle: `${line} ${number} of ${total} ${percent ?? 0}`,
    }),
    channel: () => 'In progress',
    notify: (notice) => void heard.push(`notify ${JSON.stringify(notice)}`),
  };
  return {
    heard,
    heardBytes,
    io,
    /** What the upload queue holds. Heard with the next `posts`. */
    holds(uploads: Upload[]) {
      state.uploads = uploads;
    },
    /** A cut that died with the app away starts or stops waiting for the climber. */
    async cutWaits(isWaiting: boolean) {
      state.cutWaits = isWaiting;
      listeners.waits.forEach((listener) => listener());
      await flush();
    },
    async posts(posting: PostingNow | null, up: readonly PostView[] = [], card: PostingNow | null = null) {
      state.posting = posting;
      state.card = card;
      listeners.posting.forEach((listener) => listener());
      if (up.length > 0) {
        done.forEach((listener) => listener(up));
      }
      await flush();
    },
    /** In front, or in another app. */
    /** The climber taps Post, Try again or answers about mobile data. */
    async tap() {
      asked.forEach((listener) => listener());
      await flush();
    },
    async front(isNowFront: boolean) {
      state.isFront = isNowFront;
      state.isAway = !isNowFront;
      listeners.app.forEach((listener) => listener());
      await flush();
    },
    /** Under Control Center or the phone's own sheet: not in front, and not away either. */
    async underCover() {
      state.isFront = false;
      state.isAway = false;
      listeners.app.forEach((listener) => listener());
      await flush();
    },
    cutTo(fraction: number) {
      state.cut = fraction;
      listeners.cut.forEach((listener) => listener());
    },
    expire() {
      expired.forEach((listener) => listener('system'));
    },
    refuse() {
      state.says = false;
    },
  };
}
