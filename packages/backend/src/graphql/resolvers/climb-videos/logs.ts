import { and, inArray } from 'drizzle-orm';
import { climbVideoLogCondition } from '@boardsesh/db/queries';
import { boardseshTicks as ticks, hostedBetaVideos as videos, type HostedBetaRow } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { tickPrivacyCondition } from '../shared/activity-privacy';

/**
 * The logs that these videos are on, by the id of the video, as far as this viewer may
 * read them and know whose they are. One query for all of them, or none.
 */
export async function logsOfVideos(rows: { video: HostedBetaRow }[], viewerId: string | null) {
  const videoIds = rows.filter(({ video }) => video.tickUuid !== null).map(({ video }) => video.id);
  if (videoIds.length === 0) {
    return new Map<string, string>();
  }
  const found = await db
    .select({ videoId: videos.id, logUuid: ticks.uuid })
    .from(videos)
    .innerJoin(ticks, climbVideoLogCondition(viewerId))
    // Whoever has the video has the climb open already, so an unlisted one is no secret.
    .where(and(inArray(videos.id, videoIds), tickPrivacyCondition(viewerId, ticks, true, 'by-reference')));
  return new Map(found.map(({ videoId, logUuid }) => [videoId, logUuid]));
}
