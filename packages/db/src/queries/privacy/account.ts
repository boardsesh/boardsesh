import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { notBlockedCondition } from './blocks';
import type { ViewerId } from './viewer';

export function approvedFollowerCondition(userIdColumn: SQLWrapper, viewerId: ViewerId): SQL {
  if (!viewerId) {
    return sql`false`;
  }
  return sql`EXISTS (SELECT 1 FROM user_follows privacy_follow WHERE privacy_follow.follower_id = ${viewerId} AND privacy_follow.following_id = ${userIdColumn})`;
}

/**
 * The two follow each other. `user_follows` holds approved follows only, so a request that
 * waits counts for neither side. Each direction is one probe of `unique_user_follow`.
 */
export function mutualFollowCondition(userIdColumn: SQLWrapper, viewerId: ViewerId): SQL {
  if (!viewerId) {
    return sql`false`;
  }
  return sql`(EXISTS (SELECT 1 FROM user_follows follows_back
      WHERE follows_back.follower_id = ${userIdColumn} AND follows_back.following_id = ${viewerId})
    AND ${approvedFollowerCondition(userIdColumn, viewerId)})`;
}

/**
 * Adds the block rule to a visibility rule: it can only take away. Left out for
 * a signed-out reader, whose query never names `user_blocks`.
 */
function unlessBlocked(visible: SQL, userIdColumn: SQLWrapper, viewerId: ViewerId): SQL {
  return viewerId ? sql`(${visible} AND ${notBlockedCondition(userIdColumn, viewerId)})` : visible;
}

export function userActivityVisibilityCondition(userIdColumn: SQLWrapper, viewerId: ViewerId): SQL {
  const visible = sql`COALESCE((${viewerId ?? null} = ${userIdColumn} OR (NOT EXISTS (
    SELECT 1 FROM user_profiles privacy_profile WHERE privacy_profile.user_id = ${userIdColumn} AND privacy_profile.is_private = true
  )) OR ${approvedFollowerCondition(userIdColumn, viewerId)}), false)`;
  return unlessBlocked(visible, userIdColumn, viewerId);
}

export function contentVisibilityCondition(
  entityType: string | SQLWrapper,
  entityIdColumn: SQLWrapper,
  userIdColumn: SQLWrapper,
  viewerId: ViewerId,
): SQL {
  const approved = approvedFollowerCondition(userIdColumn, viewerId);
  // Social columns are enums; content_privacy also supports non-social text types.
  const entityTypeText = sql`${entityType}::text`;
  const visible = sql`COALESCE(((${userIdColumn} IS NULL AND NOT EXISTS (SELECT 1 FROM content_privacy orphan_privacy WHERE orphan_privacy.entity_type = ${entityTypeText} AND orphan_privacy.entity_id = ${entityIdColumn})) OR ${viewerId ?? null} = ${userIdColumn} OR EXISTS (
    SELECT 1 FROM users privacy_owner
    LEFT JOIN user_profiles privacy_profile ON privacy_profile.user_id = privacy_owner.id
    LEFT JOIN content_privacy privacy_content ON privacy_content.entity_type = ${entityTypeText}
      AND privacy_content.entity_id = ${entityIdColumn} AND privacy_content.owner_id = privacy_owner.id
    WHERE privacy_owner.id = ${userIdColumn} AND CASE
      WHEN privacy_content.audience = 'only_me' THEN false
      WHEN privacy_content.audience = 'followers' THEN ${approved}
      WHEN NOT COALESCE(privacy_profile.is_private, false) THEN true
      WHEN privacy_content.audience = 'public' AND privacy_content.public_consent_revision = privacy_profile.privacy_revision THEN true
      ELSE ${approved} END
  )), false)`;
  return unlessBlocked(visible, userIdColumn, viewerId);
}
