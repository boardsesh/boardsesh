import { and, eq, inArray, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { db } from '../../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { batchedLookup, type PendingLookups } from '../../../../services/batched-lookup';

/**
 * The name and picture "by Sam ›" shows. Display name and avatar are the two
 * fields every climber's public profile shows, private accounts included
 * (`publicProfile`), so naming the creator of a playlist the viewer can already
 * read discloses nothing new. The name follows the rule every other surface
 * uses (comments, follows, the profile header): the profile's display name,
 * else the account name, else "Anonymous". `creatorDisplayNameSql` is the same
 * rule for a query that selects it in SQL.
 */
export type PlaylistCreatorSummary = {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
};

type CreatorColumns = {
  userId: string;
  name: string | null;
  image: string | null;
  displayName: string | null;
  avatarUrl: string | null;
};

function toCreatorSummary(row: CreatorColumns): PlaylistCreatorSummary {
  return {
    userId: row.userId,
    displayName: row.displayName || row.name || 'Anonymous',
    avatarUrl: row.avatarUrl || row.image || null,
  };
}

/**
 * `toCreatorSummary`'s name rule in SQL, for queries that LEFT JOIN
 * `user_profiles` onto `users`. NULLIF keeps an empty display name falling
 * through, exactly as the JS `||` does.
 */
export const creatorDisplayNameSql = sql<string>`COALESCE(NULLIF(${dbSchema.userProfiles.displayName}, ''), NULLIF(${dbSchema.users.name}, ''), 'Anonymous')`;

const CREATOR_COLUMNS = {
  name: dbSchema.users.name,
  image: dbSchema.users.image,
  displayName: dbSchema.userProfiles.displayName,
  avatarUrl: dbSchema.userProfiles.avatarUrl,
} as const;

/**
 * "Saved by N": how many climbers OTHER than the owner keep this playlist, by a
 * pin (what Save writes) or a follow (what older apps wrote). UNION, not UNION
 * ALL, so a climber who did both counts once. Correlated on the playlist's id,
 * uuid and owner, so a list query sorts on it without a second pass, and the
 * batched field resolvers below read the very same definition.
 *
 * Both tables are indexed on the playlist column and unique per (user,
 * playlist), so each arm is an index range of at most the playlist's savers.
 */
export function playlistSaveCountSql(playlist: { id: SQLWrapper; uuid: SQLWrapper }, ownerId: SQLWrapper): SQL<number> {
  return sql<number>`(SELECT count(*)::int FROM (
      SELECT save_pin.user_id AS saver_id FROM ${dbSchema.userPlaylistPins} save_pin
        WHERE save_pin.playlist_id = ${playlist.id}
      UNION
      SELECT save_follow.follower_id AS saver_id FROM ${dbSchema.playlistFollows} save_follow
        WHERE save_follow.playlist_uuid = ${playlist.uuid}
    ) playlist_savers WHERE playlist_savers.saver_id IS DISTINCT FROM ${ownerId})`;
}

/** Save counts for many playlists in one query. Keyed by the playlist's numeric id as a string. */
export async function getPlaylistSaveCounts(playlistIds: string[]): Promise<ReadonlyMap<string, number>> {
  if (playlistIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({
      id: dbSchema.playlists.id,
      saveCount: playlistSaveCountSql(dbSchema.playlists, dbSchema.playlistOwnership.userId),
    })
    .from(dbSchema.playlists)
    .leftJoin(
      dbSchema.playlistOwnership,
      and(
        eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id),
        eq(dbSchema.playlistOwnership.role, 'owner'),
      ),
    )
    .where(inArray(dbSchema.playlists.id, playlistIds.map(BigInt)));
  return new Map(rows.map((row) => [row.id.toString(), row.saveCount]));
}

/** The owner of each playlist, in one query. Keyed by the playlist's numeric id as a string. */
export async function getPlaylistOwnerSummaries(
  playlistIds: string[],
): Promise<ReadonlyMap<string, PlaylistCreatorSummary>> {
  if (playlistIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({ playlistId: dbSchema.playlistOwnership.playlistId, userId: dbSchema.users.id, ...CREATOR_COLUMNS })
    .from(dbSchema.playlistOwnership)
    .innerJoin(dbSchema.users, eq(dbSchema.users.id, dbSchema.playlistOwnership.userId))
    .leftJoin(dbSchema.userProfiles, eq(dbSchema.userProfiles.userId, dbSchema.users.id))
    .where(
      and(
        inArray(dbSchema.playlistOwnership.playlistId, playlistIds.map(BigInt)),
        eq(dbSchema.playlistOwnership.role, 'owner'),
      ),
    );
  return new Map(rows.map((row) => [row.playlistId.toString(), toCreatorSummary(row)]));
}

/** Creator summaries for many users, in one query. Keyed by user id. */
export async function getCreatorSummaries(userIds: string[]): Promise<ReadonlyMap<string, PlaylistCreatorSummary>> {
  if (userIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({ userId: dbSchema.users.id, ...CREATOR_COLUMNS })
    .from(dbSchema.users)
    .leftJoin(dbSchema.userProfiles, eq(dbSchema.userProfiles.userId, dbSchema.users.id))
    .where(inArray(dbSchema.users.id, userIds));
  return new Map(rows.map((row) => [row.userId, toCreatorSummary(row)]));
}

// Every value below depends only on the ids asked for, never on the viewer: the
// query that produced the parent already decided the viewer may see it. So one
// batch can serve every request resolving in the same pass.
const pendingSaveCounts: PendingLookups<ReadonlyMap<string, number>> = new Map();
const pendingOwnerSummaries: PendingLookups<ReadonlyMap<string, PlaylistCreatorSummary>> = new Map();
const pendingCreatorSummaries: PendingLookups<ReadonlyMap<string, PlaylistCreatorSummary>> = new Map();

/** `saveCount` for one playlist, batched with every sibling asking in the same pass. */
export async function loadPlaylistSaveCount(playlistId: string): Promise<number> {
  const counts = await batchedLookup(pendingSaveCounts, 'saveCount', [playlistId], getPlaylistSaveCounts);
  return counts.get(playlistId) ?? 0;
}

/** The owner of one playlist, batched. Null only for a playlist with no owner row. */
export async function loadPlaylistOwnerSummary(playlistId: string): Promise<PlaylistCreatorSummary | null> {
  const owners = await batchedLookup(pendingOwnerSummaries, 'owner', [playlistId], getPlaylistOwnerSummaries);
  return owners.get(playlistId) ?? null;
}

/** One user's creator summary, batched. */
export async function loadCreatorSummary(userId: string): Promise<PlaylistCreatorSummary | null> {
  const creators = await batchedLookup(pendingCreatorSummaries, 'creator', [userId], getCreatorSummaries);
  return creators.get(userId) ?? null;
}
