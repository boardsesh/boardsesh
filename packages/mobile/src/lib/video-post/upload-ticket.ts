// What the server says about an upload, and what that means for the next step. The same for every way the parts go.

import type { Hold } from './post-queue';
import type { PostFailure, VideoPost } from './video-post';

/** What the server says about an id: how the video is doing, and where each part of it goes. */
export type UploadTicket = {
  state: 'UPLOADING' | 'PROCESSING' | 'READY' | 'FAILED' | 'REMOVED';
  /** Null unless it failed. */
  failure: PostFailure | null;
  partSize: number;
  /** One per part, in order. Empty once nothing is left to send. Good for a day. Only the native uploader keeps them. */
  urls: readonly string[];
  /** Counted from 1. */
  uploadedParts: readonly number[];
};

export type VideoPart = {
  /** Counted from 1, like the server does. */
  number: number;
  offset: number;
  length: number;
  url: string;
};

/** What was handed over: the parts that were missing, and what the server had by then. */
export type WithNative = {
  missing: readonly Pick<VideoPart, 'number' | 'length'>[];
  there: { parts: number; bytes: number };
};

export type UploadOutcome =
  | { kind: 'all-parts-there' }
  | { kind: 'live' }
  | { kind: 'failed'; reason: PostFailure }
  /** More is left than the phone thought, or the network changed. Nothing goes out before the hold is gone. */
  | { kind: 'held' }
  /** The native uploader has the rest, and says how it goes (`native-follow.ts`). */
  | ({ kind: 'with-native' } & WithNative)
  /** Broke off, with this many parts there. More than last time means the connection does work. */
  | { kind: 'dropped'; error: unknown; partsThere: number };

export function missingParts({ bytes }: Pick<VideoPost, 'bytes'>, ticket: UploadTicket): VideoPart[] {
  const there = new Set(ticket.uploadedParts);
  return ticket.urls.flatMap((url, index) => {
    const offset = index * ticket.partSize;
    const part = { number: index + 1, offset, length: Math.min(ticket.partSize, bytes - offset), url };
    return there.has(part.number) ? [] : [part];
  });
}

export const totalBytes = (parts: readonly VideoPart[]) => parts.reduce((bytes, { length }) => bytes + length, 0);

/** The part of the video that is on the server already. */
export const alreadyThere = (post: VideoPost, ticket: UploadTicket) => ({
  parts: ticket.uploadedParts.length,
  bytes: post.bytes - totalBytes(missingParts(post, ticket)),
});

/** The verdict a ticket already carries, or null while parts are missing. */
export function settled(post: VideoPost, ticket: UploadTicket): UploadOutcome | null {
  switch (ticket.state) {
    case 'READY':
      return { kind: 'live' };
    case 'REMOVED':
      return { kind: 'failed', reason: 'removed' };
    // The reason comes with the result, which the engine asks for next.
    case 'FAILED':
    case 'PROCESSING':
      return { kind: 'all-parts-there' };
    case 'UPLOADING':
      return missingParts(post, ticket).length === 0 ? { kind: 'all-parts-there' } : null;
  }
}

type Now = {
  isWhole: (post: VideoPost) => boolean;
  signal: AbortSignal;
  holdNow: () => Hold | 'gone' | null;
};

/** What stands in the way of sending, or null. */
export function obstacleTo(post: VideoPost, ticket: UploadTicket, { isWhole, signal, holdNow }: Now) {
  const verdict = settled(post, ticket);
  if (ticket.state === 'REMOVED' && isWhole(post)) {
    // It never got there, or not in full. After some days the server clears that away and only knows that
    // the id is used up. "Deleted" would sound as if the climber did it, and leave them no way to send it.
    return { kind: 'failed', reason: 'expired' } satisfies UploadOutcome;
  }
  if (verdict) {
    return verdict;
  }
  if (signal.aborted) {
    return { kind: 'dropped', error: null, partsThere: 0 } satisfies UploadOutcome;
  }
  if (holdNow() !== null) {
    return { kind: 'held' } satisfies UploadOutcome;
  }
  return isWhole(post) ? null : ({ kind: 'failed', reason: 'file-gone' } satisfies UploadOutcome);
}
