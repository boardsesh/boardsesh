import { Paths } from 'expo-file-system';
import { discardVideo } from '../../lib/video-compare/comparison-store';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { nowMs } from '../../lib/clock';
import { lookAtVideo } from '../../lib/share-video/look-at-video';
import { pickVideos } from '../video-compare/pick-videos';

type Destination = Pick<Archive, 'current' | 'importVideo'>;

/** Decode a frame first. Handles camera rotation and reads the original timestamp without Photos permissions. */
export async function saveTake(archive: Destination, project: AttemptProject, uri: string, started?: number) {
  if (!archive.current()) {
    throw new Error('Account changed');
  }
  const pickedAt = nowMs();
  const checked = await lookAtVideo(uri, pickedAt);
  if (typeof checked === 'string' || !archive.current()) {
    throw new Error('Video unavailable');
  }
  const { video, filmedMs } = checked;
  return archive.importVideo(project, {
    uri,
    width: video.width,
    height: video.height,
    durationMs: video.seconds * 1000,
    recordedAt: started ?? filmedMs ?? pickedAt,
  });
}

export async function importAttempts(archive: Destination, project: AttemptProject) {
  const picked = await pickVideos(10, { isWanted: () => archive.current() });
  // A camera-roll video can be years older than the active board session.
  const target = project.tickUuid ? project : { ...project, sessionId: null };
  try {
    let saved = 0;
    for (const { uri } of picked) {
      if (!archive.current()) {
        break;
      }
      try {
        await saveTake(archive, target, uri);
        saved += 1;
      } catch {
        // One unreadable file need not stop the next. The camera-roll originals stay in place.
      }
    }
    return { saved, total: picked.length };
  } finally {
    discardPickerCopies(picked);
  }
}

/** Photos can return a mix of playable, blank and inaccessible assets. Probe only one at a time. */
export async function importForReview(
  archive: Pick<Archive, 'current' | 'importForReview'>,
  progress: (index: number, total: number) => void,
  active: () => boolean,
) {
  const picked = await pickVideos(50, { isWanted: () => active() && archive.current() });
  const imported = new Set<string>();
  try {
    for (const [index, { uri }] of picked.entries()) {
      if (!active() || !archive.current()) {
        break;
      }
      progress(index + 1, picked.length);
      try {
        const checked = await lookAtVideo(uri, nowMs());
        if (typeof checked === 'string' || !active() || !archive.current()) {
          continue;
        }
        const { video, filmedMs } = checked;
        const clip = await archive.importForReview({
          uri,
          width: video.width,
          height: video.height,
          durationMs: video.seconds * 1000,
          recordedAt: filmedMs ?? undefined,
        });
        imported.add(clip.id);
      } catch {
        // A picker/provider exception can contain the private filename. Only report the count.
      }
    }
    return { imported, total: picked.length };
  } finally {
    discardPickerCopies(picked);
  }
}

// Both pickers materialize a batch up front, including videos never reached after
// a switch or interrupted read. A camera take is discarded only on confirmation.
function discardPickerCopies(picked: readonly { uri: string }[]) {
  for (const { uri } of picked) {
    discardCachedVideo(uri);
  }
}

export function discardCachedVideo(uri: string) {
  const cache = Paths.cache.uri.replace(/\/?$/, '/');
  if (uri.startsWith(cache) && !/\.\.|%2e/i.test(uri)) {
    discardVideo(uri);
  }
}
