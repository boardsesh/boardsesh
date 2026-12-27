import { and, eq, inArray } from 'drizzle-orm';
import { boardBetaLinks as links, userProfiles, type HostedBetaRow } from '@boardsesh/db/schema';
import { isBetaVideoUrl, normalizeBetaVideoUrl } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { betaPrivacyCondition } from '../shared/beta-privacy';
import { extractInstagramHandle } from '../beta-videos/queries';

type VideoOnClimb = Pick<HostedBetaRow, 'userId' | 'boardName' | 'climbUuid'>;
type LinkRow = { tickUuid: string | null; foreignUsername: string | null; instagramUrl: string | null };

const placeOf = ({ userId, boardName, climbUuid }: VideoOnClimb) => JSON.stringify([userId, boardName, climbUuid]);
const unique = (values: string[]) => [...new Set(values)];

/**
 * Whoever adds a link need not be the one who climbs in it. On a log it is theirs. Without
 * one it is, unless their profile names another Instagram account than the post is from.
 */
function isTheirOwn({ tickUuid, foreignUsername, instagramUrl }: LinkRow) {
  const handle = extractInstagramHandle(instagramUrl);
  const poster = foreignUsername?.trim();
  return tickUuid !== null || !handle || !poster || handle.toLowerCase() === poster.toLowerCase();
}

/**
 * The Instagram and TikTok addresses of what the climbers of these videos added to the same
 * climb themselves, as far as this viewer gets them from `betaLinks` too. By the id of the
 * video. Only pass videos that others see as well: one that is taken down stands for nothing.
 * One query for all of them, or none.
 */
export async function linksOfVideos(videos: HostedBetaRow[], viewerId: string | null): Promise<Map<string, string[]>> {
  const userIds = unique(videos.flatMap(({ userId }) => userId ?? []));
  if (userIds.length === 0) {
    return new Map();
  }
  const found = await db
    .select({
      userId: links.createdByUserId,
      boardName: links.boardType,
      climbUuid: links.climbUuid,
      link: links.link,
      tickUuid: links.tickUuid,
      foreignUsername: links.foreignUsername,
      instagramUrl: userProfiles.instagramUrl,
    })
    .from(links)
    .leftJoin(userProfiles, eq(userProfiles.userId, links.createdByUserId))
    .where(
      and(
        inArray(links.createdByUserId, userIds),
        inArray(links.boardType, unique(videos.map(({ boardName }) => boardName))),
        inArray(links.climbUuid, unique(videos.map(({ climbUuid }) => climbUuid))),
        betaPrivacyCondition(viewerId),
      ),
    )
    .orderBy(links.createdAt, links.link);
  const byPlace = new Map<string, string[]>();
  for (const row of found) {
    if (isBetaVideoUrl(row.link) && isTheirOwn(row)) {
      const place = placeOf(row);
      byPlace.set(place, [...(byPlace.get(place) ?? []), normalizeBetaVideoUrl(row.link)]);
    }
  }
  return new Map(videos.map((video) => [video.id, byPlace.get(placeOf(video)) ?? []]));
}
