import { and, count, eq } from 'drizzle-orm';
import { climbVideoWatchableCondition } from '@boardsesh/db/queries';
import { hostedBetaVideos as videos } from '@boardsesh/db/schema';
import { dbRead } from '../../db/client';
import { isWatchingOpenForNewAccounts } from './switches';

/**
 * How many videos on this climb, at every angle, somebody who is signed out could watch
 * once they sign up. Only the number: www shows it and sends them to the app, and no link
 * leaves the backend. Null as the viewer is what a new account is: it follows nobody and
 * reported nothing.
 *
 * 0 while new accounts can't watch, so www never promises what a sign-up doesn't get, and
 * on a spray wall, which www never shows. One query on `hosted_beta_videos_climb_idx`.
 */
export async function countVideosForNewAccounts(boardName: string, climbUuid: string): Promise<number> {
  if (boardName === 'spray' || !(await isWatchingOpenForNewAccounts())) {
    return 0;
  }
  const [row] = await dbRead
    .select({ total: count() })
    .from(videos)
    .where(and(eq(videos.boardName, boardName), eq(videos.climbUuid, climbUuid), climbVideoWatchableCondition(null)));
  return row?.total ?? 0;
}
