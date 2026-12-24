import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { playlists } from '../../schema/app/playlists';
import { contentVisibilityCondition } from './account';
import { notBlockedCondition } from './blocks';

/**
 * Owner/member grants survive account changes; only-me content is owner-only.
 * A block is the exception: an editor or viewer of somebody's playlist stops
 * seeing it while one of the two blocks the other, and sees it again after.
 */
export function playlistVisibilityCondition(
  viewerId: string | null | undefined,
  playlist: { id: SQLWrapper; uuid: SQLWrapper; isPublic: SQLWrapper } = playlists,
): SQL {
  return sql`(
    EXISTS (SELECT 1 FROM playlist_ownership privacy_member
      WHERE privacy_member.playlist_id = ${playlist.id} AND privacy_member.user_id = ${viewerId ?? null}
      AND (privacy_member.role = 'owner' OR (NOT EXISTS (
        SELECT 1 FROM content_privacy private_item WHERE private_item.entity_type = 'playlist'
        AND private_item.entity_id = ${playlist.uuid} AND private_item.audience = 'only_me'
      ) AND NOT EXISTS (
        SELECT 1 FROM playlist_ownership member_list_owner
        WHERE member_list_owner.playlist_id = ${playlist.id} AND member_list_owner.role = 'owner'
        AND NOT ${notBlockedCondition(sql`member_list_owner.user_id`, viewerId)}
      ))))
    OR EXISTS (SELECT 1 FROM playlist_ownership playlist_privacy_owner
      WHERE playlist_privacy_owner.playlist_id = ${playlist.id} AND playlist_privacy_owner.role = 'owner'
      AND (${playlist.isPublic} OR EXISTS (
        SELECT 1 FROM content_privacy shared_item WHERE shared_item.entity_type = 'playlist'
        AND shared_item.entity_id = ${playlist.uuid} AND shared_item.audience <> 'only_me'
      ))
      AND ${contentVisibilityCondition('playlist', playlist.uuid, sql`playlist_privacy_owner.user_id`, viewerId)}
    )
  )`;
}
export const playlistPrivacyCondition = playlistVisibilityCondition;
