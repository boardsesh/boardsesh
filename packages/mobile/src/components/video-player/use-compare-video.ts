import { useEffect, useMemo, useRef, useState } from 'react';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import type { ComparedWith } from '../../lib/video-compare/comparison';
import { openCompare } from '../video-compare/open-compare';
import { trackOpened } from '../video-compare/track-opened';
import { useCompareHosted } from '../video-compare/use-compare-hosted';
import { useCompareTriesOn } from '../video-compare/use-compare-tries-on';
import { findSaved } from '../video-compare/find-saved';

/**
 * Compare from the player: this video next to a try from the climber's own photos. Someone else's that
 * they compared before opens as they left it. `start` is null where Compare is not on offer for this video, and
 * `isOffered` is false where it is on none.
 */
export function useCompareVideo(video: ShownVideo, generation: number, isActive = true) {
  const isOn = useCompareTriesOn() === true;
  const { userId } = useStoredUserId(isOn);
  const { start, isGetting, cancel } = useCompareHosted(userId, generation, 'reel', openCompare);
  const [isLooking, setLooking] = useState(false);

  const { id, isMine, climber, climb, stage, seconds, size } = video;
  /** Null once the player is closed, and on a page they swiped away from. */
  const onScreen = useRef<string | null>(null);
  useEffect(() => {
    onScreen.current = isActive ? id : null;
    return () => {
      onScreen.current = null;
    };
  }, [id, isActive]);
  const compare = useMemo(() => {
    const { name } = climb;
    // Compare needs to know how long and how large it is before the file is there.
    if (!isOn || !userId || stage.kind !== 'live' || seconds === null || size === null || name === null) {
      return null;
    }
    const other: ComparedWith = isMine
      ? { kind: 'try' }
      : { kind: 'climber', name: climber?.displayName ?? null, reel: null, video: id };
    const savedOrNew = async () => {
      setLooking(true);
      const saved = isMine ? null : await findSaved(userId, climb, other);
      setLooking(false);
      // They closed the player meanwhile, went on to another video, or signed out.
      if (onScreen.current !== id || !isAuthCredentialGenerationCurrent(generation)) {
        return;
      }
      if (saved) {
        trackOpened('reel', 'saved', saved);
        openCompare(saved.id, false);
        return;
      }
      const { boardName, uuid, difficulty, angle } = climb;
      start({ id, climb: { boardName, uuid, name, difficulty, angle }, seconds, ...size, other });
    };
    return () => void savedOrNew();
  }, [isOn, userId, stage.kind, seconds, size, climb, isMine, climber, id, generation, start]);
  return { isOffered: isOn, start: isLooking ? null : compare, isGetting, cancel };
}
