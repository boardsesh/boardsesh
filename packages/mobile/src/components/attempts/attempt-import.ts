import { Paths } from 'expo-file-system';
import { discardVideo } from '../../lib/video-compare/comparison-store';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { nowMs } from '../../lib/clock';
import { lookAtVideo } from '../../lib/share-video/look-at-video';

type Destination = Pick<Archive, 'current' | 'importVideo' | 'findRecording'>;
type Take = {
  /** When the camera started. */
  started?: number;
  /** Filmed here, and on its way to the climber's photos. */
  isFilm?: boolean;
  /** Told about a video that is here already, which is then not stored again. */
  onRepeat?: (id: string) => void;
};

/** Decode a frame first. Handles camera rotation and reads the original timestamp without Photos permissions. */
export async function saveTake(
  archive: Destination,
  project: AttemptProject,
  uri: string,
  { started, isFilm, onRepeat }: Take = {},
) {
  if (!archive.current()) {
    throw new Error('Account changed');
  }
  const pickedAt = nowMs();
  const checked = await lookAtVideo(uri, pickedAt);
  if (typeof checked === 'string' || !archive.current()) {
    throw new Error('Video unavailable');
  }
  const { video, filmedMs } = checked;
  const source = { uri, width: video.width, height: video.height, durationMs: video.seconds * 1000 };
  // Only by the time in the file. Without one nothing tells two videos apart.
  const known = onRepeat && filmedMs !== null ? await archive.findRecording({ ...source, recordedAt: filmedMs }) : null;
  if (onRepeat && known !== null) {
    onRepeat(known);
    return null;
  }
  return archive.importVideo(project, { ...source, recordedAt: started ?? filmedMs ?? pickedAt }, { isFilm });
}

export function discardCachedVideo(uri: string) {
  const cache = Paths.cache.uri.replace(/\/?$/, '/');
  if (uri.startsWith(cache) && !/\.\.|%2e/i.test(uri)) {
    discardVideo(uri);
  }
}
