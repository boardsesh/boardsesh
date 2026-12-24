// One go at sending one video: ask the server which parts are missing, send those, and say how it
// went. Trying again, waiting and choosing the next video is the engine's work (post-engine.ts).

import type { PostEvent } from './post-queue';
import type { PostFailure, VideoPost } from './video-post';

/** What the server says about an id: how the video is doing, and where each part of it goes. */
export type UploadTicket = {
  state: 'UPLOADING' | 'PROCESSING' | 'READY' | 'FAILED' | 'REMOVED';
  partSize: number;
  /** One per part, in order. Empty once nothing is left to send. Good for a day, and never saved. */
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

export type PartSender = {
  /** Whether a part file of this many bytes still fits on the phone. */
  hasRoom: (bytes: number) => boolean;
  /** Cuts a part out of the video into a file of its own. One that is there already is used again. */
  write: (post: VideoPost, part: VideoPart) => Promise<void>;
  /** Sends a written part. Rejects unless the server took it. `alone` hands it to the system for good. */
  send: (
    post: VideoPost,
    part: VideoPart,
    options: { signal: AbortSignal; alone: boolean; onSent: (bytes: number) => void },
  ) => Promise<void>;
  /** Deletes every part file that is not wanted. */
  sweep: (isWanted: (postId: string, part: number) => boolean) => void;
};

export type UploadOutcome =
  | { kind: 'all-parts-there' }
  | { kind: 'live' }
  | { kind: 'failed'; reason: PostFailure }
  /** Broke off, with this many parts there. More than last time means the connection does work. */
  | { kind: 'dropped'; error: unknown; partsThere: number };

export type UploadRun = {
  signal: AbortSignal;
  /** All parts go to the system at once, so it can finish without the app. */
  goesOnAlone: boolean;
  /** An earlier start of the app gave parts to the system, which may be sending them right now. */
  mayStillBeSending: boolean;
  tell: (event: PostEvent) => void;
  onAllHandedOver: () => void;
  /** Nothing from that earlier start is on its way any more. */
  onSystemDone: () => void;
};

export type UploadIO = {
  ask: (post: VideoPost) => Promise<UploadTicket>;
  isWhole: (post: VideoPost) => boolean;
  parts: PartSender;
  /** Resolves early when the signal is aborted. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
};

/** Without the system's help only this many part files are on the phone and under way. */
const PARTS_AT_ONCE = 2;
/** How long to watch for parts the system may still be sending before sending them again ourselves. */
const STILL_SENDING_MS = 15_000;

export function missingParts({ bytes }: Pick<VideoPost, 'bytes'>, ticket: UploadTicket): VideoPart[] {
  const there = new Set(ticket.uploadedParts);
  return ticket.urls.flatMap((url, index) => {
    const offset = index * ticket.partSize;
    const part = { number: index + 1, offset, length: Math.min(ticket.partSize, bytes - offset), url };
    return there.has(part.number) ? [] : [part];
  });
}

const total = (parts: readonly VideoPart[]) => parts.reduce((bytes, { length }) => bytes + length, 0);

/** The verdict a ticket already carries, or null while parts are missing. */
function settled(post: VideoPost, ticket: UploadTicket): UploadOutcome | null {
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

async function sendParts(
  post: VideoPost,
  ticket: UploadTicket,
  { parts: sender }: UploadIO,
  { signal, goesOnAlone, tell, onAllHandedOver }: UploadRun,
): Promise<UploadOutcome> {
  const parts = missingParts(post, ticket);
  const missing = total(parts);
  const sent = new Map<number, number>();
  const underWay = new Set<Promise<void>>();
  let partsThere = ticket.uploadedParts.length;
  let trouble: { error: unknown } | null = null;

  const showProgress = () => {
    const now = [...sent.values()].reduce((bytes, each) => bytes + each, post.bytes - missing);
    tell({ type: 'progress', id: post.id, percent: (now / post.bytes) * 100 });
  };
  const send = async (part: VideoPart) => {
    try {
      await sender.send(post, part, {
        signal,
        alone: goesOnAlone,
        onSent: (bytes) => {
          sent.set(part.number, Math.min(bytes, part.length));
          showProgress();
        },
      });
      partsThere += 1;
      sent.set(part.number, part.length);
      showProgress();
      sender.sweep((postId, number) => postId !== post.id || number !== part.number);
    } catch (error) {
      sent.delete(part.number);
      trouble ??= { error };
    }
  };

  let full = false;
  for (const part of parts) {
    // Part files are deleted as they land, so waiting for one makes room for the next.
    while (underWay.size > 0 && ((!goesOnAlone && underWay.size >= PARTS_AT_ONCE) || !sender.hasRoom(part.length))) {
      await Promise.race(underWay);
    }
    full = !sender.hasRoom(part.length);
    if (full || trouble || signal.aborted) {
      break;
    }
    try {
      await sender.write(post, part);
    } catch (error) {
      trouble ??= { error };
      break;
    }
    if (signal.aborted) {
      break;
    }
    if (goesOnAlone) {
      tell({ type: 'handed-over', id: post.id });
    }
    const sending: Promise<void> = send(part).finally(() => underWay.delete(sending));
    underWay.add(sending);
  }
  if (goesOnAlone && !full && !trouble && !signal.aborted) {
    onAllHandedOver();
  }
  await Promise.all(underWay);
  // Assigned in callbacks, which the compiler does not follow.
  const failure = trouble as { error: unknown } | null;
  if (failure) {
    return { kind: 'dropped', error: failure.error, partsThere };
  }
  return full ? { kind: 'failed', reason: 'phone-full' } : { kind: 'all-parts-there' };
}

/**
 * Asks with the same id every time. The first time that starts the upload; after that it says which
 * parts arrived and gives fresh links, whatever went wrong before: a lost answer, a closed app or
 * links that ran out. The server finishes the video itself when the last part lands.
 */
export async function uploadPost(post: VideoPost, io: UploadIO, run: UploadRun): Promise<UploadOutcome> {
  if (!post.asked && !io.isWhole(post)) {
    return { kind: 'failed', reason: 'file-gone' };
  }
  const ask = async () => {
    const ticket = await io.ask(post);
    const landed = post.bytes - total(missingParts(post, ticket));
    run.tell({ type: 'progress', id: post.id, percent: (landed / post.bytes) * 100 });
    return ticket;
  };
  run.tell({ type: 'asking', id: post.id });
  let ticket: UploadTicket;
  try {
    ticket = await ask();
    for (let still = run.mayStillBeSending; still && !run.signal.aborted && !settled(post, ticket);) {
      const before = ticket.uploadedParts.length;
      await io.sleep(STILL_SENDING_MS, run.signal);
      if (!run.signal.aborted) {
        ticket = await ask();
        still = ticket.uploadedParts.length > before;
      }
    }
    if (!run.signal.aborted) {
      run.onSystemDone();
    }
  } catch (error) {
    return { kind: 'dropped', error, partsThere: 0 };
  }
  const verdict = settled(post, ticket);
  if (verdict) {
    return verdict;
  }
  if (run.signal.aborted) {
    return { kind: 'dropped', error: null, partsThere: 0 };
  }
  if (!io.isWhole(post)) {
    return { kind: 'failed', reason: 'file-gone' };
  }
  const numbers = new Set(missingParts(post, ticket).map(({ number }) => number));
  io.parts.sweep((postId, number) => postId !== post.id || numbers.has(number));
  return sendParts(post, ticket, io, run);
}
