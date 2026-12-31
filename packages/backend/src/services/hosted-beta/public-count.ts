import { and, count, eq } from 'drizzle-orm';
import { climbVideoWatchableCondition } from '@boardsesh/db/queries';
import { hostedBetaVideos as videos } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { watchingForEveryone } from './switches';

/**
 * How many videos on this climb, at every angle, somebody who is signed out may watch. Only the
 * number: www shows it on the climb's page, and no link leaves the backend. Null as the viewer
 * is somebody who is signed out: they follow nobody and reported nothing.
 *
 * 0 while watching isn't on for everyone (then nobody who is signed out watches anything), and
 * on a spray wall, which www never shows. Null while PostHog doesn't answer about watching:
 * www keeps a page with 0 for 30 days and nothing would refresh it once PostHog is back, so
 * the section is unavailable then, and www doesn't keep the page.
 *
 * One query on `hosted_beta_videos_climb_idx`, on the primary: a climb's page is refreshed
 * right after a commit there (`climb-pages.ts`), and a replica behind it could hand www the
 * old count to keep for 30 days.
 */
export async function countVideosForNewAccounts(boardName: string, climbUuid: string): Promise<number | null> {
  if (boardName === 'spray') {
    return 0;
  }
  const watching = await watchingForEveryone();
  if (watching !== 'open') {
    return watching === 'unknown' ? null : 0;
  }
  const [row] = await db
    .select({ total: count() })
    .from(videos)
    .where(and(eq(videos.boardName, boardName), eq(videos.climbUuid, climbUuid), climbVideoWatchableCondition(null)));
  return row?.total ?? 0;
}
