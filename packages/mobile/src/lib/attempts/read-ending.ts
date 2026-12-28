import { attemptStorage, type EndingReading } from '../../../modules/attempt-storage/src';
import { type OpenVideo, VideoLibraryError } from '../../../modules/video-intake/src/library-contract';
import { withinFrame } from './match-links';
import { matchesTrimSource } from './review-sources';
import type { ReviewClip } from './review';
import type { Archive } from './use-archive';

/** The processor a video was read on (`PoseCompute.swift`), in the order of the native codes. */
export type ReadDevice = 'automatic' | 'cpu' | 'neuralEngine';
const DEVICES: readonly ReadDevice[] = ['automatic', 'cpu', 'neuralEngine'];
/**
 * What the native side says beside a reading. `movedAway`: the read started in front and the app went to the
 * background before it was done, so native stopped it and kept nothing of it.
 */
export type ReadSide = { device?: ReadDevice; movedAway: boolean };

/** Takes the device and the move off a reading: the rest of the app counts a reading's fields. */
export function splitReading<T extends object>(raw: T): { reading: T; side: ReadSide } {
  const { device, movedAway, ...reading } = raw as T & { device?: unknown; movedAway?: unknown };
  return {
    reading: reading as unknown as T,
    side: { device: typeof device === 'number' ? DEVICES[device] : undefined, movedAway: movedAway === 1 },
  };
}

async function scan<T extends object>(
  signal: AbortSignal,
  read: (token: string) => Promise<T>,
  heard?: (side: ReadSide) => void,
) {
  if (signal.aborted || !attemptStorage?.reserveEnding || !attemptStorage.cancelEnding) {
    return undefined;
  }
  const token = attemptStorage.reserveEnding();
  const cancel = () => attemptStorage?.cancelEnding?.(token);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const { reading, side } = splitReading(await read(token));
    heard?.(side);
    return reading;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

// Tester measurements share the review player's reservation and cancellation behaviour.
export { scan as withEndingReservation };

/** Photos and the movie can disagree by a frame. Replays and cuts must fit both.
 * The asset and edit are verified separately, never inferred from the length. */
export function finishDurationMs(listed: number, { durationMs: opened, slowMotionDurationMs }: OpenVideo) {
  if (!Number.isSafeInteger(listed) || !Number.isSafeInteger(opened) || listed <= 0 || opened <= 0) {
    return undefined;
  }
  // Use the shorter, real-time movie only when native verified its edit and Photos lists that exact edit length.
  if (slowMotionDurationMs === listed && opened < listed) {
    return opened;
  }
  return withinFrame(listed, opened) ? Math.min(listed, opened) : undefined;
}

/** While opening, Stop cancels Photos. During Vision, retain the asset until the reader has stopped. */
async function readPhotos<T extends object>(
  archive: Archive,
  clip: ReviewClip,
  signal: AbortSignal,
  purpose: 'ending' | 'turns',
  read: (token: string, uri: string) => Promise<T>,
  heard?: (side: ReadSide) => void,
) {
  const { id, sourceRevision } = clip;
  if (signal.aborted || clip.link !== 'here' || !sourceRevision) {
    return undefined;
  }
  const opening = archive.openVideo(id, { network: false, original: true });
  let closed = false;
  const close = () => {
    if (!closed) {
      closed = true;
      opening.release();
    }
  };
  signal.addEventListener('abort', close, { once: true });
  try {
    const video = await opening.opened;
    signal.removeEventListener('abort', close);
    if (signal.aborted || !archive.current()) {
      return undefined;
    }
    const durationMs = finishDurationMs(clip.durationMs, video);
    // Splitting copies exact intervals from the original, including the last frame.
    if (durationMs === undefined || (purpose === 'turns' && Math.abs(video.durationMs - clip.durationMs) > 1)) {
      return 'duration' as const;
    }
    const raw = await scan(signal, (token) => read(token, video.uri), heard);
    if (!raw || signal.aborted || !archive.current()) {
      return undefined;
    }
    close();
    const verified = await verify(archive, id, sourceRevision).catch(() => false);
    if (signal.aborted || !archive.current()) {
      return undefined;
    }
    // The movie can be verified even when Vision has to stop or cannot read a pose.
    const playbackMs =
      verified && video.slowMotionDurationMs === clip.durationMs && video.durationMs < clip.durationMs
        ? video.durationMs
        : undefined;
    return { raw, verified, durationMs, openedMs: video.durationMs, playbackMs };
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}

async function verify(archive: Archive, id: string, revision: number) {
  const seen = await archive.links.look([id]);
  return seen.has(id) && archive.run(() => matchesTrimSource(archive.catalog.db, id, revision));
}

export type ScanIssue = 'cloud' | 'access' | 'open' | 'duration' | 'verification' | 'unreadable' | 'unknown';

/** Only a typed response from Photos can identify a missing download. */
export function photosScanIssue(error: unknown) {
  if (!(error instanceof VideoLibraryError)) {
    return undefined;
  }
  if (error.code === 'cloud') {
    return 'cloud';
  }
  return error.code === 'access' || error.code === 'gone' ? 'access' : 'open';
}

type FileReading = {
  raw: EndingReading;
  verified: boolean;
  durationMs: number;
  openedMs: number;
  playbackMs?: number;
  issue?: 'verification';
};
type Skipped = { verified: false; issue: ScanIssue; raw?: undefined; durationMs?: undefined; playbackMs?: number };

/** Keep only a reason that can be shown beside this clip. Never expose provider errors or paths. */
export async function readEnding(
  archive: Archive,
  clip: ReviewClip,
  signal: AbortSignal,
): Promise<FileReading | Skipped | 'cooling' | 'moved' | undefined> {
  try {
    if (attemptStorage?.endingNeedsCooling?.()) {
      return 'cooling';
    }
    let side: ReadSide | undefined;
    const heard = (said: ReadSide) => {
      side = said;
    };
    let reading: FileReading | undefined;
    if (clip.link) {
      if (!attemptStorage?.reviewOpenEnding) {
        return undefined;
      }
      const result = await readPhotos(
        archive,
        clip,
        signal,
        'ending',
        (token, uri) => attemptStorage!.reviewOpenEnding!(token, uri),
        heard,
      );
      if (result === 'duration') {
        return { verified: false, issue: result };
      }
      reading = result;
    } else if (archive.uri(clip.id) && attemptStorage?.reviewEnding) {
      const raw = await scan(signal, (token) => attemptStorage!.reviewEnding!(token, archive.key, clip.id), heard);
      reading = raw && { raw, verified: true, durationMs: clip.durationMs, openedMs: clip.durationMs };
    }
    // Native stopped it because the app went behind mid-read: nothing of it counts (`scan-away.ts`).
    if (side?.movedAway && !signal.aborted) {
      return 'moved';
    }
    if (reading?.raw.unreadable) {
      return { verified: false, issue: 'unreadable', playbackMs: reading.playbackMs };
    }
    // Keep unverified observations only for the existing bystander safeguard.
    return reading && !reading.verified ? { ...reading, issue: 'verification' } : reading;
  } catch (error) {
    const issue = photosScanIssue(error);
    if (issue) {
      return { verified: false, issue };
    }
  }
  return undefined;
}

/** Uses the same cancellation and live Photos lease as the finish reader.
 * A change of version invalidates every boundary, including manual edits.
 * A read native stopped because the app went behind comes back `unavailable`,
 * which Find tries shows as a failed look with Try again, never as no tries. */
export async function readTurns(archive: Archive, clip: ReviewClip, signal: AbortSignal) {
  if (!attemptStorage?.reviewTurns || !archive.current() || signal.aborted || clip.missing) {
    return undefined;
  }
  if (attemptStorage.endingNeedsCooling?.()) {
    return 'cooling';
  }
  const read = (token: string, uri: string | null) => attemptStorage!.reviewTurns!(token, archive.key, clip.id, uri);
  if (clip.link) {
    const result = await readPhotos(archive, clip, signal, 'turns', read);
    return result !== 'duration' && result?.verified ? result.raw : undefined;
  }
  const source = archive.uri(clip.id);
  if (!source) {
    return undefined;
  }
  const raw = await scan(signal, (token) => read(token, null));
  return archive.current() && !signal.aborted && archive.uri(clip.id) === source ? raw : undefined;
}
