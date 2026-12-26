import { isSameVersion, type VideoVersion } from '../../../modules/video-intake/src/library-contract';

/** An iPhone gives the fields in another order every time, and what is stored has to compare as text. */
export function ordered(version: Partial<VideoVersion>): VideoVersion | null {
  return typeof version.durationMs === 'number' &&
    typeof version.width === 'number' &&
    typeof version.height === 'number'
    ? {
        durationMs: version.durationMs,
        width: version.width,
        height: version.height,
        edited: version.edited === true,
        editedAtMs: version.editedAtMs ?? null,
        bytes: version.bytes ?? null,
      }
    : null;
}

/** A new version of the app may have written something this one can't read. Then the next look fills it in. */
export const readVersion = (stored: string | null | undefined) =>
  stored ? ordered(JSON.parse(stored) as Partial<VideoVersion>) : null;

/** For the stored form of two versions. Without one there is nothing that could have changed. */
export function isSameVideo(before: string | null | undefined, now: string | null | undefined): boolean {
  const [one, other] = [readVersion(before), readVersion(now)];
  return !one || !other || isSameVersion(one, other);
}

/** The climber changed the video in their photos while we were busy with it. */
export class VideoChanged extends Error {
  constructor() {
    super('The video changed');
    this.name = 'VideoChanged';
  }
}
