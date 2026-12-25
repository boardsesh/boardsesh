import { boardTypeLabel } from '@boardsesh/board-constants';
import type { ClimbVideoBoard } from '../video-post/climb-video-requests';

type Translate = (key: string, options?: Record<string, string>) => string;
/** What there is to say about where a video was filmed. */
export type VideoPlaceBoard = Pick<ClimbVideoBoard, 'name' | 'gymName'>;

/** The type of board, for when its name is nobody's business: "Kilter Board", or "Spraywall". */
export function boardTypeName(boardName: string, t: Translate): string {
  if (boardName === 'spray') {
    return t('video:place.spraywall');
  }
  const label = boardTypeLabel(boardName);
  return /board$/i.test(label) ? label : `${label} Board`;
}

/** For its climber: what others see when a board's name is not for everyone. Null when it is, or when nobody can say yet. */
export function whatOthersSee(
  { seenBy }: Pick<ClimbVideoBoard, 'seenBy'>,
  boardName: string,
  t: Translate,
): string | null {
  const type = boardTypeName(boardName, t);
  switch (seenBy) {
    case 'NOBODY':
      return t('video:place.onlyType', { type });
    case 'WITH_ACCESS':
      return t('video:place.withoutAccess', { type });
    default:
      return null;
  }
}

/**
 * Where a video was filmed, "Kilter Fullride · Blochaus". A board that is named after its gym says that
 * once. Without a board that may be named it is only the type.
 */
export function videoPlace(board: VideoPlaceBoard | null, boardName: string, t: Translate): string {
  const name = board?.name.trim() || boardTypeName(boardName, t);
  const gym = board?.gymName?.trim();
  return !gym || name.toLowerCase().includes(gym.toLowerCase()) ? name : `${name} · ${gym}`;
}
