import type { LogbookEntry } from '@boardsesh/board-react';
import { describe, expect, it, vi } from 'vitest';
import type { Attempt, AttemptProject } from '../../../lib/attempts/types';
import { attachableLogs, filterProject, selectionAfterMark, toggleSelection, withNewLinks } from '../attempt-view';

const routing = vi.hoisted(() => ({ generation: 1, push: vi.fn() }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'single-use' }));
vi.mock('expo-router', () => ({ router: { push: routing.push } }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => routing.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === routing.generation,
}));
import { forgetVisit, openAttempts, readVisit } from '../open-attempts';

const project: AttemptProject = {
  boardName: 'tension',
  layoutId: 10,
  climbName: 'Private project',
  climbUuid: 'project-1',
  angle: 40,
  isMirror: false,
  sessionId: 'session',
  tickUuid: 'log',
};

const clip = (index: number) => ({ ...project, id: 'video-' + index, tickUuid: null }) as Attempt;
const tick = (uuid: string, at: string, over: Partial<LogbookEntry> = {}) =>
  ({
    uuid,
    climbed_at: at,
    climb_uuid: project.climbUuid,
    angle: 40,
    is_mirror: false,
    ...over,
  }) as LogbookEntry;

describe('Private attempt visits', () => {
  it('puts only an opaque route key in the URL, unavailable after a switch or restart', () => {
    openAttempts(project, 'climber');
    expect(routing.push).toHaveBeenCalledWith({ pathname: '/my-attempts', params: { id: 'single-use' } });
    expect(readVisit('unknown')).toBeNull();
    expect(readVisit('single-use')).toMatchObject({ project, owner: 'climber' });
    routing.generation++;
    expect(readVisit('single-use')).toBeNull();
    openAttempts(project, 'next');
    forgetVisit('single-use');
    expect(readVisit('single-use')).toBeNull();
  });

  it('can return to an old log and keep its day, angle and send filters separate', () => {
    const day = new Date(2021, 9, 3, 14, 12, 0);
    expect(filterProject(project, { day, angle: 20, onlySends: true, thisLog: true })).toEqual({
      climbUuid: project.climbUuid,
      boardName: project.boardName,
      tickUuid: 'log',
      from: new Date(2021, 9, 3).getTime(),
      until: new Date(2021, 9, 4).getTime(),
      angle: 20,
      onlySends: true,
    });
    expect(filterProject(project, {}).tickUuid).toBeUndefined();
  });

  it('drops hidden tries and never restores a selection cleared during the write', () => {
    const send = { ...clip(1), outcome: 'send' as const };
    expect(selectionAfterMark([send], send.id, 'try', { onlySends: true })).toEqual([]);
    expect(selectionAfterMark([], send.id, 'try', {})).toEqual([]);
    expect(selectionAfterMark([send], send.id, 'try', {})).toEqual([{ ...send, outcome: 'try' }]);
  });

  it('follows a filmed video that became a link while it was ticked', () => {
    const ticked = [clip(1), clip(2)];
    const link = { ...clip(1), link: 'here' as const, bytes: 1 };
    expect(withNewLinks(ticked, [link, clip(2)])).toEqual([link, clip(2)]);
    // The same list while nothing changed, so the screen doesn't draw again.
    expect(withNewLinks(ticked, [clip(1), clip(2)])).toBe(ticked);
    expect(withNewLinks([link], [link])).toHaveLength(1);
    // A filter can leave it out of what is listed.
    expect(withNewLinks(ticked, [])).toBe(ticked);
  });

  it('accepts a real queued UUID for ten tries, removes duplicates and rejects other projects, angles and mirrors', () => {
    const day = '2023-04-03 10:01:00';
    const queued = tick('queued', day);
    const fresh = tick('queued', day, { tries: 10 });
    const synced = tick('older', '2022-01-01 11:00:00');
    const selected = Array.from({ length: 10 }, (_, index) => clip(index)).reduce<Attempt[]>(toggleSelection, []);
    expect(selected).toHaveLength(10);
    expect(
      attachableLogs(
        project,
        selected,
        [fresh, tick('temp-a', day)],
        [
          queued,
          synced,
          tick('wrong', day, { climb_uuid: 'other' }),
          tick('mirror', day, { is_mirror: true }),
          tick('steeper', day, { angle: 60 }),
        ],
      ),
    ).toEqual([fresh, synced]);
    const removed = toggleSelection(selected, clip(3));
    expect(removed).toHaveLength(9);
    expect(removed.map(({ id }) => id)).not.toContain('video-3');
  });
});
