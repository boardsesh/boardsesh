import { memo } from 'react';
import { playlistCoverRenderProps, type PlaylistCoverRender } from '../../lib/playlists/playlist-cover-board';
import type { PlaylistCoverGradeProps } from '../../lib/playlists/playlist-cover-grade';
import { useCoverCandidate } from '../../lib/playlists/use-cover-candidate';
import { PlaylistCoverArt } from './PlaylistCoverArt';

export type PlaylistDetailCoverProps = PlaylistCoverGradeProps & {
  /** Keys the palette colour a grey or missing colour gets. */
  coverId: string;
  /** The saved colour, tamed by the cover. */
  color?: string | null;
  icon?: string | null;
  /** The climbs the cover may draw, best first (`usePlaylistDetailCover`). */
  candidates: readonly PlaylistCoverRender[];
  /** The first page is still loading: the cover's ground, not the colour cover. */
  pending: boolean;
};

/**
 * The playlist screen's 240pt cover: the list's grade range on its grade
 * colours, beside one of its climbs on a tilted plate. It draws the first
 * candidate whose board is on the phone and whose render has not failed
 * (`useCoverCandidate`), so a failed render moves on to the next climb. With no
 * grades, the colour cover. Nothing else on the screen says the grades, so the
 * screen reader hears them from the cover.
 */
export const PlaylistDetailCover = memo(function PlaylistDetailCover({
  coverId,
  color,
  icon,
  candidates,
  pending,
  ...grade
}: PlaylistDetailCoverProps) {
  const { render, onRenderError } = useCoverCandidate(candidates);
  return (
    <PlaylistCoverArt
      coverId={coverId}
      color={color}
      icon={icon}
      surface="detail"
      pending={pending}
      onRenderError={onRenderError}
      announceGrades
      {...grade}
      {...playlistCoverRenderProps(render)}
    />
  );
});
