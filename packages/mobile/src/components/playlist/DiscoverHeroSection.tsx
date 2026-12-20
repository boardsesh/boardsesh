import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { playlistMixKind } from '@boardsesh/playlist-covers';
import type { PlaylistGradeSummary } from '@boardsesh/graphql/operations/playlists';
import type { DiscoverMutedLine } from '../../lib/discover/discover-hub-model';
import { playlistCoverAngle, playlistCoverGradeProps } from '../../lib/playlists/playlist-cover-grade';
import type { PlaylistCoverRender } from '../../lib/playlists/playlist-cover-board';
import type { PlaylistStampProps } from '../../lib/playlists/playlist-stamp';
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
  /** Who made it: Boardsesh's lists print their angle on the cover. */
  creatorId?: string;
  /** The grade band the cover prints; null or absent draws the colour cover. */
  gradeSummary?: PlaylistGradeSummary | null;
};

export type DiscoverHeroSectionProps = PlaylistStampProps & {
  playlist: DiscoverHeroPlaylist;
  /** "Crowd Favorites": the list's kind, without the board its name repeats. */
  title: string;
  muted: DiscoverMutedLine;
  /** The list's first climbs on their boards, best first: the art draws the first that renders. */
  covers: readonly PlaylistCoverRender[];
  onOpen: (uuid: string) => void;
};

/** Discover's pick with its Play wired to the same activation the playlist screen uses. */
export const DiscoverHeroSection = memo(function DiscoverHeroSection({
  playlist,
  title,
  muted,
  covers,
  onOpen,
  ...stamp
}: DiscoverHeroSectionProps) {
  const { t } = useTranslation('playlists');
  const layoutId = playlist.primaryLayoutId ?? playlist.layoutId ?? null;
  const quickPlayTarget = useMemo(
    () => ({ uuid: playlist.uuid, name: playlist.name, boardType: playlist.boardType, layoutId }),
    [playlist.uuid, playlist.name, playlist.boardType, layoutId],
  );
  const quickPlay = usePlaylistQuickPlay(quickPlayTarget);
  const handleOpen = useCallback(() => onOpen(playlist.uuid), [onOpen, playlist.uuid]);
  // A Boardsesh list's name ends with the angle its climbs were picked at.
  const angle = playlistCoverAngle(playlist.name, playlist.creatorId);
  const grade = playlistCoverGradeProps(playlist.boardType, playlist.gradeSummary, angle);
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
      icon={playlist.icon}
      mixKind={mixKind}
      covers={covers}
      {...stamp}
      {...grade}
      onOpen={handleOpen}
      onPlay={quickPlay.canPlay ? quickPlay.play : undefined}
      playPending={quickPlay.pending}
    />
  );
});
