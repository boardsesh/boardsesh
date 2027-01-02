import { climbLaterStore } from '@boardsesh/climb-actions';
import { useMemo, useSyncExternalStore } from 'react';
import { deriveProjects, type ClimbProject } from '@boardsesh/profile-stats';
import type { ActivityTick } from '../../db/queries/get-activity-ticks-local';
import { useActivityTicksRead } from './use-activity-ticks';

/** Three rows, then See all: the shelf is a way back to the wall, not the whole list. */
const SHELF_ROWS = 3;

export const NO_PROJECTS: readonly ClimbProject<ActivityTick>[] = [];
/** Two sections ask about the same logbook, so its projects are worked out once. */
const projectsByTicks = new WeakMap<
  readonly ActivityTick[],
  {
    aliasRevision: number;
    projects: readonly ClimbProject<ActivityTick>[];
  }
>();

function projectsOf(ticks: readonly ActivityTick[], aliasRevision: number): readonly ClimbProject<ActivityTick>[] {
  const cached = projectsByTicks.get(ticks);
  if (cached?.aliasRevision === aliasRevision) {
    return cached.projects;
  }
  // syncTicks already resolves aliases. Older or pending ticks may still
  // name a duplicate that Climb later has since learned about.
  const projects = deriveProjects(ticks, (tick) => climbLaterStore.getCanonicalUuid(tick));
  projectsByTicks.set(ticks, { aliasRevision, projects });
  return projects;
}

/**
 * The projects Back to your projects shows. Climb later reads them too, to leave
 * those climbs out. Undefined while the logbook loads: a climb drawn meanwhile
 * could turn out to be a project. None when `enabled` is false, and when the
 * phone's logbook cannot answer.
 */
export function useShownProjects(enabled: boolean): readonly ClimbProject<ActivityTick>[] | undefined {
  return useLatestProjects(enabled, SHELF_ROWS);
}

/** The same, for a section that starts from more of them than Back to your projects shows. */
export function useLatestProjects(enabled: boolean, atMost: number): readonly ClimbProject<ActivityTick>[] | undefined {
  const { ticks, isLoading } = useActivityTicksRead(enabled);
  const aliasRevision = useSyncExternalStore(
    climbLaterStore.subscribe,
    climbLaterStore.getAliasRevision,
    climbLaterStore.getAliasRevision,
  );
  return useMemo(() => {
    if (!enabled) {
      return NO_PROJECTS;
    }
    if (ticks) {
      return projectsOf(ticks, aliasRevision).slice(0, atMost);
    }
    return isLoading ? undefined : NO_PROJECTS;
  }, [enabled, atMost, ticks, isLoading, aliasRevision]);
}
