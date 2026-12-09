import { memo, useCallback, useState } from 'react';
import { useCoverBoardsReady } from '../../lib/playlists/cover-board-ready';
import { playlistCoverRenderProps, type PlaylistCoverRender } from '../../lib/playlists/playlist-cover-board';
import { PlaylistCoverArt } from './PlaylistCoverArt';

type Failures = { candidates: readonly PlaylistCoverRender[]; climbUuids: readonly string[] };
const NO_FAILURES: readonly string[] = [];

export type PlaylistDetailCoverProps = {
  /** Keys the palette colour a grey or missing colour gets. */
  coverId: string;
  /** The saved colour, tamed by the cover. */
  color?: string | null;
  icon?: string | null;
  /** The climbs the cover may draw, best first (`usePlaylistDetailCover`). */
  candidates: readonly PlaylistCoverRender[];
  /** The first page is still loading: the cover's frame, not the colour cover. */
  pending: boolean;
};

/**
 * The playlist screen's 240pt cover: the spine in the list's tamed colour
 * beside one of its climbs. It draws the first candidate whose board is on the
 * phone (a spray wall's photo already on disk) and whose render has not failed,
 * so a failed render moves on to the next climb rather than leaving the colour.
 * With none left, the colour cover.
 */
export const PlaylistDetailCover = memo(function PlaylistDetailCover({
  coverId,
  color,
  icon,
  candidates,
  pending,
}: PlaylistDetailCoverProps) {
  const ready = useCoverBoardsReady(candidates);
  // Failures count against these candidates only: new climbs (the editor, a
  // refetch that changed them) try again, so a passing renderer fault doesn't
  // leave the colour cover up for the rest of the visit.
  const [failures, setFailures] = useState<Failures | null>(null);
  const failedClimbUuids = failures?.candidates === candidates ? failures.climbUuids : NO_FAILURES;
  const handleRenderError = useCallback(
    (climbUuid: string) =>
      setFailures((current) => {
        const failed = current?.candidates === candidates ? current.climbUuids : NO_FAILURES;
        return failed.includes(climbUuid) ? current : { candidates, climbUuids: [...failed, climbUuid] };
      }),
    [candidates],
  );
  const render =
    candidates.find((candidate, index) => ready[index] === '1' && !failedClimbUuids.includes(candidate.climbUuid)) ??
    null;
  return (
    <PlaylistCoverArt
      coverId={coverId}
      color={color}
      icon={icon}
      surface="detail"
      pending={pending}
      onRenderError={handleRenderError}
      {...playlistCoverRenderProps(render)}
    />
  );
});
