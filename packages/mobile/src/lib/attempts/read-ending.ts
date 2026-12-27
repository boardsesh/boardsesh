import { attemptStorage, type EndingReading } from '../../../modules/attempt-storage/src';
import { matchesTrimSource } from './review-sources';
import type { ReviewClip } from './review';
import type { Archive } from './use-archive';

async function scan<T>(signal: AbortSignal, read: (token: string) => Promise<T>) {
  if (signal.aborted || !attemptStorage?.reserveEnding || !attemptStorage.cancelEnding) {
    return undefined;
  }
  const token = attemptStorage.reserveEnding();
  const cancel = () => attemptStorage?.cancelEnding?.(token);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    return await read(token);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

// Tester measurements share the review player's reservation and cancellation behaviour.
export { scan as withEndingReservation };

/** While opening, Stop cancels Photos. During Vision, retain the asset until the reader has stopped. */
async function readPhotos<T>(
  archive: Archive,
  clip: ReviewClip,
  signal: AbortSignal,
  read: (token: string, uri: string) => Promise<T>,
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
    if (signal.aborted || !archive.current() || Math.abs(video.durationMs - clip.durationMs) > 1) {
      return undefined;
    }
    const raw = await scan(signal, (token) => read(token, video.uri));
    if (!raw || signal.aborted || !archive.current()) {
      return undefined;
    }
    close();
    const verified = await verify(archive, id, sourceRevision).catch(() => false);
    return signal.aborted || !archive.current() ? undefined : { raw, verified };
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}

async function verify(archive: Archive, id: string, revision: number) {
  const seen = await archive.links.look([id]);
  return seen.has(id) && archive.run(() => matchesTrimSource(archive.catalog.db, id, revision));
}

type FileReading = { raw: EndingReading; verified: boolean };

/** Cooling means we never opened the file. Undefined means this video could not be checked locally. */
export async function readEnding(
  archive: Archive,
  clip: ReviewClip,
  signal: AbortSignal,
): Promise<FileReading | 'cooling' | undefined> {
  try {
    if (attemptStorage?.endingNeedsCooling?.()) {
      return 'cooling';
    }
    let reading: FileReading | undefined;
    if (clip.link) {
      if (!attemptStorage?.reviewOpenEnding) {
        return undefined;
      }
      reading = await readPhotos(archive, clip, signal, (token, uri) => attemptStorage!.reviewOpenEnding!(token, uri));
    } else if (archive.uri(clip.id) && attemptStorage?.reviewEnding) {
      const raw = await scan(signal, (token) => attemptStorage!.reviewEnding!(token, archive.key, clip.id));
      reading = raw && { raw, verified: true };
    }
    // A decoder failure is a skipped file, just like a movie we couldn't open.
    return reading?.raw.unreadable ? undefined : reading;
  } catch {
    // Don't expose provider errors or stop a batch at an unavailable video.
  }
  return undefined;
}

/** Uses the same cancellation and live Photos lease as the finish reader.
 * A change of version invalidates every boundary, including manual edits. */
export async function readTurns(archive: Archive, clip: ReviewClip, signal: AbortSignal) {
  if (!attemptStorage?.reviewTurns || !archive.current() || signal.aborted || clip.missing) {
    return undefined;
  }
  if (attemptStorage.endingNeedsCooling?.()) {
    return 'cooling';
  }
  const read = (token: string, uri: string | null) => attemptStorage!.reviewTurns!(token, archive.key, clip.id, uri);
  if (clip.link) {
    const result = await readPhotos(archive, clip, signal, read);
    return result?.verified ? result.raw : undefined;
  }
  const source = archive.uri(clip.id);
  if (!source) {
    return undefined;
  }
  const raw = await scan(signal, (token) => read(token, null));
  return archive.current() && !signal.aborted && archive.uri(clip.id) === source ? raw : undefined;
}
