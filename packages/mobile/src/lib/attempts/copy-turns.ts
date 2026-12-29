import type { VideoTrim } from '@boardsesh/video-edit';
import { File, Paths } from 'expo-file-system';
import { cutVideo, VideoCutError } from '../../../modules/video-cut/src';
import type { Archive } from './archive';
import { VideoChanged } from './link-version';
import { samePlayback } from './match-links';
import type { ReviewClip } from './review';
import { matchesTrimSource } from './review-sources';
import { whileScanRests } from './scan-rests';
import { validId } from './types';

// Keep the same space free as a bulk import. Each export moves from cache into review.
const reserve = 500 * 1024 * 1024;

function ranges(parts: readonly VideoTrim[], durationMs: number) {
  let previousEnd = 0;
  return parts.map(({ startMs, endMs }) => {
    if (
      !Number.isSafeInteger(startMs) ||
      !Number.isSafeInteger(endMs) ||
      startMs < previousEnd ||
      endMs > durationMs ||
      endMs - startMs < 1000 ||
      endMs - startMs === durationMs
    ) {
      throw new VideoCutError('ERR_RANGE', 'Invalid clip selection');
    }
    previousEnd = endMs;
    return { startMs, endMs };
  });
}

function checkActive(archive: Archive, signal: AbortSignal) {
  if (signal.aborted || !archive.current()) {
    throw new VideoCutError('ERR_CANCELLED', 'Clip copying stopped');
  }
}

// Looking in Photos has its own archive jobs and has to happen outside the queue.
async function refresh(archive: Archive, clip: ReviewClip, signal: AbortSignal) {
  checkActive(archive, signal);
  if (clip.link && !(await archive.links.look([clip.id])).has(clip.id)) {
    throw new VideoChanged();
  }
  checkActive(archive, signal);
}

/** On the archive queue, so another import, relink or discard cannot interleave. */
async function matchesOriginal(archive: Archive, clip: ReviewClip, uri: string) {
  const { id, durationMs, sourceRevision } = clip;
  const db = archive.catalog.db;
  const row = await db.getFirstAsync<{ durationMs: number }>(
    "SELECT durationMs FROM review WHERE id=? AND state='ready'",
    [id],
  );
  return (
    row?.durationMs === durationMs &&
    (!!clip.link || archive.uri(id) === uri) &&
    matchesTrimSource(db, id, sourceRevision)
  );
}

/** Only ever dispose of the native cutter's own output, even if it returns a bad path. */
function temporaryMovie(uri: string, source: string) {
  const directory = Paths.cache.uri.replace(/\/?$/, '/') + 'video-cut/';
  const name = uri.slice(directory.length);
  if (uri === source || !uri.startsWith(directory) || !name.endsWith('.mp4') || !validId(name.slice(0, -4))) {
    throw new VideoCutError('ERR_CUT', 'Unexpected clip location');
  }
  return new File(uri);
}

async function copyPart(archive: Archive, clip: ReviewClip, sourceUri: string, part: VideoTrim, signal: AbortSignal) {
  const maxBytes = Math.floor(Paths.availableDiskSpace - reserve);
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new VideoCutError('ERR_NO_SPACE', 'Not enough room for a clip');
  }
  const { startMs, endMs } = part;
  const cut = await whileScanRests(
    () =>
      cutVideo(
        { sourceUri, startSeconds: startMs / 1000, endSeconds: endMs / 1000, muted: false, maxBytes },
        { signal },
      ),
    signal,
  );
  const file = temporaryMovie(cut.uri, sourceUri);
  try {
    await refresh(archive, clip, signal);
    const durationMs = Math.round(cut.seconds * 1000);
    if (
      !file.exists ||
      file.size !== cut.bytes ||
      !Number.isSafeInteger(durationMs) ||
      Math.abs(durationMs - (endMs - startMs)) > 100
    ) {
      throw new VideoCutError('ERR_CUT', 'Incomplete clip');
    }
    if (cut.bytes > maxBytes || Paths.availableDiskSpace < reserve) {
      throw new VideoCutError('ERR_NO_SPACE', 'Not enough room for a clip');
    }
    // The archive journals a copy before moving it. Let an in-flight commit finish on Stop.
    return await archive.importForReview(
      {
        uri: cut.uri,
        durationMs,
        width: cut.width,
        height: cut.height,
        recordedAt: clip.filmedMs === null ? undefined : clip.filmedMs + startMs,
      },
      { originalId: clip.id, signal, matchesOriginal: () => matchesOriginal(archive, clip, sourceUri) },
    );
  } finally {
    try {
      if (file.exists) {
        file.delete();
      }
    } catch {
      // The existing video-cut cache sweep can retry after an interruption.
    }
  }
}

/** Copy only confirmed selections. The original stays in review with its own answers. */
export async function copyTurns(
  archive: Archive,
  clip: ReviewClip & { openedMs?: number },
  parts: readonly VideoTrim[],
  signal: AbortSignal,
  onCopied: (part: VideoTrim, copy: ReviewClip) => void,
): Promise<void> {
  const { openedMs } = clip;
  const selected = ranges(parts, openedMs ?? clip.durationMs);
  if (!selected.length) {
    return;
  }
  checkActive(archive, signal);
  if (clip.missing || (clip.link && (clip.link !== 'here' || !clip.sourceRevision))) {
    throw new VideoChanged();
  }
  const opening = archive.openVideo(clip.id, { network: false, original: !!clip.link });
  let released = false;
  const close = () => {
    if (!released) {
      released = true;
      opening.release();
    }
  };
  // Cancel an outstanding Photos request immediately. Once open, hold the asset until the cutter settles.
  signal.addEventListener('abort', close, { once: true });
  try {
    const video = await opening.opened;
    signal.removeEventListener('abort', close);
    if ((!clip.link && openedMs !== undefined) || !samePlayback(clip.durationMs, openedMs, video)) {
      throw new VideoChanged();
    }
    await refresh(archive, clip, signal);
    if (!(await archive.run(() => matchesOriginal(archive, clip, video.uri)))) {
      throw new VideoChanged();
    }
    for (const part of selected) {
      checkActive(archive, signal);
      const copy = await copyPart(archive, clip, video.uri, part, signal);
      onCopied(part, copy);
    }
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}
