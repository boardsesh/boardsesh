import type { LinkAnswer, LinkQuestion } from '../link-picked';

/**
 * Nobody is asked while the picker is open. What fits is copied, and `bring-in` holds the copies back when there are so
 * many that the climber has to say so first. An iPhone doesn't tell how large a video is, and then `import-job` checks
 * the room for each of them.
 */
export function answerLinks(roomLeft: () => number) {
  let planned = 0;
  let withoutAccess = 0;
  const ask = async ({ about, count, bytes }: LinkQuestion): Promise<LinkAnswer> => {
    const needed = bytes ?? 0;
    if (roomLeft() - planned <= needed) {
      withoutAccess += about === 'access' ? count : 0;
      return 'leave';
    }
    planned += needed;
    return 'copy';
  };
  return {
    ask,
    /** What giving access would still bring in. */
    withoutAccess: () => withoutAccess,
  };
}
