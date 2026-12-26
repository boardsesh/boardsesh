import { parseTickTime } from '@boardsesh/profile-stats';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import { canWriteNote } from '../play-drawer/logbook/logbook-note';

export function attemptDate(timestamp: number, locale: string) {
  return getCachedDateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(timestamp);
}

export type AttemptFilters = { angle?: number; day?: Date; onlySends?: boolean; thisLog?: boolean };

export function filterProject(project: AttemptProject, { day, angle, onlySends, thisLog }: AttemptFilters) {
  // The next local midnight can be 23 or 25 hours away.
  const midnight = (days: number) => day && new Date(day.getFullYear(), day.getMonth(), day.getDate() + days).getTime();
  return {
    boardName: project.boardName,
    climbUuid: project.climbUuid,
    tickUuid: thisLog ? (project.tickUuid ?? undefined) : undefined,
    from: midnight(0),
    until: midnight(1),
    angle,
    onlySends,
  };
}

/** A queued offline log has its final UUID. A still-optimistic row does not. */
export function attachableLogs(
  project: AttemptProject,
  selected: readonly Attempt[],
  logbook: readonly LogbookEntry[],
  local: readonly LogbookEntry[],
) {
  const byId = new Map<string, LogbookEntry>();
  for (const entry of [...local, ...logbook]) {
    if (entry.climb_uuid !== project.climbUuid || !canWriteNote(entry)) {
      continue;
    }
    if (selected.every((clip) => clip.angle === entry.angle && clip.isMirror === entry.is_mirror)) {
      byId.set(entry.uuid, entry);
    }
  }
  return [...byId.values()].sort(
    (left, right) => parseTickTime(right.climbed_at).valueOf() - parseTickTime(left.climbed_at).valueOf(),
  );
}

export function toggleSelection(selected: Attempt[], attempt: Attempt) {
  return selected.some(({ id }) => id === attempt.id)
    ? selected.filter(({ id }) => id !== attempt.id)
    : [...selected, attempt];
}

export function selectionAfterMark(
  selected: Attempt[],
  id: string,
  outcome: Attempt['outcome'],
  filters: AttemptFilters,
) {
  if (filters.onlySends && outcome === 'try') {
    return selected.filter((clip) => clip.id !== id);
  }
  return selected.map((clip) => (clip.id === id ? { ...clip, outcome } : clip));
}

/** A video that was filmed here becomes a link while it is ticked, and its file is gone then. */
export function withNewLinks(ticked: Attempt[], listed: readonly Attempt[]) {
  const links = new Map(listed.flatMap((clip) => (clip.link ? [[clip.id, clip] as const] : [])));
  const isAnyNew = ticked.some((clip) => !clip.link && links.has(clip.id));
  return isAnyNew ? ticked.map((clip) => (clip.link ? clip : (links.get(clip.id) ?? clip))) : ticked;
}
