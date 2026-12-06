import { memo, useCallback } from 'react';
import type { ListRenderItemInfo } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import { router } from 'expo-router';
import { playlistBoardLabel } from '@boardsesh/board-config';
import type { DiscoverablePlaylist } from '@boardsesh/graphql/operations/playlists';
import { DiscoverPlaylistCard } from './DiscoverPlaylistCard';
import { PlaylistShelf } from './PlaylistShelf';

export type PublicPlaylistsShelfProps = {
  title: string;
  playlists: readonly DiscoverablePlaylist[];
  loading: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  onEndReached: () => void;
  /** "See all", shown only with a handler. */
  actionLabel?: string;
  onActionPress?: () => void;
};

const playlistKey = (playlist: DiscoverablePlaylist) => playlist.uuid;

function openPlaylist(uuid: string) {
  router.push({ pathname: '/(tabs)/discover/[playlist_uuid]', params: { playlist_uuid: uuid } });
}

/**
 * A climber's public playlists as a horizontal shelf: their profile's
 * Playlists and a playlist's "More by" (#8387). They come from every board, so
 * each card names its board in the byline ("Tension Mirror · 18 climbs").
 */
export const PublicPlaylistsShelf = memo(function PublicPlaylistsShelf({
  title,
  playlists,
  loading,
  isLoadingMore,
  hasMore,
  onEndReached,
  actionLabel,
  onActionPress,
}: PublicPlaylistsShelfProps) {
  const { t } = useTranslation('playlists');
  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<DiscoverablePlaylist>) => (
      <DiscoverPlaylistCard
        uuid={item.uuid}
        name={item.name}
        climbCount={item.climbCount}
        color={item.color}
        icon={item.icon}
        variant="scroll"
        index={index}
        metaLabel={t('save.cardMeta', {
          board: playlistBoardLabel(item),
          climbs: t('detail.climbCount', { count: item.climbCount }),
        })}
        onOpen={openPlaylist}
      />
    ),
    [t],
  );
  return (
    <PlaylistShelf
      title={title}
      items={playlists}
      renderItem={renderItem}
      keyExtractor={playlistKey}
      loading={loading}
      isLoadingMore={isLoadingMore}
      hasMore={hasMore}
      onEndReached={onEndReached}
      actionLabel={actionLabel}
      onActionPress={onActionPress}
    />
  );
});
