import { useTranslation } from 'react-i18next';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { sizedWall, videoPlace, whatOthersSee } from '../../lib/climb-videos/video-place';

/**
 * Where a video was filmed, or how big the wall was, the gym to open there, and for its own climber what others see
 * of it when that is something else. Null for one of theirs that the server has not described yet.
 */
export function useVideoPlace(
  { climb: { boardName, layoutId }, climber }: ShownVideo,
  { board, wallSize, namesLostBoard }: Pick<ShownVideo, 'board' | 'wallSize' | 'namesLostBoard'>,
): { place: string; gym: { uuid: string; name: string } | null; note: string | null } | null {
  const { t } = useTranslation('video');
  if (!climber) {
    return null;
  }
  const gymName = board?.gymName?.trim();
  return {
    place: wallSize && !board ? sizedWall(boardName, layoutId, wallSize) : videoPlace(board, boardName, t),
    gym: board?.gymUuid && gymName ? { uuid: board.gymUuid, name: gymName } : null,
    note: namesLostBoard ? t('place.lost') : board && whatOthersSee(board, boardName, t),
  };
}
