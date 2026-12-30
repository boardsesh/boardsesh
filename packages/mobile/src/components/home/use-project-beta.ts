import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useIsFocused } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useIsOffline } from '../../hooks/use-is-offline';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import { climbVideoCountsKey, refreshVideoCounts, VIDEO_LIST_STALE_MS } from '../../lib/climb-videos/video-lists';
import { markProjectBetaSeen, useProjectBetaMarks } from '../../lib/project-beta-seen';
import { climbVideoCounts } from '../../lib/video-post/climb-video-requests';
import { onWatchesSent, videoWatches } from '../../lib/video-watches/video-watches';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import { climbsToCount, projectsWithNewBeta, type ProjectBeta } from './project-beta';
import { NO_PROJECTS, useLatestProjects } from './use-shown-projects';

/** Of the projects tried last. The server takes 20 climbs at a time. */
const PROJECTS_ASKED = 10;
const NOTHING: readonly ProjectBeta[] = [];
/** The player keeps the last look when it is gone, which is a moment after Home is back. */
const LOOK_KEPT_MS = 500;

/**
 * The climber's projects with videos by others that they have not watched, the newest video first. One request
 * for all of them. Asks nothing, and is empty, while `enabled` is false, without a signal, and for whoever can't
 * watch videos.
 */
export function useProjectBeta(enabled = true): readonly ProjectBeta[] {
  const { canWatch } = useClimbVideoAccess();
  const isOffline = useIsOffline();
  const asks = enabled && canWatch && !isOffline;
  const projects = useLatestProjects(asks, PROJECTS_ASKED) ?? NO_PROJECTS;
  const climbs = useMemo(() => climbsToCount(projects), [projects]);
  const generation = useAuthGeneration();
  const { userId } = useStoredUserId(asks);
  const marks = useProjectBetaMarks(userId);
  const gone = useGoneVideos();
  const { data: answers } = useQuery({
    queryKey: climbVideoCountsKey(generation, climbs),
    queryFn: () => climbVideoCounts(climbs),
    enabled: asks && climbs.length > 0,
    staleTime: VIDEO_LIST_STALE_MS,
    // A new try is another question. What was there stays until its answer, for the same account.
    placeholderData: (before, query) => (query?.queryKey[1] === generation ? before : undefined),
  });
  return useMemo(
    () => (asks && answers ? projectsWithNewBeta(projects, answers, gone, marks) : NOTHING),
    [asks, answers, projects, gone, marks],
  );
}

/** Whether this project of theirs has videos that they have not watched. Shares the request of the section. */
export function useProjectHasNewBeta(climbUuid: string): boolean {
  const beta = useProjectBeta();
  return beta.some(({ project }) => project.latest.climbUuid === climbUuid);
}

/**
 * Takes "new" off once they watched. The server says so after it has the looks, so those go out as soon as Home is
 * back. Returns what to call with the project whose videos they open: without a watch history that is the only way
 * to know, and it is kept on this phone.
 */
export function useBetaWatched(): (beta: ProjectBeta) => void {
  const client = useQueryClient();
  const isFocused = useIsFocused();
  const { userId } = useStoredUserId(true);
  const watched = useRef<{ climbUuid: string; postedAt: string } | null>(null);

  const mark = useCallback(() => {
    if (userId && watched.current) {
      markProjectBetaSeen(userId, watched.current.climbUuid, watched.current.postedAt);
      watched.current = null;
    }
  }, [userId]);

  useEffect(
    () =>
      onWatchesSent(() => {
        // Only after the answer: their history can be off without this phone knowing, and that looks like
        // nothing watched. With a history the mark changes nothing.
        void refreshVideoCounts(client).then(mark);
      }),
    [client, mark],
  );
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    if (videoWatches.thinksItIsOff) {
      mark();
      return;
    }
    const timer = setTimeout(() => videoWatches.flush(), LOOK_KEPT_MS);
    return () => clearTimeout(timer);
  }, [isFocused, mark]);

  return useCallback(({ project, postedAt }: ProjectBeta) => {
    watched.current = { climbUuid: project.latest.climbUuid, postedAt };
  }, []);
}
