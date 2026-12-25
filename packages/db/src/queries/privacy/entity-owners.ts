import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { ViewerId } from './viewer';

/**
 * The playlist uuid inside a `playlist_climb` entity id, or NULL when the id is
 * not that shape. The id is `<playlistUuid>:<climbUuid>`, or `<playlistUuid>:_all`
 * for the playlist's general thread; `validateEntityExists` (backend
 * `social/entity-validation.ts`) rejects any other shape before a comment or
 * vote is written, and the web and mobile playlist screens build it. A malformed
 * id names no playlist, so it grants nothing.
 */
export function playlistClimbEntityPlaylistUuid(entityIdColumn: SQLWrapper): SQL<string | null> {
  return sql<string | null>`CASE WHEN (${entityIdColumn})::text ~ '^[^:]+:[^:]+$'
    THEN split_part((${entityIdColumn})::text, ':', 1) ELSE NULL END`;
}

/** The climb uuid (or `_all`) inside a well-formed `playlist_climb` entity id, else NULL. */
export function playlistClimbEntityClimbUuid(entityIdColumn: SQLWrapper): SQL<string | null> {
  return sql<string | null>`CASE WHEN (${entityIdColumn})::text ~ '^[^:]+:[^:]+$'
    THEN split_part((${entityIdColumn})::text, ':', 2) ELSE NULL END`;
}

/**
 * The video a `climb_video` entity id names, or NULL when the id is not a UUID in
 * lower case. The cast can't fail that way, and one video has one spelling: votes are
 * found by the text of the id, so a second spelling would be a second like.
 */
export function climbVideoEntityId(entityIdColumn: SQLWrapper): SQL<string | null> {
  return sql<string | null>`CASE WHEN (${entityIdColumn})::text ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    THEN (${entityIdColumn})::text::uuid ELSE NULL END`;
}

/**
 * Where one kind of item keeps its owner: the aliased table(s) holding it, the
 * match on its id (plus any rule that leaves it ownerless, such as a soft
 * delete or a non-owner role), and the column naming the owner.
 */
type EntityOwnerSource = {
  from: SQL;
  item: (entityId: SQLWrapper) => SQL;
  owner: SQL;
};

/**
 * The one definition of who owns an item a comment, like or notification is
 * about: the tick's climber, the session's host, the climb's setter (its
 * Boardsesh `user_id`), the playlist's owner, the comment's author, the board's
 * or gym's owner, the climber who posted the video. A deleted board, gym or video
 * has no owner here, nor has a clip from the pilot, and a type missing
 * from this table (a proposal, `beta`, anything unknown) has none at all.
 *
 * {@link entityOwnerCondition} asks it "does the viewer own this?" inside a
 * read, and {@link entityOwnerIdsQuery} asks it "who owns this?" when a new
 * comment needs its recipients. Both read the same rows, so the owner who may
 * read every comment on an item and the owner told about a new one cannot
 * drift apart.
 *
 * A proposal has no owner. It is moderation on someone else's climb: its
 * proposer reads other people's comments on it and hears about its votes and
 * outcome by the same account rule as everyone else: a private moderator, voter
 * or later reporter is named to them only if they follow that account.
 */
const ENTITY_OWNER_SOURCES = {
  tick: {
    from: sql`boardsesh_ticks owner_tick`,
    item: (entityId) => sql`owner_tick.uuid = ${entityId}`,
    owner: sql`owner_tick.user_id`,
  },
  session: {
    from: sql`board_sessions owner_session`,
    item: (entityId) => sql`owner_session.id = ${entityId}`,
    owner: sql`owner_session.created_by_user_id`,
  },
  climb: {
    from: sql`board_climbs owner_climb`,
    item: (entityId) => sql`owner_climb.uuid = ${entityId}`,
    owner: sql`owner_climb.user_id`,
  },
  playlist_climb: {
    from: sql`playlists owner_playlist
      JOIN playlist_ownership owner_playlist_role ON owner_playlist_role.playlist_id = owner_playlist.id`,
    item: (entityId) =>
      sql`owner_playlist.uuid = ${playlistClimbEntityPlaylistUuid(entityId)} AND owner_playlist_role.role = 'owner'`,
    owner: sql`owner_playlist_role.user_id`,
  },
  comment: {
    from: sql`comments owner_comment`,
    item: (entityId) => sql`owner_comment.uuid = ${entityId}`,
    owner: sql`owner_comment.user_id`,
  },
  board: {
    from: sql`user_boards owner_board`,
    item: (entityId) => sql`owner_board.uuid = ${entityId} AND owner_board.deleted_at IS NULL`,
    owner: sql`owner_board.owner_id`,
  },
  gym: {
    from: sql`gyms owner_gym`,
    item: (entityId) => sql`owner_gym.uuid = ${entityId} AND owner_gym.deleted_at IS NULL`,
    owner: sql`owner_gym.owner_id`,
  },
  climb_video: {
    from: sql`hosted_beta_videos owner_video`,
    item: (entityId) => sql`owner_video.id = ${climbVideoEntityId(entityId)} AND owner_video.posted_at IS NOT NULL`,
    owner: sql`owner_video.user_id`,
  },
} satisfies Record<string, EntityOwnerSource>;

/** An entity type that has an owner in {@link ENTITY_OWNER_SOURCES}. */
export type OwnedEntityType = keyof typeof ENTITY_OWNER_SOURCES;

const OWNED_ENTITY_TYPES = Object.keys(ENTITY_OWNER_SOURCES) as OwnedEntityType[];

function isOwnedEntityType(entityType: string): entityType is OwnedEntityType {
  return Object.hasOwn(ENTITY_OWNER_SOURCES, entityType);
}

/**
 * Whether the viewer owns the item a comment, like or notification is about
 * (see {@link ENTITY_OWNER_SOURCES}). An owner sees every comment and like on
 * their own item, whatever the commenter's account privacy.
 *
 * The entity type is compared as text: social columns are enums, and callers
 * also pass the non-social types `content_privacy` covers (which own nothing).
 */
export function entityOwnerCondition(
  entityType: string | SQLWrapper,
  entityIdColumn: SQLWrapper,
  viewerId: ViewerId,
): SQL<boolean> {
  if (!viewerId) {
    return sql<boolean>`false`;
  }
  // The type names are this module's own constants, so they go in as literals:
  // the CASE reads exactly as it did when it was written out by hand.
  const ownerCases = OWNED_ENTITY_TYPES.map((ownedType) => {
    const source = ENTITY_OWNER_SOURCES[ownedType];
    return sql`WHEN ${sql.raw(`'${ownedType}'`)} THEN EXISTS (SELECT 1 FROM ${source.from}
      WHERE ${source.item(entityIdColumn)} AND ${source.owner} = ${viewerId})`;
  });
  return sql<boolean>`COALESCE(CASE (${entityType})::text
    ${sql.join(ownerCases, sql`\n    `)}
    ELSE false END, false)`;
}

/**
 * The owners of one item, as a query returning `owner_id` rows (usually one,
 * none for an ownerless item; a playlist can name more than one owner). Null for
 * a type that has no owner, such as a proposal. The same rows
 * {@link entityOwnerCondition} admits, so a notification goes exactly to the
 * people the privacy rule treats as the item's owner.
 */
export function entityOwnerIdsQuery(entityType: string, entityId: string): SQL | null {
  if (!isOwnedEntityType(entityType)) {
    return null;
  }
  const source = ENTITY_OWNER_SOURCES[entityType];
  return sql`SELECT DISTINCT ${source.owner} AS owner_id FROM ${source.from}
    WHERE ${source.item(sql`${entityId}`)} AND ${source.owner} IS NOT NULL`;
}
