import type { DiscoverablePlaylist } from '@boardsesh/graphql/operations/playlists';
import type { PlaylistCoverGradeProps } from '../playlists/playlist-cover-grade';
import { playlistStampProps, type PlaylistStampProps } from '../playlists/playlist-stamp';

/**
 * The grade a card's caption prints: none beside a grade cover, which already
 * prints it in big type (Discover round 5). A card and its shelf both read
 * this, so the shelf makes room for exactly the line the card draws.
 */
export function captionGrade(grade: string | null | undefined, cover: PlaylistCoverGradeProps): string | null {
  return cover.coverBoardType ? null : grade || null;
}

/**
 * A Boardsesh list's angle in its caption ("40°"): none when its grade cover's
 * kicker already says it ("KILTER 40°").
 */
export function captionAngle(angle: string | null, cover: PlaylistCoverGradeProps): string | null {
  return cover.coverBoardType && cover.coverAngle != null ? null : angle;
}

type StampedPlaylist = Pick<DiscoverablePlaylist, 'creatorId' | 'creatorName' | 'creator' | 'saveCount'>;

/**
 * A Discover card's stamp (`playlistStampProps`): Discover lists only public
 * playlists, so every one may show its count. `showFace` is false on a shelf of
 * one creator's lists.
 */
export function discoverCardStamp(
  playlist: StampedPlaylist,
  viewerId: string | null | undefined,
  showFace = true,
): PlaylistStampProps {
  return playlistStampProps(
    {
      creatorId: playlist.creatorId,
      creatorName: playlist.creator?.displayName ?? playlist.creatorName,
      creatorAvatarUrl: playlist.creator?.avatarUrl ?? null,
      saveCount: playlist.saveCount,
    },
    { viewerId, showFace },
  );
}
