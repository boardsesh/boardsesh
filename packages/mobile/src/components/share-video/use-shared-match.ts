import { useMemo } from 'react';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import type { ReviewClip } from '../../lib/attempts/review';
import { useReviewMatches, type LoggedTick, type MatchLogin } from '../../lib/attempts/use-review-matches';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import type { LookedAt } from '../../lib/share-video/look-at-video';
import type { KnownClimbs } from '../which-climb/use-which-climb';

/**
 * What the climber's logbook and the wall say about a video from another app, by when it was filmed. The phone
 * works it out for itself, as it does for an import, and never sends the time. It needs no private archive,
 * because nothing is kept there.
 */
export function useSharedMatch(
  id: string,
  { video, filmedMs }: Pick<LookedAt, 'video' | 'filmedMs'>,
  bytes: number,
): KnownClimbs & { logs: ReadonlyMap<string, LoggedTick> } {
  const viewerId = useViewerUserId();
  const generation = useAuthGeneration();
  const login = useMemo((): MatchLogin => {
    const owner = viewerId ?? '';
    return { key: owner, owner, current: () => viewerId !== null && isAuthCredentialGenerationCurrent(generation) };
  }, [viewerId, generation]);
  const clips = useMemo((): ReviewClip[] => {
    const { width, height, seconds } = video;
    const durationMs = Math.max(1, Math.round(seconds * 1000));
    return [{ id, filmedMs, addedAt: filmedMs ?? 0, durationMs, width, height, bytes, outcome: null, project: null }];
  }, [id, filmedMs, video, bytes]);
  const { matches, recent, logs, loading } = useReviewMatches(login, clips);
  // Half a logbook can point at another climb than all of it, and the row under a finger would change.
  const match = loading ? undefined : matches.get(id);
  return { match, recent, logs, filmedMs, isMatching: loading };
}
