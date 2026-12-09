import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { PublicPlaylistsShelf } from '../playlist/PublicPlaylistsShelf';
import { useUserPublicPlaylists } from '../../lib/playlists/use-user-public-playlists';
import { scopedRouter as router } from '../../lib/routing/scoped-navigation';

/**
 * "Playlists" on a climber's profile, theirs or your own (#8387): the public
 * playlists they made, from every board, each card naming its board, with See
 * all. Like the beta shelf it renders nothing for a climber with none, and
 * nothing while the first page loads, so the profile never shows an empty
 * heading.
 */
export const ProfilePlaylistsShelf = memo(function ProfilePlaylistsShelf({ userId }: { userId: string }) {
  const { t } = useTranslation('playlists');
  const { query, playlists } = useUserPublicPlaylists(userId);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      void fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const seeAll = useCallback(() => {
    router.push({ pathname: '/users/[userId]/playlists', params: { userId } });
  }, [userId]);
  if (playlists.length === 0) {
    return null;
  }
  return (
    <PublicPlaylistsShelf
      title={t('save.profile.title')}
      playlists={playlists}
      loading={false}
      isLoadingMore={isFetchingNextPage}
      hasMore={!!hasNextPage}
      onEndReached={loadMore}
      actionLabel={t('save.profile.seeAll')}
      onActionPress={seeAll}
    />
  );
});
