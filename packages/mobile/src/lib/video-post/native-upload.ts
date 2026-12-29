// One go at a video that the native uploader sends (`modules/background-work`, `native-video-upload`). That side owns
// every part from the handover on, also with the app closed, and writes down what landed. The server puts the video
// together by itself when the last part is there, so nothing is left to do for JavaScript after that.
//
// Nothing here relies on what an earlier run of the app knew. Each go reads the native ledger, asks the server which
// parts are missing, and hands over exactly those. The native side leaves alone what it is sending already, so a go
// more never costs more than a request.

import type { UploadIO, UploadRun } from './post-upload';
import { alreadyThere, missingParts, obstacleTo, type UploadOutcome, type VideoPart } from './upload-ticket';
import { ASK_OVER_BYTES, type VideoPost } from './video-post';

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
  /** What is left goes on without the app. Not after Stop in Android's task manager, or when the job was refused. */
  goesOnAlone: boolean;
  /**
   * Why nothing of it goes out now, as far as only the phone knows. `wifi`: a hotspot or Low Data Mode, which the app
   * takes for Wi-Fi, or it is behind videos that wait for Wi-Fi. `room`: it is behind other parts on this phone.
   */
  waitsFor: 'wifi' | 'room' | null;
};

/** The videos that the native side has, and how each goes on. */
export type NativeSide = ReadonlyMap<string, Pick<NativeUpload, 'goesOnAlone' | 'waitsFor'>>;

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
  /** Cancels every upload that is not wanted, whoever it is from. */
  sweep: (isWanted: (postId: string) => boolean) => void;
  /** Something changed about this video: `read` has it. At most four times a second for bytes alone. */
  onChange: (listener: (postId: string) => void) => () => void;
};

/** A day, less enough for a slow answer and a clock that is a little off. */
const LINKS_WORK_FOR = (24 * 60 - 10) * 60_000;

/**
 * What the climber agreed to. A large video they weren't asked about yet waits for Wi-Fi, also with the app closed: the
 * app asks while they are on mobile data and there to answer. Only their yes gives a large one mobile data.
 */
export function networkFor({ mobileData }: Pick<VideoPost, 'mobileData'>, bytesLeft: number): UploadNetwork {
  if (mobileData === 'unasked') {
    return bytesLeft > ASK_OVER_BYTES ? 'unmetered' : 'any';
  }
  return mobileData === 'wait' ? 'unmetered' : 'any';
}

/** An older choice that would spend mobile data stops before anything else happens. */
function cancelIfItCosts(post: VideoPost, native: NativeUploads): void {
  if (post.mobileData === 'wait' && native.read(post)?.network === 'any') {
    native.cancel(post.id);
  }
}

/** Resolves once the native side has it: `native-follow.ts` goes on from there. */
export async function uploadNatively(
  post: VideoPost,
  native: NativeUploads,
  io: Pick<UploadIO, 'ask' | 'isWhole' | 'now'>,
  run: UploadRun,
): Promise<UploadOutcome> {
  run.tell({ type: 'asking', id: post.id });
  try {
    cancelIfItCosts(post, native);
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
    if (run.signal.aborted) {
      // Taken back, signed out or another choice about mobile data, and this handover came too late to know.
      native.cancel(post.id);
      return { kind: 'dropped', error: null, partsThere: 0 };
    }
    return { kind: 'with-native', missing: missing.map(({ number, length }) => ({ number, length })), there };
  } catch (error) {
    return { kind: 'dropped', error, partsThere: 0 };
  }
}
