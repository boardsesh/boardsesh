import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { approvedFollowerCondition } from './account';
import { notBlockedCondition } from './blocks';
import type { ViewerId } from './viewer';

type PrivacyResourceKind = 'board' | 'session';

/** A linked gym suppresses global board discovery, while direct board/radio reads remain independent. */
export function boardGymListedCondition(gymIdColumn: SQLWrapper): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM gyms discovery_gym
    WHERE discovery_gym.id = ${gymIdColumn}
      AND (discovery_gym.deleted_at IS NOT NULL OR NOT discovery_gym.is_public OR NOT discovery_gym.is_listed))`;
}

export function resourceAccessCondition(
  kind: PrivacyResourceKind,
  resourceIdColumn: SQLWrapper,
  viewerId: ViewerId,
  options: {
    allowUnlistedLink?: boolean;
    /**
     * With `allowUnlistedLink: false`, still treat an unlisted resource as open
     * where this holds (a listing's "the viewer is already in it"), in the same
     * single lookup rather than a second access check.
     */
    unlistedWhen?: SQL;
  } = {},
): SQL {
  const source =
    kind === 'board'
      ? sql`SELECT privacy_board.uuid AS id, privacy_board.owner_id AS owner_id,
      CASE WHEN privacy_board.owner_id = '00000000-0000-0000-0000-000000000000' THEN 'public' WHEN privacy_board.is_unlisted THEN 'unlisted' WHEN privacy_board.is_public THEN 'public' ELSE 'only_me' END AS audience
      FROM user_boards privacy_board WHERE privacy_board.deleted_at IS NULL`
      : sql`SELECT privacy_session.id AS id, privacy_session.created_by_user_id AS owner_id,
      CASE WHEN privacy_session.is_public THEN 'public' ELSE 'unlisted' END AS audience FROM board_sessions privacy_session`;
  const resolveAudienceIsPublic = () => {
    if (options.allowUnlistedLink === false) {
      if (options.unlistedWhen) {
        return sql`(COALESCE(privacy_override.audience, privacy_resource.audience) = 'public'
          OR (COALESCE(privacy_override.audience, privacy_resource.audience) = 'unlisted' AND ${options.unlistedWhen}))`;
      }
      return sql`COALESCE(privacy_override.audience, privacy_resource.audience) = 'public'`;
    }
    return sql`COALESCE(privacy_override.audience, privacy_resource.audience) IN ('public', 'unlisted')`;
  };
  const audienceIsPublic = resolveAudienceIsPublic();
  // A block closes the host's sessions to the other climber, except one they
  // already joined: that one is their own history, and cutting a live crew in
  // half would tell them who blocked them. A board is a place, not a person:
  // blockUser takes back the grants, and a public board stays public.
  const openDespiteBlock =
    kind === 'session' && viewerId
      ? sql`(${notBlockedCondition(sql`privacy_resource.owner_id`, viewerId)} OR EXISTS (
          SELECT 1 FROM board_session_participants block_joined
          WHERE block_joined.session_id = privacy_resource.id AND block_joined.user_id = ${viewerId})) AND `
      : sql``;
  const resourceCondition = sql`EXISTS (SELECT 1 FROM (${source}) privacy_resource
    LEFT JOIN resource_privacy privacy_override ON privacy_override.kind = ${kind} AND privacy_override.resource_id = privacy_resource.id
    LEFT JOIN resource_grants privacy_grant ON privacy_grant.kind = ${kind} AND privacy_grant.resource_id = privacy_resource.id AND privacy_grant.user_id = ${viewerId ?? null}
    WHERE privacy_resource.id = ${resourceIdColumn} AND (
      privacy_resource.owner_id = ${viewerId ?? null} OR (
        COALESCE(privacy_grant.status, 'pending') <> 'revoked' AND ${openDespiteBlock}(
          ${audienceIsPublic} OR (
            COALESCE(privacy_override.audience, privacy_resource.audience) <> 'only_me' AND (
              privacy_grant.status = 'approved' OR ${kind === 'session' ? sql`(privacy_override.resource_id IS NULL AND EXISTS (SELECT 1 FROM board_session_participants legacy_participant WHERE legacy_participant.session_id = privacy_resource.id AND legacy_participant.user_id = ${viewerId ?? null}))` : sql`false`} OR (
                (COALESCE(privacy_override.audience, privacy_resource.audience) = 'followers' OR COALESCE(privacy_override.inherit_followers, false))
                AND ${approvedFollowerCondition(sql`privacy_resource.owner_id`, viewerId)}
              )
            )
          )
        )
      )
    ))`;
  return resourceCondition;
}

/**
 * Whether a board is listed in the viewer's Friends' boards. Friends are people
 * who follow each other: the board's owner follows the viewer AND the viewer
 * follows the owner (`user_follows` holds approved follows only, so a pending
 * request to a private account counts for neither side). A one-way follow, in
 * either direction, lists nothing: a stranger who follows a public account
 * cannot push their boards onto its shelf, and following someone does not list
 * their boards to you until they follow you back. Each direction is one
 * `unique_user_follow` (follower_id, following_id) probe per owner.
 *
 * The viewer-follows-owner half is `approvedFollowerCondition`, the same rule
 * `canViewActivityIdentity` names a private owner on, so every listed card may
 * show its owner, and `FriendBoard.owner` agrees with `UserBoard.owner*`.
 *
 * Then the audience:
 * - Public and Followers boards are listed and open (the viewer follows the
 *   owner).
 * - Unlisted boards are listed, and open, when the owner turned on "Show to
 *   friends" (`listed_to_followers`) or the viewer already holds the board
 *   (approved grant, follower inheritance).
 * - Invite-only boards are listed when the owner turned the switch on. Without
 *   an approved grant they are a request card (`resourceAccessCondition` says no).
 * - Only me is never listed, and a revoked grant hides the board from that viewer.
 *
 * Listing opens nothing. `honourListedToFollowers: false` (privacy controls
 * off, so the owner cannot reach the switch or answer a request) reads every
 * switch as off and lists only boards the viewer can already open.
 */
export function mutualFollowListingCondition(
  boardUuidColumn: SQLWrapper,
  ownerIdColumn: SQLWrapper,
  viewerId: ViewerId,
  options: { honourListedToFollowers: boolean },
): SQL {
  if (!viewerId) {
    return sql`false`;
  }
  const friends = sql`EXISTS (SELECT 1 FROM user_follows owner_follow
      WHERE owner_follow.follower_id = ${ownerIdColumn} AND owner_follow.following_id = ${viewerId})
    AND ${approvedFollowerCondition(ownerIdColumn, viewerId)}`;
  const readable = resourceAccessCondition('board', boardUuidColumn, viewerId, {
    allowUnlistedLink: false,
    unlistedWhen: options.honourListedToFollowers ? sql`privacy_override.listed_to_followers` : undefined,
  });
  // With the controls off nobody can answer a request, so only boards the
  // viewer can open are listed: no dead Ask button.
  if (!options.honourListedToFollowers) {
    return sql`(${friends} AND ${readable})`;
  }
  // The viewer follows the owner, so a Followers board is always readable and
  // only an opted-in Invite-only board can be listed without being readable.
  // Invite-only exists only as an override row, never as a legacy board flag.
  return sql`(${friends} AND (${readable} OR EXISTS (SELECT 1 FROM resource_privacy listed_policy
    WHERE listed_policy.kind = 'board' AND listed_policy.resource_id = ${boardUuidColumn}
      AND listed_policy.audience = 'invite_only' AND listed_policy.listed_to_followers
      AND NOT EXISTS (SELECT 1 FROM resource_grants listed_revoked
        WHERE listed_revoked.kind = 'board' AND listed_revoked.resource_id = ${boardUuidColumn}
          AND listed_revoked.user_id = ${viewerId} AND listed_revoked.status = 'revoked'))))`;
}

/**
 * Whether an item (a tick, a session card) may name the board it happened on:
 * its name, place, gym or distance. The item's own visibility follows its
 * author; this decides only the board fields on it. A log is not a link, so an
 * unlisted board is named only to people who already hold it, and a deleted or
 * unresolvable board is never named. Pass the item's author to keep their own
 * logbook naming every wall they climbed on.
 */
export function boardIdentityVisibleCondition(
  boardIdColumn: SQLWrapper,
  viewerId: ViewerId,
  authorIdColumn?: SQLWrapper,
): SQL<boolean> {
  const viewerIsAuthor = authorIdColumn && viewerId ? sql`${authorIdColumn} = ${viewerId} OR ` : sql``;
  return sql<boolean>`(${boardIdColumn} IS NOT NULL AND (${viewerIsAuthor}EXISTS (
    SELECT 1 FROM user_boards privacy_identity_board
    WHERE privacy_identity_board.id = ${boardIdColumn} AND privacy_identity_board.deleted_at IS NULL
      AND ${boardGymListedCondition(sql`privacy_identity_board.gym_id`)}
      AND ${resourceAccessCondition('board', sql`privacy_identity_board.uuid`, viewerId, { allowUnlistedLink: false })}
  )))`;
}

/** Every current and legacy board a session names, for location redaction. */
function sessionBoardReferences(sessionIdColumn: SQLWrapper): SQL {
  // Match the shared board-path parsers: repeated/leading slashes and an optional
  // two-letter locale are accepted. Legacy path-only sessions still name a wall.
  const pathSource = sql`SELECT privacy_path_source.id,
    regexp_replace(regexp_replace(trim(both '/' from privacy_path_source.board_path), '/+', '/', 'g'), '^[a-z]{2}/', '') AS path
    FROM board_sessions privacy_path_source`;
  return sql`(
      SELECT privacy_parent_session.board_id FROM board_sessions privacy_parent_session
      WHERE privacy_parent_session.id = ${sessionIdColumn} AND privacy_parent_session.board_id IS NOT NULL
      UNION SELECT privacy_parent_membership.board_id FROM session_boards privacy_parent_membership
      WHERE privacy_parent_membership.session_id = ${sessionIdColumn}
      UNION SELECT privacy_named_board.id FROM (${pathSource}) privacy_named_session
      LEFT JOIN user_boards privacy_named_board ON privacy_named_board.slug = split_part(privacy_named_session.path, '/', 2)
        AND privacy_named_board.deleted_at IS NULL
      WHERE privacy_named_session.id = ${sessionIdColumn} AND split_part(privacy_named_session.path, '/', 1) = 'b'
      UNION SELECT privacy_spray_board.id FROM (${pathSource}) privacy_spray_session
      LEFT JOIN spray_walls privacy_spray_wall ON privacy_spray_wall.layout_id = CASE
        WHEN split_part(privacy_spray_session.path, '/', 2) ~ '^[0-9]{1,18}$'
        THEN split_part(privacy_spray_session.path, '/', 2)::bigint ELSE NULL END
        AND privacy_spray_wall.deleted_at IS NULL
      LEFT JOIN user_boards privacy_spray_board ON privacy_spray_board.uuid = privacy_spray_wall.board_uuid
        AND privacy_spray_board.deleted_at IS NULL
      WHERE privacy_spray_session.id = ${sessionIdColumn} AND split_part(privacy_spray_session.path, '/', 1) = 'spray'
    )`;
}

/**
 * Distances and coordinates must respect every referenced board's location policy.
 * Only a live board that denies the viewer blocks: an unresolvable or soft-deleted
 * parent has no policy left to enforce, so it never hides the session's own place.
 * An admin-hidden spray wall withholds its sessions' place from everyone but its
 * owner, the same spray wall rule that hides the wall itself.
 */
export function sessionBoardLocationCondition(sessionIdColumn: SQLWrapper, viewerId: ViewerId): SQL {
  return sql`NOT EXISTS (
    SELECT 1 FROM ${sessionBoardReferences(sessionIdColumn)} privacy_parent_refs
    JOIN user_boards privacy_parent_board ON privacy_parent_board.id = privacy_parent_refs.board_id
      AND privacy_parent_board.deleted_at IS NULL
    WHERE NOT ${resourceAccessCondition('board', sql`privacy_parent_board.uuid`, viewerId, { allowUnlistedLink: false })}
      OR NOT ${resourceLocationCondition(sql`privacy_parent_board.uuid`, viewerId)}
      OR EXISTS (SELECT 1 FROM spray_walls privacy_hidden_wall
        WHERE privacy_hidden_wall.board_uuid = privacy_parent_board.uuid
          AND privacy_hidden_wall.hidden_at IS NOT NULL
          AND privacy_parent_board.owner_id IS DISTINCT FROM ${viewerId ?? null})
  )`;
}

/** Separate location policy; knowledge of a board UUID alone cannot reveal its address. */
export function resourceLocationCondition(boardUuid: SQLWrapper, viewerId: ViewerId): SQL {
  return sql`EXISTS (SELECT 1 FROM user_boards privacy_location_board
    LEFT JOIN resource_privacy privacy_location_override ON privacy_location_override.kind = 'board'
      AND privacy_location_override.resource_id = privacy_location_board.uuid
    LEFT JOIN resource_grants privacy_location_grant ON privacy_location_grant.kind = 'board'
      AND privacy_location_grant.resource_id = privacy_location_board.uuid AND privacy_location_grant.user_id = ${viewerId ?? null}
    WHERE privacy_location_board.uuid = ${boardUuid} AND privacy_location_board.deleted_at IS NULL
      AND (privacy_location_board.owner_id = ${viewerId ?? null} OR (
        ${resourceAccessCondition('board', sql`privacy_location_board.uuid`, viewerId)} AND CASE
          COALESCE(privacy_location_override.location_audience, CASE WHEN privacy_location_board.hide_location THEN 'only_me' ELSE 'public' END)
          WHEN 'public' THEN true
          WHEN 'followers' THEN ${approvedFollowerCondition(sql`privacy_location_board.owner_id`, viewerId)}
          WHEN 'members' THEN privacy_location_grant.status = 'approved'
          ELSE false END
      )))`;
}
