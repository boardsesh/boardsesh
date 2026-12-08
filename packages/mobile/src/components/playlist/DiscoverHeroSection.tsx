import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { playlistMixKind } from '@boardsesh/playlist-covers';
import type { BoardThumbnailBoard } from '../boards/BoardThumbnail';
import type { DiscoverMutedLine } from '../../lib/discover/discover-hub-model';
import { usePlaylistQuickPlay } from '../../lib/playlists/use-playlist-quick-play';
import { PlaylistHeroCard } from './PlaylistHeroCard';

export type DiscoverHeroPlaylist = {
  uuid: string;
  name: string;
  color?: string;
  /** With `isGeneratedRecommendation`, tells which Boardsesh mix it is, for its colour. */
  icon?: string | null;
  isGeneratedRecommendation?: boolean;
  boardType: string;
  layoutId?: number | null;
  primaryLayoutId?: number | null;
};

export type DiscoverHeroSectionProps = {
  playlist: DiscoverHeroPlaylist;
  /** "Crowd Favorites": the list's kind, without the board its name repeats. */
  title: string;
  muted: DiscoverMutedLine;
  /** The board drawn on the art. */
  board: BoardThumbnailBoard | null;
  onOpen: (uuid: string) => void;
};

/** Discover's pick with its Play wired to the same activation the playlist screen uses. */
export const DiscoverHeroSection = memo(function DiscoverHeroSection({
  playlist,
  title,
  muted,
  board,
  onOpen,
}: DiscoverHeroSectionProps) {
  const { t } = useTranslation('playlists');
  const layoutId = playlist.primaryLayoutId ?? playlist.layoutId ?? null;
  const quickPlayTarget = useMemo(
    () => ({ uuid: playlist.uuid, name: playlist.name, boardType: playlist.boardType, layoutId }),
    [playlist.uuid, playlist.name, playlist.boardType, layoutId],
  );
  const quickPlay = usePlaylistQuickPlay(quickPlayTarget);
  const handleOpen = useCallback(() => onOpen(playlist.uuid), [onOpen, playlist.uuid]);
  const mixKind = playlistMixKind({
    icon: playlist.icon,
    isGeneratedRecommendation: playlist.isGeneratedRecommendation,
  });
  return (
    <PlaylistHeroCard
      title={title}
      eyebrow={t('library.sections.madeByBoardsesh')}
      muted={muted}
      coverId={playlist.uuid}
      color={playlist.color}
      mixKind={mixKind}
      boardType={playlist.boardType}
      layoutId={layoutId}
      board={board}
      onOpen={handleOpen}
      onPlay={quickPlay.canPlay ? quickPlay.play : undefined}
      playPending={quickPlay.pending}
    />
  );
});
