import type { ProjectUsage } from '../../../../lib/attempts/types';
import type { Archive } from '../../../../lib/attempts/use-archive';

export const stored = (changes: Partial<ProjectUsage> = {}): ProjectUsage => ({
  boardName: 'kilter',
  climbUuid: 'abc',
  climbName: 'Proud Mary',
  count: 2,
  localBytes: 80_000_000,
  cloudBytes: 0,
  sends: 1,
  reclaimable: 0,
  ...changes,
});

/** A private library with only what Settings › Videos asks it. Change `now` and the next read says so. */
export function fakeLibrary(projects: ProjectUsage[] = [stored()], toSort = { count: 0, bytes: 0 }, owner = 'me') {
  const now = { projects, toSort, isLocked: false, isCurrent: true, reads: 0 };
  const read = async <Answer>(answer: Answer) => {
    if (now.isLocked) {
      throw new Error('locked');
    }
    return answer;
  };
  const archive = {
    owner,
    sync: null as { status: string; enabled: boolean } | null,
    current: () => now.isCurrent,
    usage: () => {
      now.reads += 1;
      return read(now.projects);
    },
    reviewSummary: () => read(now.toSort),
    list: ({ climbUuid }: { climbUuid: string }) =>
      read(climbUuid === 'gone' ? [] : [{ id: 'clip', climbUuid, tickUuid: 'log', sessionId: 'session' }]),
  };
  return { now, archive, asArchive: archive as unknown as Archive };
}
