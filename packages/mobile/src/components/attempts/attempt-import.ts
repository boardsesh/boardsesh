import { Paths } from 'expo-file-system';
import { discardVideo } from '../../lib/video-compare/comparison-store';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { nowMs } from '../../lib/clock';
import { lookAtVideo } from '../../lib/share-video/look-at-video';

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

export function discardCachedVideo(uri: string) {
  const cache = Paths.cache.uri.replace(/\/?$/, '/');
  if (uri.startsWith(cache) && !/\.\.|%2e/i.test(uri)) {
    discardVideo(uri);
  }
}
