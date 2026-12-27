import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { defaultEdit } from '@boardsesh/video-edit';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import type { useGetVideo } from '../climb-videos/use-get-video';
import type { ReelSource } from '../video-post/use-reel-share';
import { targetWithoutClimb, videoPostTarget } from '../video-post/video-post-target';
import type { VideoToWatch } from './open-video';
import type { ShareReelStep } from './ShareReelStep';

/** A file for Instagram: this phone's own, or a download that goes when this screen does. */
type ReelFile = Pick<ReelSource, 'pickedUri' | 'kept' | 'edit' | 'clipMs' | 'bytes'> & {
  release: (handedOver: boolean) => void;
};

type UseReelFile = {
  video: ShownVideo;
  /** The climb it was opened from and its board. A profile has neither. */
  wholeClimb: VideoToWatch['climb'];
  board: VideoToWatch['board'];
  generation: number;
  get: ReturnType<typeof useGetVideo>['get'];
};

/**
 * Share to Reels from the player. `shareToReels` gets the file, and `step` is what to draw
 * `ShareReelStep` with while there is one, null otherwise.
 */
export function useReelFile({ video, wholeClimb, board, generation, get }: UseReelFile) {
  const { t } = useTranslation('video');
  const { id, climb, stage, post, seconds } = video;
  const isLive = stage.kind === 'live';

  const [reel, setReel] = useState<ReelFile | null>(null);
  const isHandedOver = useRef(false);
  const markHandedOver = useCallback(() => {
    isHandedOver.current = true;
  }, []);
  useEffect(() => () => reel?.release(isHandedOver.current), [reel]);
  const closeReel = useCallback(() => setReel(null), []);
  const shareToReels = useCallback(() => {
    isHandedOver.current = false;
    if (post && !isLive) {
      const { uri, edit, clipMs, bytes, isCut } = post;
      setReel({ pickedUri: '', kept: { uri, edit, isCut, clipMs }, edit, clipMs, bytes, release: () => {} });
      return;
    }
    const clipMs = (seconds ?? 0) * 1000;
    void get(id, async ({ uri, bytes, release }) =>
      setReel({ pickedUri: uri, kept: null, edit: defaultEdit(clipMs), clipMs, bytes, release }),
    );
  }, [post, isLive, seconds, get, id]);
  const target = useMemo(() => {
    const { boardName, uuid, angle, isMirror } = climb;
    if (wholeClimb && board) {
      const difficulty = climb.difficulty ?? wholeClimb.difficulty;
      return videoPostTarget({ ...wholeClimb, difficulty }, { ...board, angle }, isMirror);
    }
    const name = climb.name ?? t('card.climb');
    return targetWithoutClimb({ boardName, uuid, name, angle, isMirror }, climb.difficulty);
  }, [climb, wholeClimb, board, t]);

  const step: ComponentProps<typeof ShareReelStep> | null = reel
    ? { ...reel, target, generation, onOpened: markHandedOver, onBack: closeReel }
    : null;
  return { shareToReels, step };
}
