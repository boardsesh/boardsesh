import { memo, useCallback } from 'react';
import type { ListRenderItemInfo } from '@shopify/flash-list';
import { router } from 'expo-router';
import { playlistBoardLabel } from '@boardsesh/board-config';
import type { DiscoverablePlaylist } from '@boardsesh/graphql/operations/playlists';
import { playlistMixKind } from '@boardsesh/playlist-covers';
import { usePlaylistGradeBand } from '../../hooks/use-playlist-grade-band';
import { DiscoverPlaylistCard } from './DiscoverPlaylistCard';
import type { PlaylistCardTextSource } from './playlist-card-layout';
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
 * a card with no grade names its board instead; a graded 104pt card shows the
 * grade alone (#8406).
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
  const cardText = useCallback(
    (item: DiscoverablePlaylist): PlaylistCardTextSource => ({
      title: item.name,
      grade: formatPlaylistGradeBand(item.gradeSummary, item.boardType),
      detail: playlistBoardLabel(item),
    }),
    [formatPlaylistGradeBand],
  );
  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<DiscoverablePlaylist>) => {
      const text = cardText(item);
      return (
        <DiscoverPlaylistCard
          uuid={item.uuid}
          name={text.title}
          size="small"
          color={item.color}
          icon={item.icon}
          mixKind={playlistMixKind(item)}
          mutedGrade={text.grade}
          mutedDetail={text.detail}
          onOpen={openPlaylist}
        />
      );
    },
    [cardText],
  );
  return (
    <PlaylistShelf
      title={title}
      items={playlists}
      renderItem={renderItem}
      keyExtractor={playlistKey}
      cardText={cardText}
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
