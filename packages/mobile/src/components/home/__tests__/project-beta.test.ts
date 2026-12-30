import { describe, expect, it, vi } from 'vitest';

vi.mock('../use-project-climbs', () => ({ projectKey: (board: string, climb: string) => `${board} ${climb}` }));

import { climbsToCount, newBetaKeys, projectsWithNewBeta, withoutTwins } from '../project-beta';
import { answer, project, video } from './project-beta-fixture';

const NOBODY: ReadonlySet<string> = new Set();
const EARLY = '2026-12-11T10:00:00.000Z';
const LATE = '2026-12-20T10:00:00.000Z';
const told = (beta: ReturnType<typeof projectsWithNewBeta>) =>
  beta.map((each) => [each.project.latest.climbUuid, each.newCount]);

describe('what the server is asked', () => {
  it('goes from the later of the last try and the mark on this phone', () => {
    const since = (mark: string) => climbsToCount([project('one')], { one: mark })[0].since;
    expect([since(LATE), since('2026-12-01T10:00:00.000Z')]).toEqual([LATE, '2026-12-10T18:00:00.000Z']);
  });

  it('has the last try with a time zone, and none for a try without a date', () => {
    expect(climbsToCount([project('one'), { ...project('two'), lastTriedMs: 0 }], {})).toEqual([
      { boardName: 'kilter', climbUuid: 'one', since: '2026-12-10T18:00:00.000Z' },
      { boardName: 'kilter', climbUuid: 'two' },
    ]);
  });
});

describe('the projects with new beta', () => {
  it('start with the newest video, whichever was tried last', () => {
    const answers = [answer('one', [video('a', EARLY)]), answer('two', [video('b', LATE)])];
    expect(told(projectsWithNewBeta([project('one'), project('two')], answers, NOBODY, {}))).toEqual([
      ['two', 1],
      ['one', 1],
    ]);
  });

  it('are none when everything was watched, also when it came after the last try', () => {
    const answers = [answer('one', [video('a', LATE)], { unwatchedCount: 0 }), answer('two', [])];
    expect(projectsWithNewBeta([project('one'), project('two')], answers, NOBODY, {})).toEqual([]);
  });

  it('leave out what is gone from this phone, and count it no more', () => {
    const answers = [answer('one', [video('a', LATE), video('b', EARLY)]), answer('two', [video('c', LATE)])];
    const gone = new Set(['a', 'climber-c']);
    const beta = projectsWithNewBeta([project('one'), project('two')], answers, gone, {});
    expect(told(beta)).toEqual([['one', 1]]);
    expect(beta[0].videos.map(({ id }) => id)).toEqual(['b']);
    expect(beta[0].postedAt).toBe(EARLY);
  });

  it('take off only what was not watched: a video they watched was never in the number', () => {
    const videos = [video('new', EARLY), video('seen', LATE), video('older', EARLY)];
    const answers = [answer('one', videos, { count: 5, unwatchedCount: 1 })];
    const count = (id: string) => told(projectsWithNewBeta([project('one')], answers, new Set([id]), {}));
    expect(count('seen')).toEqual([['one', 1]]);
    expect(count('new')).toEqual([]);
  });

  it('are one when two of them are the same climb by now, and both have the mark', () => {
    const merged = [video('a', LATE, { climbUuid: 'kept' })];
    const answers = [answer('old', merged), answer('kept', merged)];
    const beta = projectsWithNewBeta([project('old'), project('kept')], answers, NOBODY, {});
    expect(told(withoutTwins(beta))).toEqual([['old', 1]]);
    expect([...newBetaKeys(beta)]).toEqual(['kilter old', 'kilter kept']);
  });
});

describe('without a watch history', () => {
  const videos = [video('a', LATE), video('b', EARLY)];
  const count = (mark: string, changes = {}) =>
    told(projectsWithNewBeta([project('one')], [answer('one', videos, changes)], NOBODY, { one: mark }));

  it('the mark on this phone takes off what they opened, and a newer one comes back', () => {
    expect(count(LATE)).toEqual([]);
    expect(count(EARLY)).toEqual([['one', 1]]);
  });

  it('there can be more than three newer than the mark', () => {
    const changes = { count: 8, unwatchedCount: 8, newSinceCount: 5 };
    expect(count('2026-12-01T10:00:00.000Z', changes)).toEqual([['one', 5]]);
  });

  it('one that is gone and came after the mark is not in the number', () => {
    const shown = [video('a', LATE), video('b', LATE), video('c', LATE)];
    const answers = [answer('one', shown, { count: 8, unwatchedCount: 8, newSinceCount: 5 })];
    const beta = projectsWithNewBeta([project('one')], answers, new Set(['b']), { one: EARLY });
    expect(told(beta)).toEqual([['one', 4]]);
  });

  it('is the only time the mark counts: a server that knows what they watched is believed', () => {
    expect(count(LATE, { unwatchedCount: 1 })).toEqual([['one', 1]]);
  });
});
