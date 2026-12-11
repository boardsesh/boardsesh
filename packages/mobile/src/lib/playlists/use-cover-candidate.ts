import { useCallback, useState } from 'react';
import { useCoverBoardsReady } from './cover-board-ready';
import type { PlaylistCoverRender } from './playlist-cover-board';

type Failures = { candidates: readonly PlaylistCoverRender[]; climbUuids: readonly string[] };
const NO_FAILURES: readonly string[] = [];

/**
 * The one climb a cover draws out of several, best first: the first whose board
 * is on the phone (a spray wall's photo already on disk) and whose render has
 * not failed. Hand `onRenderError` to the cover, so a failed render moves on to
 * the next climb rather than leaving the cover without one. Null when none is
 * left.
 *
 * Failures count against these candidates only: new climbs (the editor, a
 * refetch that changed them) try again, so a passing renderer fault doesn't
 * leave the cover without a climb for the rest of the visit.
 */
export function useCoverCandidate(candidates: readonly PlaylistCoverRender[]): {
  render: PlaylistCoverRender | null;
  onRenderError: (climbUuid: string) => void;
} {
  const ready = useCoverBoardsReady(candidates);
  const [failures, setFailures] = useState<Failures | null>(null);
  const failedClimbUuids = failures?.candidates === candidates ? failures.climbUuids : NO_FAILURES;
  const onRenderError = useCallback(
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
  return { render, onRenderError };
}
