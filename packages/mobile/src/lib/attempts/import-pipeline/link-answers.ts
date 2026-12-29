import type { Intake } from '../import-job-state';
import type { LinkAnswer, LinkQuestion } from '../link-picked';
import type { CopyCause, ForcedCopies } from './state';

/** `many` can be videos of two kinds, and then the general reason is the one to say. */
const causeOf = (about: LinkQuestion['about']): CopyCause => (about === 'many' ? 'unsupported' : about);

/**
 * Nobody is asked about videos that can't be linked. They are copied when they fit, and the run says afterwards how
 * many and why. An iPhone doesn't tell how large a video is, and then `import-job` checks the room for each of them.
 */
export function answerLinks(roomLeft: () => number) {
  const copied: ForcedCopies = {};
  let planned = 0;
  let withoutAccess = 0;
  const ask = async ({ about, count, bytes }: LinkQuestion): Promise<LinkAnswer> => {
    const needed = bytes ?? 0;
    if (roomLeft() - planned <= needed) {
      withoutAccess += about === 'access' ? count : 0;
      return 'leave';
    }
    planned += needed;
    const cause = causeOf(about);
    copied[cause] = (copied[cause] ?? 0) + count;
    return 'copy';
  };
  return {
    ask,
    /** What giving access would still bring in. */
    withoutAccess: () => withoutAccess,
    /** With the ones that were few enough for `link-picked` not to ask. */
    copiesOf: ({ items, copyReason }: Pick<Intake, 'items' | 'copyReason'>): ForcedCopies => {
      const answered = Object.values(copied).reduce((sum, count) => sum + count, 0);
      const others = items.length - answered;
      return copyReason && others > 0 ? { ...copied, [copyReason]: (copied[copyReason] ?? 0) + others } : copied;
    },
  };
}
