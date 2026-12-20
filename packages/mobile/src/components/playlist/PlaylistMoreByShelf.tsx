import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { BOARDSESH_RECOMMENDATIONS_USER_ID } from '../../lib/playlists/playlist-cover-grade';
import { useUserPublicPlaylists } from '../../lib/playlists/use-user-public-playlists';
import { BoardseshMoreShelf } from './BoardseshMoreShelf';
import { PublicPlaylistsShelf } from './PublicPlaylistsShelf';

type PlaylistMoreByShelfProps = {
  creatorId: string;
  creatorName: string;
  /** The playlist on screen, left out of the shelf. */
  playlistUuid: string;
  /** Its name, board and layout: a Boardsesh list's shelf reads its kind and layout from them. */
  playlistName: string;
  boardType: string;
  layoutId?: number | null;
};

/**
 * "More by Sam" at the foot of someone else's playlist (#8387). A Boardsesh-made
 * list gets one list of each other kind for the climber's board instead of every
 * list Boardsesh owns, which read as one New benchmarks list per angle.
 */
export const PlaylistMoreByShelf = memo(function PlaylistMoreByShelf({
  creatorId,
  creatorName,
  playlistUuid,
  playlistName,
  boardType,
  layoutId,
}: PlaylistMoreByShelfProps) {
  const { t } = useTranslation('playlists');
  const title = t('save.moreBy', { name: creatorName });
  const onScreen = useMemo(
    () => ({ uuid: playlistUuid, name: playlistName, boardType, layoutId }),
    [playlistUuid, playlistName, boardType, layoutId],
  );
  if (creatorId === BOARDSESH_RECOMMENDATIONS_USER_ID) {
    return <BoardseshMoreShelf title={title} playlist={onScreen} />;
  }
  return <CreatorPlaylistsShelf creatorId={creatorId} title={title} playlistUuid={playlistUuid} />;
});

/**
 * The creator's other public playlists, from every board. Nothing at all while
 * it loads or when they have no other public playlist, so the foot of the list
 * never jumps or shows an empty heading.
 */
const CreatorPlaylistsShelf = memo(function CreatorPlaylistsShelf({
  creatorId,
  title,
  playlistUuid,
}: {
  creatorId: string;
  title: string;
  playlistUuid: string;
}) {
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
      title={title}
      playlists={playlists}
      loading={false}
      isLoadingMore={isFetchingNextPage}
      hasMore={!!hasNextPage}
      onEndReached={loadMore}
    />
  );
});
