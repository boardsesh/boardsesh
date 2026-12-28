// One go at sending one video: ask the server which parts are missing, send those, and say how it
// went. Trying again, waiting and choosing the next video is the engine's work (post-engine.ts).

import type { Hold, PostEvent } from './post-queue';
import type { PostFailure, VideoPost } from './video-post';

/** What the server says about an id: how the video is doing, and where each part of it goes. */
export type UploadTicket = {
  state: 'UPLOADING' | 'PROCESSING' | 'READY' | 'FAILED' | 'REMOVED';
  /** Null unless it failed. */
  failure: PostFailure | null;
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
  /** Whether this part's file fits on the phone, or is there already. */
  hasRoom: (post: VideoPost, part: VideoPart) => boolean;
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
  /** More is left than the phone thought, or the network changed. Nothing goes out before the hold is gone. */
  | { kind: 'held' }
  /** Broke off, with this many parts there. More than last time means the connection does work. */
  | { kind: 'dropped'; error: unknown; partsThere: number };

export type UploadRun = {
  signal: AbortSignal;
  /** All parts go to the system at once, so it can finish without the app. */
  goesOnAlone: boolean;
  /** An earlier start of the app gave parts to the system, which may be sending them right now. */
  mayStillBeSending: boolean;
  /** What keeps the next part back, as far as the phone knows by now (`holdForNextPart`): 'gone' once it left. */
  holdNow: () => Hold | 'gone' | null;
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
/** How long nothing may land before we find out whether the system is still sending. Doubles while it is. */
const QUIET_MS = 15_000;
/** Sent twice at worst, each time we find out. */
const PARTS_TO_FIND_OUT = 2;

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

/** The part of the video that is on the server already. */
export const alreadyThere = (post: VideoPost, ticket: UploadTicket) => ({
  parts: ticket.uploadedParts.length,
  bytes: post.bytes - total(missingParts(post, ticket)),
});

/**
 * Waits for the climber: an answer about mobile data, or Wi-Fi. Then no new part is written or handed over, even with
 * the app kept running in the background, while the parts iOS has already go on. A lost signal alone is no reason: iOS
 * sends what it has once the signal is back, and the app may give it the rest meanwhile. Unless the next network could
 * be mobile data that the video would wait for: then `holdNow` says so already (`holdForNextPart`).
 */
const waitsForThem = (hold: ReturnType<UploadRun['holdNow']>) =>
  hold === 'gone' || hold === 'wifi' || hold === 'mobile-data-question';

type SendJob = Pick<UploadRun, 'signal' | 'goesOnAlone' | 'tell' | 'holdNow'> & {
  parts: readonly VideoPart[];
  there: ReturnType<typeof alreadyThere>;
  onAllHandedOver?: () => void;
};

async function sendParts(
  post: VideoPost,
  sender: PartSender,
  { signal, goesOnAlone, tell, holdNow, parts, there, onAllHandedOver }: SendJob,
): Promise<UploadOutcome> {
  /** Bytes in the air, by part. Most of them are lost when the connection breaks. */
  const inTheAir = new Map<number, number>();
  const underWay = new Set<Promise<void>>();
  let { parts: partsThere, bytes: landed } = there;
  let trouble: { error: unknown } | null = null;

  const showProgress = () => {
    const sent = [...inTheAir.values()].reduce((bytes, each) => bytes + each, landed);
    tell({ type: 'progress', id: post.id, percent: (sent / post.bytes) * 100, landed });
  };
  const send = async (part: VideoPart) => {
    try {
      await sender.send(post, part, {
        signal,
        alone: goesOnAlone,
        onSent: (bytes) => {
          inTheAir.set(part.number, Math.min(bytes, part.length));
          showProgress();
        },
      });
      partsThere += 1;
      landed += part.length;
      inTheAir.delete(part.number);
      showProgress();
      sender.sweep((postId, number) => postId !== post.id || number !== part.number);
    } catch (error) {
      inTheAir.delete(part.number);
      trouble ??= { error };
    }
  };

  let full = false;
  let held = false;
  for (const part of parts) {
    // Part files are deleted as they land, so waiting for one makes room for the next.
    while (underWay.size > 0 && ((!goesOnAlone && underWay.size >= PARTS_AT_ONCE) || !sender.hasRoom(post, part))) {
      await Promise.race(underWay);
    }
    full = !sender.hasRoom(post, part);
    held = waitsForThem(holdNow());
    if (full || held || trouble || signal.aborted) {
      break;
    }
    try {
      await sender.write(post, part);
    } catch (error) {
      trouble ??= { error };
      break;
    }
    // Writing a part takes a while, and the Wi-Fi can go meanwhile.
    held = waitsForThem(holdNow());
    if (held || signal.aborted) {
      break;
    }
    if (goesOnAlone) {
      tell({ type: 'handed-over', id: post.id });
    }
    const sending: Promise<void> = send(part).finally(() => underWay.delete(sending));
    underWay.add(sending);
  }
  if (goesOnAlone && !full && !held && !trouble && !signal.aborted) {
    onAllHandedOver?.();
  }
  await Promise.all(underWay);
  // Assigned in callbacks, which the compiler does not follow.
  const failure = trouble as { error: unknown } | null;
  if (failure) {
    return { kind: 'dropped', error: failure.error, partsThere };
  }
  if (full) {
    return { kind: 'failed', reason: 'phone-full' };
  }
  return held ? { kind: 'held' } : { kind: 'all-parts-there' };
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
  const { signal, tell } = run;
  const ask = async () => {
    const answer = await io.ask(post);
    const { bytes } = alreadyThere(post, answer);
    tell({ type: 'progress', id: post.id, percent: (bytes / post.bytes) * 100, landed: bytes });
    return answer;
  };
  /** What stands in the way of sending, or null. */
  const obstacle = (ticket: UploadTicket): UploadOutcome | null => {
    const verdict = settled(post, ticket);
    if (ticket.state === 'REMOVED' && io.isWhole(post)) {
      // It never got there, or not in full. After some days the server clears that away and only knows that
      // the id is used up. "Deleted" would sound as if the climber did it, and leave them no way to send it.
      return { kind: 'failed', reason: 'expired' };
    }
    if (verdict) {
      return verdict;
    }
    if (signal.aborted) {
      return { kind: 'dropped', error: null, partsThere: 0 };
    }
    if (run.holdNow() !== null) {
      return { kind: 'held' };
    }
    return io.isWhole(post) ? null : { kind: 'failed', reason: 'file-gone' };
  };
  const send = (ticket: UploadTicket, parts: readonly VideoPart[], onAllHandedOver?: () => void) => {
    const numbers = new Set(missingParts(post, ticket).map(({ number }) => number));
    io.parts.sweep((postId, number) => postId !== post.id || numbers.has(number));
    return sendParts(post, io.parts, { ...run, parts, there: alreadyThere(post, ticket), onAllHandedOver });
  };

  tell({ type: 'asking', id: post.id });
  try {
    let ticket = await ask();
    let quietMs = QUIET_MS;
    let mayStillBeSending = run.mayStillBeSending;
    while (mayStillBeSending && !settled(post, ticket) && !signal.aborted) {
      const before = ticket.uploadedParts.length;
      await io.sleep(quietMs, signal);
      if (signal.aborted) {
        break;
      }
      ticket = await ask();
      if (ticket.uploadedParts.length > before) {
        continue;
      }
      const inTheWay = obstacle(ticket);
      if (inTheWay) {
        return inTheWay;
      }
      // Nothing landed, which a slow connection explains too: the system sends many parts at once, so
      // they land late and together. Two more parts have to share the connection with those. If only
      // these two land, nobody else is sending.
      const ours = missingParts(post, ticket).slice(-PARTS_TO_FIND_OUT);
      const known = new Set([...ticket.uploadedParts, ...ours.map(({ number }) => number)]);
      const outcome = await send(ticket, ours);
      if (outcome.kind !== 'all-parts-there') {
        return outcome;
      }
      ticket = await ask();
      mayStillBeSending = ticket.uploadedParts.some((number) => !known.has(number));
      quietMs *= 2;
    }
    if (!signal.aborted) {
      run.onSystemDone();
    }
    return obstacle(ticket) ?? (await send(ticket, missingParts(post, ticket), run.onAllHandedOver));
  } catch (error) {
    return { kind: 'dropped', error, partsThere: 0 };
  }
}
