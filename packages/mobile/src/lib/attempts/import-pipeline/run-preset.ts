import type { Archive } from '../archive';
import { writePreset } from './preset-write';
import type { ImportRun, RunVideo } from './state';

/**
 * Puts the climb of a run on its videos. Each video gets it as it comes in, not when the run ends: a run that is
 * stopped, fails or dies with the app never gets that far. Also for a copy that lands after Stop.
 */
export class RunPreset {
  /** The videos that it was written to, or is being written to. */
  private readonly presetOn = new Set<string>();

  constructor(
    private readonly archive: Archive,
    private readonly onWritten: (written: ReadonlySet<string>) => void,
  ) {}

  /** `archive.run` is asked at once, so whoever reads the review next sees it. */
  apply({ preset, videos }: Pick<ImportRun, 'preset' | 'videos'>) {
    const ids = videos.flatMap(({ state, clipId }) => {
      const isIn = state === 'landed' || state === 'repeat';
      return isIn && clipId !== null && !this.presetOn.has(clipId) ? [clipId] : [];
    });
    if (!preset || !ids.length) {
      return;
    }
    ids.forEach((id) => this.presetOn.add(id));
    void writePreset(this.archive, ids, preset)
      .then(({ written }) => this.onWritten(written))
      // The end of the run writes it again, and so does the next launch.
      .catch(() => ids.forEach((id) => this.presetOn.delete(id)));
  }
}

/** Their climb is the climber's own choice. Null when no video changes, else the videos and the places that did. */
export function withPresetOn(videos: readonly RunVideo[], written: ReadonlySet<string>) {
  const isMine = ({ clipId, provenance }: RunVideo) => clipId !== null && written.has(clipId) && !provenance;
  const places = videos.flatMap((one, place) => (isMine(one) ? [place] : []));
  if (!places.length) {
    return null;
  }
  return { videos: videos.map((one) => (isMine(one) ? { ...one, provenance: 'user' as const } : one)), places };
}
