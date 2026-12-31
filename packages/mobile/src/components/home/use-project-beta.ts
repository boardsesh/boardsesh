import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useIsFocused } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useIsOffline } from '../../hooks/use-is-offline';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import {
  climbVideoCountsKey,
  refreshVideoCounts,
  VIDEO_LIST_STALE_MS,
  videoCountsOnScreen,
} from '../../lib/climb-videos/video-lists';
import { markProjectBetaSeen, useProjectBetaMarks } from '../../lib/project-beta-seen';
import { climbVideoCounts } from '../../lib/video-post/climb-video-requests';
import { onWatchesSent, videoWatches } from '../../lib/video-watches/video-watches';
import { useAuth } from '../../providers/auth-provider';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import { climbsToCount, isWatchKnown, projectsWithNewBeta, withoutTwins, type ProjectBeta } from './project-beta';
import { NO_PROJECTS, useLatestProjects } from './use-shown-projects';

/** Of the projects tried last. The server takes 20 climbs at a time. */
const PROJECTS_ASKED = 10;
const NOTHING: readonly ProjectBeta[] = [];
/** The player keeps the last look when it is gone, which is a moment after Home is back. */
const LOOK_KEPT_MS = 500;

/** Every project with new beta. One request, however many ask. */
function useFoundBeta(enabled: boolean): readonly ProjectBeta[] {
  const { canWatch } = useClimbVideoAccess();
  const isOffline = useIsOffline();
  // Watching public beta never grants access to the last account’s projects.
  const { isAuthenticated, isLoading } = useAuth();
  const asks = enabled && isAuthenticated && !isLoading && canWatch && !isOffline;
  const projects = useLatestProjects(asks, PROJECTS_ASKED) ?? NO_PROJECTS;
  const generation = useAuthGeneration();
  const { userId } = useStoredUserId(asks);
  const marks = useProjectBetaMarks(userId);
  const climbs = useMemo(() => climbsToCount(projects, marks), [projects, marks]);
  const gone = useGoneVideos();
  const { data: answers } = useQuery({
    queryKey: climbVideoCountsKey(generation, climbs),
    queryFn: () => climbVideoCounts(climbs),
    enabled: asks && climbs.length > 0,
    staleTime: VIDEO_LIST_STALE_MS,
    // A new try or mark is another question. What was there stays until its answer, for the same account.
    placeholderData: (before, query) => (query?.queryKey[1] === generation ? before : undefined),
  });
  return useMemo(
    () => (asks && answers ? projectsWithNewBeta(projects, answers, gone, marks) : NOTHING),
    [asks, answers, projects, gone, marks],
  );
}

/**
 * The climber's projects with videos by others that they have not watched, the newest video first. Asks nothing,
 * and is empty, while `enabled` is false, without a signal, and for whoever can't watch videos.
 */
export function useProjectBeta(enabled = true): readonly ProjectBeta[] {
  const found = useFoundBeta(enabled);
  return useMemo(() => withoutTwins(found), [found]);
}

/**
 * The new beta on one project, for the mark on its quick tile; null when there is none. Shares the request of the
 * section, and asks nothing without a project.
 */
export function useProjectNewBeta(project: ProjectBeta['project'] | null): ProjectBeta | null {
  const found = useFoundBeta(project !== null);
  if (!project) {
    return null;
  }
  const { boardType, climbUuid } = project.latest;
  return (
    found.find(({ project: { latest } }) => latest.boardType === boardType && latest.climbUuid === climbUuid) ?? null
  );
}

/**
 * Takes "new" off once they watched. The server says so after it has the looks, so those go out as soon as Home is
 * back. Returns what to call with the project whose videos they open: without a watch history that is the only way
 * to know, and it is kept on this phone.
 */
export function useBetaWatched(): (beta: ProjectBeta) => void {
  const client = useQueryClient();
  const isFocused = useIsFocused();
  const generation = useAuthGeneration();
  const { userId } = useStoredUserId(true);
  const opened = useRef<ProjectBeta | null>(null);

  const mark = useCallback(() => {
    if (userId && opened.current) {
      const { project, postedAt } = opened.current;
      markProjectBetaSeen(userId, project.latest.climbUuid, postedAt);
      opened.current = null;
    }
  }, [userId]);

  // What one account opened is never marked for the next.
  useEffect(
    () => () => {
      opened.current = null;
    },
    [generation],
  );
  useEffect(
    () =>
      onWatchesSent((videoIds) => {
        const beta = opened.current;
        const hasWatchedIt = beta?.videos.some(({ id }) => videoIds.includes(id)) === true;
        // Their history can be off without this phone knowing. The server took the look all the same, and goes on
        // saying that nothing was watched. The mark is only for that, so it waits for the answer.
        void refreshVideoCounts(client).then(() => {
          if (!beta || !hasWatchedIt || opened.current !== beta) {
            return;
          }
          if (isWatchKnown(beta.project, videoCountsOnScreen(client, generation))) {
            opened.current = null;
          } else {
            mark();
          }
        });
      }),
    [client, generation, mark],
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

  return useCallback((beta: ProjectBeta) => {
    opened.current = beta;
  }, []);
}
