import { useTranslation } from 'react-i18next';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { videoPlace, whatOthersSee } from '../../lib/climb-videos/video-place';

/**
 * Where a video was filmed, the gym to open there, and for its own climber what others see of it when that is
 * something else. Null for one of theirs that the server has not described yet.
 */
export function useVideoPlace(
  { climb: { boardName }, climber }: ShownVideo,
  { board, namesLostBoard }: Pick<ShownVideo, 'board' | 'namesLostBoard'>,
): { place: string; gym: { uuid: string; name: string } | null; note: string | null } | null {
  const { t } = useTranslation('video');
  if (!climber) {
    return null;
  }
  const gymName = board?.gymName?.trim();
  return {
    place: videoPlace(board, boardName, t),
    gym: board?.gymUuid && gymName ? { uuid: board.gymUuid, name: gymName } : null,
    note: namesLostBoard ? t('place.lost') : board && whatOthersSee(board, boardName, t),
  };
}
