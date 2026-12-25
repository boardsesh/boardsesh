import type { ShownVideo } from './shown-video';
import { boardTypeName } from './video-place';

type Translate = (key: string, options?: Record<string, string | number>) => string;

/**
 * Why the server put a video in the feed, in words for under the names. Null for a reason this app doesn't
 * know: the server can have newer ones.
 */
export function whyInFeed(
  reason: string | undefined,
  { climb, climber }: Pick<ShownVideo, 'climb' | 'climber'>,
  t: Translate,
): string | null {
  switch (reason) {
    case 'TRIED':
      return t('video:pager.why.tried');
    case 'FOLLOWED': {
      const name = climber?.displayName?.trim();
      return name ? t('video:pager.why.followed', { name }) : t('video:pager.why.followedUnnamed');
    }
    case 'YOUR_LEVEL':
      // The video's own angle, which is what its climb is graded at. It is within 5° of theirs.
      return t('video:pager.why.level', { angle: climb.angle });
    case 'YOUR_LAYOUT':
      return t('video:pager.why.layout');
    case 'YOUR_BOARD_TYPE':
      return t('video:pager.why.boardType', { board: boardTypeName(climb.boardName, t) });
    default:
      return null;
  }
}
