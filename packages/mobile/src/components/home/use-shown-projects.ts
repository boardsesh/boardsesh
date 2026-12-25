import { useMemo } from 'react';
import { deriveProjects, type ClimbProject } from '@boardsesh/profile-stats';
import type { ActivityTick } from '../../db/queries/get-activity-ticks-local';
import { useActivityTicks } from './use-activity-ticks';

/** Three rows, then See all: the shelf is a way back to the wall, not the whole list. */
const SHELF_ROWS = 3;

const NO_PROJECTS: readonly ClimbProject<ActivityTick>[] = [];
/** Two sections ask about the same logbook, so its projects are worked out once. */
const projectsByTicks = new WeakMap<readonly ActivityTick[], readonly ClimbProject<ActivityTick>[]>();

function shownProjectsOf(ticks: readonly ActivityTick[]): readonly ClimbProject<ActivityTick>[] {
  let projects = projectsByTicks.get(ticks);
  if (!projects) {
    projects = deriveProjects(ticks).slice(0, SHELF_ROWS);
    projectsByTicks.set(ticks, projects);
  }
  return projects;
}

/**
 * The projects Back to your projects shows. Climb later reads them too, to leave
 * those climbs out. Empty while the logbook loads, and when `enabled` is false.
 */
export function useShownProjects(enabled: boolean): readonly ClimbProject<ActivityTick>[] {
  const ticks = useActivityTicks(enabled);
  return useMemo(() => (enabled && ticks ? shownProjectsOf(ticks) : NO_PROJECTS), [enabled, ticks]);
}
