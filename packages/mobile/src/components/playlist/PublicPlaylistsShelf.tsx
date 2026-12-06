import { memo, useCallback } from 'react';
import type { ListRenderItemInfo } from '@shopify/flash-list';
import { router } from 'expo-router';
import { playlistBoardLabel } from '@boardsesh/board-config';
import type { DiscoverablePlaylist } from '@boardsesh/graphql/operations/playlists';
import { usePlaylistGradeBand } from '../../hooks/use-playlist-grade-band';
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
 * each card's muted line names its board after the grade ("V4–V6 · Tension Mirror").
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
  const formatPlaylistGradeBand = usePlaylistGradeBand();
  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<DiscoverablePlaylist>) => (
      <DiscoverPlaylistCard
        uuid={item.uuid}
        name={item.name}
        size="small"
        color={item.color}
        icon={item.icon}
        boardType={item.boardType}
        layoutId={item.primaryLayoutId ?? item.layoutId}
        index={index}
        mutedGrade={formatPlaylistGradeBand(item.gradeSummary, item.boardType)}
        mutedDetail={playlistBoardLabel(item)}
        onOpen={openPlaylist}
      />
    ),
    [formatPlaylistGradeBand],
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
      cardSize="small"
      actionLabel={actionLabel}
      onActionPress={onActionPress}
    />
  );
});
