import { attemptStorage, type EndingReading } from '../../../modules/attempt-storage/src';
import { matchesTrimSource } from './review-sources';
import type { ReviewClip } from './review';
import type { Archive } from './use-archive';

async function scan(signal: AbortSignal, read: (token: string) => Promise<EndingReading>) {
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
async function readPhotos(archive: Archive, clip: ReviewClip, signal: AbortSignal) {
  const { id, sourceRevision } = clip;
  if (clip.link !== 'here' || !sourceRevision || !attemptStorage?.reviewOpenEnding) {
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
    const raw = await scan(signal, (token) => attemptStorage!.reviewOpenEnding!(token, video.uri));
    if (!raw || signal.aborted || !archive.current()) {
      return undefined;
    }
    close();
    const verified = await verify(archive, id, sourceRevision).catch(() => false);
    return { raw, verified };
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}

async function verify(archive: Archive, id: string, revision: number) {
  const seen = await archive.links.look([id]);
  return seen.has(id) && archive.run(() => matchesTrimSource(archive.catalog.db, id, revision));
}

/** Cooling means we never opened the file. Undefined means a linked video could not be checked locally. */
export async function readEnding(
  archive: Archive,
  clip: ReviewClip,
  signal: AbortSignal,
): Promise<{ raw: EndingReading; verified: boolean } | 'cooling' | undefined> {
  try {
    if (attemptStorage?.endingNeedsCooling?.()) {
      return 'cooling';
    }
    if (clip.link) {
      return await readPhotos(archive, clip, signal);
    }
    if (archive.uri(clip.id) && attemptStorage?.reviewEnding) {
      const raw = await scan(signal, (token) => attemptStorage!.reviewEnding!(token, archive.key, clip.id));
      return { raw: raw ?? {}, verified: true };
    }
  } catch {
    // Don't expose provider errors or stop a batch at an unavailable video.
  }
  return clip.link ? undefined : { raw: {}, verified: true };
}
