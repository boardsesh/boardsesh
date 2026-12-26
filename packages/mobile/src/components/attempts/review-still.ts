import type { ReviewClip } from '../../lib/attempts/review';

/**
 * The picture of a video in review: from the middle, where somebody is on the wall. Of a linked one it is the
 * phone's own, because reading a frame takes the video itself, which can be in iCloud.
 */
type Pictured = Pick<ReviewClip, 'id' | 'durationMs' | 'missing' | 'link' | 'version'>;
export const reviewStill = <Clip extends Pictured>(clip: Clip) => ({
  ...clip,
  coverMs: clip.link ? 0 : Math.floor(clip.durationMs / 2),
  local: !clip.missing,
});
