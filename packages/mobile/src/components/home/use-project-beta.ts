import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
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
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import {
  climbsToCount,
  isWatchKnown,
  newBetaKeys,
  projectsWithNewBeta,
  withoutTwins,
  type ProjectBeta,
} from './project-beta';
import { projectKey } from './use-project-climbs';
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
  const asks = enabled && canWatch && !isOffline;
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

const NewBetaKeys = createContext<ReadonlySet<string>>(new Set());

/** Once around the rows or tiles that call `useProjectHasNewBeta`. Shares the request of the section. */
export function ProjectNewBetaProvider({ enabled = true, children }: { enabled?: boolean; children: ReactNode }) {
  const found = useFoundBeta(enabled);
  const keys = useMemo(() => newBetaKeys(found), [found]);
  return createElement(NewBetaKeys.Provider, { value: keys }, children);
}

/** Whether this project has videos that its climber didn't watch. False outside a `ProjectNewBetaProvider`. */
export const useProjectHasNewBeta = (boardName: string, climbUuid: string): boolean =>
  useContext(NewBetaKeys).has(projectKey(boardName, climbUuid));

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
