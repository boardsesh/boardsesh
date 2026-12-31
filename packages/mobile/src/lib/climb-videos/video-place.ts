import { boardTypeLabel } from '@boardsesh/board-constants';
import { boardLayoutName } from '@boardsesh/board-config';
import type { ClimbVideoBoard, ClimbVideoWallSize } from '../video-post/climb-video-requests';

type Translate = (key: string, options?: Record<string, string>) => string;
/** What there is to say about where a video was filmed. */
export type VideoPlaceBoard = Pick<ClimbVideoBoard, 'name' | 'gymName'>;

/** What a video says about its board: which one, or how big the wall was. Never both. */
export type FilmedOn = { board: ClimbVideoBoard | null; wallSize: ClimbVideoWallSize | null };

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

/** For its climber, in a list of boards to pick: who sees the name and the gym of this one on the video. */
export function whoSeesIt({ seenBy }: Pick<ClimbVideoBoard, 'seenBy'>, t: Translate): string {
  switch (seenBy) {
    case 'EVERYONE':
      return t('video:place.byEveryone');
    case 'WITH_ACCESS':
      return t('video:place.byAccess');
    case 'NOBODY':
      return t('video:log.onlyYou');
    default:
      return t('video:place.byMaybe');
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

/** Where a video was filmed that only says how big the wall was: "Kilter Homewall · 10×12". The same for everybody. */
export const sizedWall = (boardName: string, layoutId: number | null | undefined, { label }: ClimbVideoWallSize) =>
  `${boardLayoutName(boardName, layoutId ?? null)} · ${label}`;

/** "12×14" is no word. Any other name of a size is said as it is written. */
export const spokenSize = (label: string, t: Translate) =>
  label.replace(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)/g, (_all, width: string, height: string) =>
    t('video:place.spokenSize', { width, height }),
  );
