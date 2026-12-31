import { attemptStorage, type EndingReading } from '../../../modules/attempt-storage/src';
import { type OpenVideo, VideoLibraryError } from '../../../modules/video-intake/src/library-contract';
import { matchesPlayback } from './match-links';
import { matchesTrimSource } from './review-sources';
import type { ReviewClip } from './review';
import { whileScanRests } from './scan-rests';
import { turnBreaks, type TurnResult } from './turns';
import type { Archive } from './use-archive';

/** The processor a video was read on (iOS Vision or Android MoveNet), in the order of the native codes. */
export type ReadDevice = 'automatic' | 'cpu' | 'neuralEngine' | 'androidCpu';
const DEVICES: readonly ReadDevice[] = ['automatic', 'cpu', 'neuralEngine', 'androidCpu'];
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
export function finishDurationMs(listed: number, video: OpenVideo) {
  return matchesPlayback(listed, video) ? Math.min(listed, video.durationMs) : undefined;
}

/** Android reopens the provider with the same cancellation signal. Vision retains the asset until it stops. */
async function readPhotos<T>(
  archive: Archive,
  clip: ReviewClip,
  signal: AbortSignal,
  read: (uri: string, openedMs: number) => Promise<T | undefined>,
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
    if (!video.scanHandle) {
      signal.removeEventListener('abort', close);
    }
    if (signal.aborted || !archive.current()) {
      return undefined;
    }
    const durationMs = finishDurationMs(clip.durationMs, video);
    if (durationMs === undefined) {
      return 'duration' as const;
    }
    const raw = await read(video.scanHandle ?? video.uri, video.durationMs);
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

export type FileReading = {
  raw: EndingReading;
  verified: boolean;
  durationMs: number;
  openedMs: number;
  playbackMs?: number;
  issue?: 'verification';
};
export type Skipped = {
  verified: false;
  issue: ScanIssue;
  raw?: undefined;
  durationMs?: undefined;
  playbackMs?: number;
};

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
      const result = await readPhotos(archive, clip, signal, (uri) =>
        scan(signal, (token) => attemptStorage!.reviewOpenEnding!(token, uri), heard),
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

/** Only a verified Photos opening can replace the listing for the split editor and cutter. */
export type TurnScan = { breaks: TurnResult; openedMs?: number; issue?: 'duration' | 'interrupted' };

function turnScan(
  raw: Record<string, number> | undefined,
  verified: boolean,
  listedMs: number,
  openedMs?: number,
): TurnScan | undefined {
  // A stopped scanner pauses the batch even if the source changed. Never
  // carry a playback length or cues from an unverified Photos edit.
  const playback = verified ? openedMs : undefined;
  if (raw?.cooling === 1) {
    return { breaks: 'cooling', openedMs: playback };
  }
  if (raw?.unavailable === 1) {
    return { breaks: 'failed', issue: 'interrupted', openedMs: playback };
  }
  return verified ? { breaks: turnBreaks(raw, openedMs ?? listedMs), openedMs } : undefined;
}

/** Uses the same cancellation and live Photos lease as the finish reader.
 * A change of version invalidates every boundary, including manual edits.
 * A read native stopped because the app went behind comes back `unavailable`,
 * which Find tries shows as a failed look with Try again, never as no tries. */
export async function readTurns(
  archive: Archive,
  clip: ReviewClip,
  signal: AbortSignal,
  longerThanMs = 0,
): Promise<TurnScan | undefined> {
  if (!attemptStorage?.reviewTurns || !archive.current() || signal.aborted || clip.missing) {
    return undefined;
  }
  if (attemptStorage.endingNeedsCooling?.()) {
    return { breaks: 'cooling' };
  }
  // Reserving takes the reader away from the check of how videos end. So that one has to stand aside before it.
  const read = (uri: string | null) =>
    whileScanRests(
      () => scan(signal, (token) => attemptStorage!.reviewTurns!(token, archive.key, clip.id, uri)),
      signal,
    );
  if (clip.link) {
    const result = await readPhotos<Record<string, number> | 'short'>(archive, clip, signal, async (uri, openedMs) =>
      openedMs <= longerThanMs ? 'short' : read(uri),
    );
    if (result === 'duration') {
      return { breaks: 'failed', issue: 'duration' };
    }
    if (result?.raw === 'short') {
      // A batch can learn the movie is short only after opening Photos.
      return result.verified ? { breaks: [], openedMs: result.openedMs } : undefined;
    }
    // The final range must end where the movie does, even if Photos rounds down.
    return result && turnScan(result.raw, result.verified, clip.durationMs, result.openedMs);
  }
  const source = archive.uri(clip.id);
  if (!source) {
    return undefined;
  }
  const raw = await read(null);
  return archive.current() && !signal.aborted
    ? turnScan(raw, archive.uri(clip.id) === source, clip.durationMs)
    : undefined;
}
