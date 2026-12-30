import type { VideoTrim } from '@boardsesh/video-edit';
import type { Archive } from './archive';

/** The cut that the card of a video showed last, with Undo trim beside it. In memory, and of one account. */
const shown = new WeakMap<Archive, Map<string, VideoTrim>>();

/** What its card shows now. Null when it shows none. */
export function setShownTrim(archive: Archive, id: string, trim: VideoTrim | null) {
  const trims = shown.get(archive) ?? new Map<string, VideoTrim>();
  shown.set(archive, trims);
  if (trim) {
    trims.set(id, trim);
  } else {
    trims.delete(id);
  }
}

/** This cut, but only when the climber saw exactly this one. A reading that came after their answer changes nothing. */
export function onlyIfShown(archive: Archive, id: string, trim: VideoTrim | undefined): VideoTrim | undefined {
  const seen = shown.get(archive)?.get(id);
  return trim && seen?.startMs === trim.startMs && seen.endMs === trim.endMs ? trim : undefined;
}
