import { useMemo } from 'react';
import { useVideoClimb } from '../video-player/use-video-climb';
import { videoPostTarget, type VideoPostTarget } from '../video-post/video-post-target';

const FROM_NOWHERE = {};

/**
 * The climb with everything the stickers need. A private video only knows its name, so its holds and its grade are
 * looked up. Until that is there, and where it never comes, there is no board to put on it. Nobody else's climb is
 * asked about: it is one they filmed themselves.
 */
export function useInstagramTarget(target: VideoPostTarget): VideoPostTarget {
  const { climb, layoutId = null, difficulty, frames, isHidden } = target;
  const isMissing = frames === undefined && isHidden !== true;
  const known = useVideoClimb({ ...climb, layoutId, difficulty }, FROM_NOWHERE, isMissing);
  return useMemo(() => {
    if (!known) {
      return target;
    }
    const whole = { ...known.climb, name: climb.name, difficulty: difficulty ?? known.climb.difficulty };
    const found = videoPostTarget(whole, { ...known.board, angle: climb.angle }, climb.isMirror);
    // A climb that isn't public yet stays off the video.
    return { ...target, ...found, sticker: found.isHidden ? null : found.sticker };
  }, [known, target, climb, difficulty]);
}
