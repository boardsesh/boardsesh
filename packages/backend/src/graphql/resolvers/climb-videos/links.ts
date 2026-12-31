import { and, eq, inArray, sql } from 'drizzle-orm';
import { userActivityVisibilityCondition } from '@boardsesh/db/queries';
import { boardBetaLinks as links, userProfiles, type HostedBetaRow } from '@boardsesh/db/schema';
import {
  extractInstagramHandle,
  isBetaVideoUrl,
  isInstagramUrl,
  normalizeBetaVideoUrl,
} from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { betaLogReadable, betaPrivacyCondition } from '../shared/beta-privacy';
import { isKnownGone } from '../beta-videos/link-meta';

type VideoOnClimb = Pick<HostedBetaRow, 'userId' | 'boardName' | 'climbUuid'>;
type LinkRow = { link: string; tickUuid: string | null; foreignUsername: string | null; instagramUrl: string | null };

const placeOf = ({ userId, boardName, climbUuid }: VideoOnClimb) => JSON.stringify([userId, boardName, climbUuid]);
const unique = (values: string[]) => [...new Set(values)];

/**
 * Whoever adds a link need not be the one who climbs in it, so it has to be known to be theirs: it
 * is on a log of theirs, or it is a reel from the Instagram account on their profile. Any other
 * link keeps its card, because two cards for one send are better than hiding somebody else's.
 */
function isTheirOwn({ link, tickUuid, foreignUsername, instagramUrl }: LinkRow) {
  if (tickUuid !== null) {
    return true;
  }
  const handle = extractInstagramHandle(instagramUrl)?.toLowerCase();
  // The name on a TikTok says nothing about an Instagram account.
  return isInstagramUrl(link) && handle !== undefined && handle === foreignUsername?.trim().toLowerCase();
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
      thumbnail: links.thumbnail,
      tickUuid: sql<string | null>`CASE WHEN ${betaLogReadable(viewerId)} THEN ${links.tickUuid} END`,
      foreignUsername: links.foreignUsername,
      // Publishing a video doesn't publish the Instagram handle on a private profile.
      instagramUrl: sql<string | null>`CASE WHEN ${userActivityVisibilityCondition(links.createdByUserId, viewerId)}
        THEN ${userProfiles.instagramUrl} END`,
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
  // Only links of a climber on a climb with a video of theirs: the lists above also match across.
  const places = new Set(videos.map(placeOf));
  const own = found.filter(
    (row) => places.has(placeOf(row)) && isBetaVideoUrl(row.link) && isTheirOwn(row) && !isKnownGone(row),
  );
  const byPlace = new Map<string, string[]>();
  for (const row of own) {
    const place = placeOf(row);
    byPlace.set(place, [...(byPlace.get(place) ?? []), normalizeBetaVideoUrl(row.link)]);
  }
  return new Map(videos.map((video) => [video.id, byPlace.get(placeOf(video)) ?? []]));
}
