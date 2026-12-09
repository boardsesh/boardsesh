import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useUserPublicPlaylists } from '../../lib/playlists/use-user-public-playlists';
import { PublicPlaylistsShelf } from './PublicPlaylistsShelf';

type PlaylistMoreByShelfProps = {
  creatorId: string;
  creatorName: string;
  /** The playlist on screen, left out of the shelf. */
  playlistUuid: string;
};

/**
 * "More by Sam" at the foot of someone else's playlist (#8387): the creator's
 * other public playlists, from every board. Nothing at all while it loads or
 * when they have no other public playlist, so the foot of the list never jumps
 * or shows an empty heading.
 */
export const PlaylistMoreByShelf = memo(function PlaylistMoreByShelf({
  creatorId,
  creatorName,
  playlistUuid,
}: PlaylistMoreByShelfProps) {
  const { t } = useTranslation('playlists');
  const { query, playlists } = useUserPublicPlaylists(creatorId, { excludeUuid: playlistUuid });
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      void fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  if (playlists.length === 0) {
    return null;
  }
  return (
    <PublicPlaylistsShelf
      title={t('save.moreBy', { name: creatorName })}
      playlists={playlists}
      loading={false}
      isLoadingMore={isFetchingNextPage}
      hasMore={!!hasNextPage}
      onEndReached={loadMore}
    />
  );
});
