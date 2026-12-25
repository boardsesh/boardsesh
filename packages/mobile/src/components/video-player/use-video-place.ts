import { useTranslation } from 'react-i18next';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { videoPlace, whatOthersSee } from '../../lib/climb-videos/video-place';

/**
 * Where a video was filmed, and for its own climber what others see of it when that is something else. Null for one of theirs that the server has not described yet.
 */
export function useVideoPlace(
  { climb: { boardName }, climber }: ShownVideo,
  { board, namesLostBoard }: Pick<ShownVideo, 'board' | 'namesLostBoard'>,
): { place: string; note: string | null } | null {
  const { t } = useTranslation('video');
  if (!climber) {
    return null;
  }
  return {
    place: videoPlace(board, boardName, t),
    note: namesLostBoard ? t('place.lost') : board && whatOthersSee(board, boardName, t),
  };
}
