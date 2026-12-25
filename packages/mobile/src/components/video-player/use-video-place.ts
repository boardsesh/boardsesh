import { useTranslation } from 'react-i18next';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { boardTypeName, videoPlace } from '../../lib/climb-videos/video-place';

/**
 * Where a video was filmed, and for its own climber what others see instead when the name of the board is
 * not for them. Null for one of theirs that the server has not described yet.
 */
export function useVideoPlace(
  { climb: { boardName }, climber }: ShownVideo,
  board: ShownVideo['board'],
): { place: string; note: string | null } | null {
  const { t } = useTranslation('video');
  if (!climber) {
    return null;
  }
  return {
    place: videoPlace(board, boardName, t),
    note: board && !board.isShown ? t('place.onlyType', { type: boardTypeName(boardName, t) }) : null,
  };
}
