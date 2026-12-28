// What the system's card says about all that a climber is posting, as plain numbers: the words are the caller's.

import type { PostView } from './post-views';
import type { PostingNow } from './posting-now';
import type { VideoPost } from './video-post';

/**
 * How far the whole run is, from 0 to 1. Each video counts twice: once for being made ready and once for going up.
 * One that needed no cut has the first half as soon as it is in the upload queue. The card never goes back, so a
 * failure that takes a video out of the run only holds it still for a while.
 */
export function cardFraction({ total, preparing, percent }: PostingNow, cutDone: number): number {
  if (total <= 0) {
    return 0;
  }
  const madeReady = total - preparing + (preparing > 0 ? cutDone : 0);
  const sent = ((percent ?? 0) * total) / 100;
  return Math.min(1, Math.max(0, (madeReady + sent) / (2 * total)));
}

/**
 * Nothing moves without the climber, or nothing is left at all. A cut that died with the app away waits for them too,
 * and so does every video behind it to be made ready: the jobs make one at a time.
 */
export const isStill = (posting: PostingNow | null, cutWaits = false): boolean =>
  posting === null || posting.onTheirWay <= posting.waiting + (cutWaits ? posting.preparing : 0);

/** What a job has to send and has sent, in bytes. `total` is null while a video is still made ready: its size is not known. */
export type Transfer = { total: number | null; sent: number };

export type Upload = Pick<VideoPost, 'id' | 'bytes' | 'landed' | 'stage'>;

const SENDING: ReadonlySet<Upload['stage']['kind']> = new Set(['copying', 'uploading']);

/**
 * Counts the bytes for one job (Android asks for them, `JobInfo.setEstimatedNetworkBytes`). Only what goes up while
 * it runs: a video counts from what had landed when the job first saw it. One that went up counts whole; one that
 * failed, was taken back or left the queue counts what it sent. What is sent never goes down.
 */
export function tallyTransfer() {
  const seen = new Map<string, { from: number; bytes: number; sent: number }>();
  return {
    reset: () => seen.clear(),
    look(uploads: readonly Upload[], isPreparing: boolean): Transfer {
      const there = new Set<string>();
      for (const { id, bytes, landed, stage } of uploads) {
        const before = seen.get(id);
        if (!before && !SENDING.has(stage.kind)) {
          continue;
        }
        there.add(id);
        const isUp = stage.kind === 'processing' || stage.kind === 'live';
        const from = before?.from ?? landed ?? 0;
        const sent = Math.max(before?.sent ?? from, isUp ? bytes : (landed ?? 0));
        seen.set(id, { from, bytes: SENDING.has(stage.kind) || isUp ? bytes : sent, sent });
      }
      let total = 0;
      let sent = 0;
      for (const [id, entry] of seen) {
        const bytes = there.has(id) ? entry.bytes : entry.sent;
        seen.set(id, { ...entry, bytes });
        total += bytes - entry.from;
        sent += entry.sent - entry.from;
      }
      return { total: isPreparing ? null : total, sent };
    },
  };
}

/** What a phone in the background says once the run is over. */
export type PostedNotice =
  | { kind: 'live'; climbName: string | null; count: number; ids: readonly string[] }
  | { kind: 'failed' };

export const liveNotice = (up: readonly Pick<PostView, 'id' | 'climb'>[]): PostedNotice => ({
  kind: 'live',
  climbName: up.length === 1 ? (up[0]?.climb.name ?? null) : null,
  count: up.length,
  ids: up.map(({ id }) => id),
});
