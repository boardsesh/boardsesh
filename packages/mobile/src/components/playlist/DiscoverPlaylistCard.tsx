import { memo, useCallback, useMemo } from 'react';
import type { SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';
import { smartPlaylistCoverId } from '../../lib/smart-playlists';
import { PlaylistCard, type PlaylistCardProps } from './PlaylistCard';
import { PlaylistQuickTile, type PlaylistQuickTileProps } from './DiscoverQuickGrid';

type CardDisplayProps = Omit<PlaylistCardProps, 'onPress' | 'muted' | 'coverId'> & {
  /** The muted line's grade ("V4–V6"), as a scalar so a refreshed page keeps the card memoized. */
  mutedGrade?: string | null;
  /** What follows the grade: the creator, or the board on a widened scope. */
  mutedDetail?: string | null;
};

function useMuted(grade: string | null | undefined, detail: string | null | undefined) {
  return useMemo(() => ({ grade: grade ?? null, detail: detail ?? null }), [grade, detail]);
}

export type DiscoverPlaylistCardProps = CardDisplayProps & {
  uuid: string;
  onOpen: (uuid: string) => void;
};

/** Scalars keep refreshed objects and parent renders out of memoized cards. */
export const DiscoverPlaylistCard = memo(function DiscoverPlaylistCard({
  uuid,
  onOpen,
  mutedGrade,
  mutedDetail,
  ...display
}: DiscoverPlaylistCardProps) {
  const muted = useMuted(mutedGrade, mutedDetail);
  const handleOpen = useCallback(() => onOpen(uuid), [onOpen, uuid]);
  return <PlaylistCard {...display} coverId={uuid} muted={muted} onPress={handleOpen} />;
});

export type DiscoverSmartPlaylistCardProps = CardDisplayProps & {
  smartType: SmartPlaylistType;
  onOpen: (smartType: SmartPlaylistType) => void;
};

export const DiscoverSmartPlaylistCard = memo(function DiscoverSmartPlaylistCard({
  smartType,
  onOpen,
  mutedGrade,
  mutedDetail,
  ...display
}: DiscoverSmartPlaylistCardProps) {
  const muted = useMuted(mutedGrade, mutedDetail);
  const handleOpen = useCallback(() => onOpen(smartType), [onOpen, smartType]);
  return <PlaylistCard {...display} coverId={smartPlaylistCoverId(smartType)} muted={muted} onPress={handleOpen} />;
});

type QuickTileDisplayProps = Omit<PlaylistQuickTileProps, 'onPress' | 'coverId'>;

/** A quick tile for a playlist, opened by uuid. */
export const DiscoverPlaylistQuickTile = memo(function DiscoverPlaylistQuickTile({
  uuid,
  onOpen,
  ...display
}: QuickTileDisplayProps & { uuid: string; onOpen: (uuid: string) => void }) {
  const handleOpen = useCallback(() => onOpen(uuid), [onOpen, uuid]);
  return <PlaylistQuickTile {...display} coverId={uuid} onPress={handleOpen} />;
});

/** A quick tile for one of the climber's smart lists. */
export const DiscoverSmartQuickTile = memo(function DiscoverSmartQuickTile({
  smartType,
  onOpen,
  ...display
}: QuickTileDisplayProps & { smartType: SmartPlaylistType; onOpen: (smartType: SmartPlaylistType) => void }) {
  const handleOpen = useCallback(() => onOpen(smartType), [onOpen, smartType]);
  return <PlaylistQuickTile {...display} coverId={smartPlaylistCoverId(smartType)} onPress={handleOpen} />;
});
