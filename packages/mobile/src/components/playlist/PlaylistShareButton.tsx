import { useCallback, useMemo } from 'react';
import type { ColorValue } from 'react-native';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import type { Playlist } from '@boardsesh/graphql/operations/playlists';
import { ShareIconButton } from '../ShareIconButton';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { track } from '../../lib/analytics';
import { WEB_BASE_URL } from '../../lib/env';
import { buildPlaylistOgImageUrl } from '../../lib/share-prewarm';
import { playlistShareMessage } from '../../lib/playlists/playlist-share-message';
import { useMakePlaylistPublic } from '../../lib/playlists/use-make-playlist-public';

export type PlaylistShareButtonPlaylist = Pick<
  Playlist,
  'uuid' | 'name' | 'boardType' | 'isPublic' | 'climbCount' | 'layoutId' | 'layoutName' | 'gradeSummary'
>;

/**
 * Share on a playlist's header (#8387). The message says what is in it
 * ("Tuesday power: 14 climbs, V4–V7, Kilter Original") ahead of the
 * `/playlists/<uuid>` link, whose page and card open for anyone.
 *
 * A public playlist shares at once, for anyone. The owner also gets it on a
 * private or followers-only playlist, where the link would not open for anyone
 * else: the tap asks "Make it public to share the link" first and opens the
 * sheet only once the playlist is public. Nobody else sees it there.
 */
export function PlaylistShareButton({
  playlist,
  isOwner,
  iconColor,
}: {
  playlist: PlaylistShareButtonPlaylist;
  isOwner: boolean;
  iconColor?: ColorValue;
}) {
  const { t } = useTranslation('playlists');
  const { t: tBoards } = useTranslation('boards');
  const { gradeFormat } = useGradeFormat();
  const sprayKindLabel = tBoards('mobile.boardDetail.spray.kind');
  const message = useMemo(
    () => playlistShareMessage(t, playlist, { gradeFormat, sprayKindLabel }),
    [t, playlist, gradeFormat, sprayKindLabel],
  );
  const makePublic = useMakePlaylistPublic(isOwner ? playlist : null);
  const needsPublishing = !playlist.isPublic;
  const prepare = useMemo(
    () => (needsPublishing ? () => makePublic('share') : undefined),
    [needsPublishing, makePublic],
  );
  const { uuid } = playlist;
  const trackShared = useCallback(() => {
    track(SHARED_EVENTS.PlaylistShared, { playlistUuid: uuid, method: 'share', madePublic: needsPublishing });
  }, [uuid, needsPublishing]);

  // Someone else's private playlist has no link that opens for anyone.
  if (needsPublishing && !isOwner) {
    return null;
  }
  return (
    <ShareIconButton
      highlight={{ kind: 'playlist', id: uuid }}
      url={`${WEB_BASE_URL}/playlists/${encodeURIComponent(uuid)}`}
      message={message}
      accessibilityLabel={t('detail.share')}
      copiedMessage={t('detail.shareSuccess')}
      errorMessage={t('detail.shareError')}
      onShare={trackShared}
      prepare={prepare}
      prewarmOgImageUrl={buildPlaylistOgImageUrl(uuid)}
      iconColor={iconColor}
    />
  );
}
