// One go at a video that the native uploader sends (`modules/background-work`, `native-video-upload`). That side owns
// every part from the handover on, also with the app closed, and writes down what landed. The server puts the video
// together by itself when the last part is there, so nothing is left to do for JavaScript after that.
//
// Nothing here relies on what an earlier run of the app knew. Each go reads the native ledger, asks the server which
// parts are missing, and hands over exactly those. The native side leaves alone what it is sending already, so a go
// more never costs more than a request.

import { RETRY_AFTER } from './retry-policy';
import type { UploadIO, UploadRun } from './post-upload';
import { alreadyThere, missingParts, obstacleTo, type UploadOutcome, type VideoPart } from './upload-ticket';
import { ASK_OVER_BYTES, type PostFailure, type VideoPost } from './video-post';

/** The networks a video may use while nobody is there to ask. */
export type UploadNetwork = 'any' | 'unmetered';

/** Why the native side stopped. Refused: a link was turned down, and only fresh ones can help. */
export type NativeTrouble = 'refused' | 'expired' | 'phone-full' | 'file-gone';

/** What the native ledger says about one video. Never a link. */
export type NativeUpload = {
  /** The numbers of the parts the server took, or had at the handover. */
  landed: readonly number[];
  /** Bytes of the other parts that are on their way. */
  inTheAir: number;
  network: UploadNetwork;
  /** Goes in a row that broke off without a part landing. */
  failedTries: number;
  trouble: NativeTrouble | null;
  /** Everything that is left goes on without the app. */
  goesOnAlone: boolean;
};

/** `isLost`: the ledger said it had landed, and the server says it isn't there. */
export type NativePart = VideoPart & { isLost: boolean };
export type Handover = {
  partSize: number;
  /** The parts the server still misses. */
  parts: readonly NativePart[];
  network: UploadNetwork;
  /** When the links stop working, on this phone's clock. */
  expiresAt: number;
};

export type NativeUploads = {
  /** Whether a new video goes this way: the flag as this launch has it, on a build that can. */
  isOn: () => boolean;
  /** This build has the native side. A saved video from a build that had it can come to one that doesn't. */
  isThere: () => boolean;
  /** Null when nothing is known for this account. */
  read: (post: VideoPost) => NativeUpload | null;
  /** Resolves once the ledger is on the phone. */
  handOver: (post: VideoPost, handover: Handover) => Promise<void>;
  /** Stops the parts on their way, and deletes the ledger and the part files. */
  cancel: (postId: string) => void;
  /** Something changed about this video: `read` has it. At most four times a second for bytes alone. */
  onChange: (listener: (postId: string) => void) => () => void;
};

/** A day, less enough for a slow answer and a clock that is a little off. */
const LINKS_WORK_FOR = (24 * 60 - 10) * 60_000;

/**
 * What the climber agreed to. A large video they weren't asked about yet waits for Wi-Fi: the app asks once they are
 * on mobile data and there to answer.
 */
export function networkFor({ mobileData }: Pick<VideoPost, 'mobileData'>, bytesLeft: number): UploadNetwork {
  if (mobileData === 'unasked') {
    return bytesLeft > ASK_OVER_BYTES ? 'unmetered' : 'any';
  }
  return mobileData === 'wait' ? 'unmetered' : 'any';
}

const FAILS_AS: Partial<Record<NativeTrouble, PostFailure>> = { 'phone-full': 'phone-full', 'file-gone': 'file-gone' };

/** Without a path or a link: this can end up in an error report. */
const stopped = (why: string) => new Error(`The native upload stopped (${why})`);

/** How it went, or null while it goes on. */
function verdictOn(upload: NativeUpload | null, missing: readonly VideoPart[], there: number, isWatched: boolean) {
  if (upload === null) {
    return { kind: 'dropped', error: stopped('no ledger'), partsThere: there } satisfies UploadOutcome;
  }
  const landed = new Set(upload.landed);
  const partsThere = there + missing.filter(({ number }) => landed.has(number)).length;
  if (missing.every(({ number }) => landed.has(number))) {
    return { kind: 'all-parts-there' } satisfies UploadOutcome;
  }
  if (upload.trouble) {
    const reason = FAILS_AS[upload.trouble];
    return reason
      ? ({ kind: 'failed', reason } satisfies UploadOutcome)
      : ({ kind: 'dropped', error: stopped(upload.trouble), partsThere } satisfies UploadOutcome);
  }
  // Only while the app runs: with nobody there the native side goes on, more slowly.
  return isWatched && upload.failedTries >= RETRY_AFTER.length
    ? ({ kind: 'failed', reason: 'kept-dropping' } satisfies UploadOutcome)
    : null;
}

type Watch = { missing: readonly VideoPart[]; there: ReturnType<typeof alreadyThere> };

/**
 * The native side goes on by the choice it has, which waits for Wi-Fi by itself. Not when that is an older choice that
 * would spend mobile data now.
 */
function cancelIfItCosts(post: VideoPost, native: NativeUploads, { holdNow }: UploadRun): void {
  const hold = holdNow();
  if ((hold === 'wifi' || hold === 'mobile-data-question') && native.read(post)?.network === 'any') {
    native.cancel(post.id);
  }
}

/** Follows the native side until it is done, it stopped, or the queue lets go. */
function watch(post: VideoPost, native: NativeUploads, run: UploadRun, { missing, there }: Watch) {
  return new Promise<UploadOutcome>((resolve) => {
    let isAllHandedOver = false;
    let isSettled = false;
    let leave = () => {};
    const settle = (outcome: UploadOutcome) => {
      isSettled = true;
      leave();
      run.signal.removeEventListener('abort', letGo);
      resolve(outcome);
    };
    const letGo = () => {
      // Taken back or signed out, the queue's sweep cancels it.
      cancelIfItCosts(post, native, run);
      settle({ kind: 'dropped', error: null, partsThere: 0 });
    };
    const look = () => {
      if (isSettled) {
        return;
      }
      const upload = native.read(post);
      const verdict = verdictOn(upload, missing, there.parts, run.isWatched());
      if (upload) {
        const landed = new Set(upload.landed);
        const bytes = missing.reduce((sum, { number, length }) => sum + (landed.has(number) ? length : 0), there.bytes);
        const percent = ((bytes + upload.inTheAir) / post.bytes) * 100;
        run.tell({ type: 'progress', id: post.id, percent, landed: bytes });
        if (upload.goesOnAlone && !isAllHandedOver) {
          isAllHandedOver = true;
          run.onAllHandedOver();
        }
      }
      if (verdict && !isSettled) {
        settle(verdict);
      }
    };
    leave = native.onChange((postId) => postId === post.id && look());
    run.signal.addEventListener('abort', letGo);
    if (run.signal.aborted) {
      letGo();
    } else {
      look();
    }
  });
}

export async function uploadNatively(
  post: VideoPost,
  native: NativeUploads,
  io: Pick<UploadIO, 'ask' | 'isWhole' | 'now'>,
  run: UploadRun,
): Promise<UploadOutcome> {
  run.tell({ type: 'asking', id: post.id });
  try {
    // Read before the server is asked. A part lands there first, so one that this says landed and the server misses
    // is really lost. One that lands in between is not: the native side then keeps it.
    const before = native.read(post);
    const askedAt = io.now();
    const ticket = await io.ask(post);
    const there = alreadyThere(post, ticket);
    run.tell({ type: 'progress', id: post.id, percent: (there.bytes / post.bytes) * 100, landed: there.bytes });
    run.onSystemDone();
    const inTheWay = obstacleTo(post, ticket, { ...run, isWhole: io.isWhole });
    if (inTheWay) {
      cancelIfItCosts(post, native, run);
      return inTheWay;
    }
    const missing = missingParts(post, ticket);
    const landedBefore = new Set(before?.landed);
    // Saved before the handover: the app can be closed right after it.
    run.tell({ type: 'handed-over', id: post.id });
    await native.handOver(post, {
      partSize: ticket.partSize,
      parts: missing.map((part) => ({ ...part, isLost: landedBefore.has(part.number) })),
      network: networkFor(post, post.bytes - there.bytes),
      expiresAt: askedAt + LINKS_WORK_FOR,
    });
    return await watch(post, native, run, { missing, there });
  } catch (error) {
    return { kind: 'dropped', error, partsThere: 0 };
  }
}
