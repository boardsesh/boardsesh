// One go at sending one video: ask the server which parts are missing, send those, and say how it
// went. Trying again, waiting and choosing the next video is the engine's work (post-engine.ts).

import { uploadNatively, type NativeUploads } from './native-upload';
import type { Hold, PostEvent } from './post-queue';
import {
  alreadyThere,
  missingParts,
  obstacleTo,
  settled,
  type UploadOutcome,
  type UploadTicket,
  type VideoPart,
} from './upload-ticket';
import type { VideoPost } from './video-post';

export { alreadyThere, missingParts, type UploadOutcome, type UploadTicket, type VideoPart };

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
  /** The way without the app: the native side sends every part of a post that was started for it. */
  native?: NativeUploads;
};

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
  /** The app runs with a signal, so a go that breaks off says something about this video. */
  isWatched: () => boolean;
};

export type UploadIO = {
  ask: (post: VideoPost) => Promise<UploadTicket>;
  isWhole: (post: VideoPost) => boolean;
  parts: PartSender;
  /** Resolves early when the signal is aborted. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  now: () => number;
};

/** Without the system's help only this many part files are on the phone and under way. */
const PARTS_AT_ONCE = 2;
/** How long nothing may land before we find out whether the system is still sending. Doubles while it is. */
const QUIET_MS = 15_000;
/** Sent twice at worst, each time we find out. */
const PARTS_TO_FIND_OUT = 2;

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
  const { native } = io.parts;
  if (post.isSentNatively && native?.isThere()) {
    return uploadNatively(post, native, io, run);
  }
  const { signal, tell } = run;
  const ask = async () => {
    const answer = await io.ask(post);
    const { bytes } = alreadyThere(post, answer);
    tell({ type: 'progress', id: post.id, percent: (bytes / post.bytes) * 100, landed: bytes });
    return answer;
  };
  const obstacle = (ticket: UploadTicket) => obstacleTo(post, ticket, { ...run, isWhole: io.isWhole });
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
