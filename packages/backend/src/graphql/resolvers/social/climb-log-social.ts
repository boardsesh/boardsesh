import { logTotals } from '../../../services/hosted-beta/thread-totals';
import { isFieldSelected } from '../shared/selected-fields';

export type ClimbLogSocial = { upvotes: number; userVote: number; commentCount: number };

export const NO_CLIMB_LOG_SOCIAL: ClimbLogSocial = { upvotes: 0, userVote: 0, commentCount: 0 };

/**
 * Likes, the viewer's own like and the reply count for one page of logs, with those of
 * the videos on them, in the same few statements however long the page is. Each number
 * is only counted when the client asked for its field, so an app from before likes on
 * logs pays for none.
 *
 * `tickUuids` must be logs the viewer may read: `climbLogs` hands over the rows
 * its own privacy conditions let through. Replies carry an audience of their
 * own, so they are counted through it: "2 replies" must not open onto one.
 */
export async function climbLogSocialCounts(
  tickUuids: readonly string[],
  viewerUserId: string | null,
  selectedFields: ReadonlySet<string> | null,
): Promise<ReadonlyMap<string, ClimbLogSocial>> {
  const wanted = {
    likes: isFieldSelected(selectedFields, 'upvotes'),
    ownLike: isFieldSelected(selectedFields, 'userVote'),
    comments: isFieldSelected(selectedFields, 'commentCount'),
  };
  if (!Object.values(wanted).includes(true)) {
    return new Map();
  }
  const totals = await logTotals(tickUuids, viewerUserId, wanted);
  return new Map(
    [...totals].map(([uuid, { upvotes, viewerLiked, commentCount }]) => [
      uuid,
      { upvotes, userVote: viewerLiked ? 1 : 0, commentCount },
    ]),
  );
}
