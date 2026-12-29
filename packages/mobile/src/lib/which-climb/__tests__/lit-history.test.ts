import { describe, expect, it } from 'vitest';
import type { VideoTick } from '../../../db/queries/video-ticks-local';
import { createReviewMatcher, type WallDisplay } from '../../attempts/match-clips';
import { litHistory, loggedBoardId, loggedLayout } from '../lit-history';

const target = {
  key: 'home',
  name: 'Home',
  config: { boardName: 'kilter', layoutId: 8, sizeId: 25, setIds: '1', angle: 35 },
} as const;
const filmedMs = new Date(2026, 3, 1, 12).getTime();
const clip = { id: 'clip', durationMs: 20_000, filmedMs };

function tick(climbUuid: string, at: number, layoutId = 8): VideoTick {
  return {
    climbUuid,
    climbName: climbUuid,
    climbedAt: new Date(at).toISOString(),
    layoutId,
    uuid: 'log-' + climbUuid,
    angle: 35,
    boardType: 'kilter',
    isMirror: false,
    status: 'send',
  };
}
const wall: WallDisplay = {
  wallUuid: 'gym',
  wallAt: filmedMs - 30_000,
  angleKnown: true,
  mirrorKnown: true,
  project: {
    boardName: 'kilter',
    layoutId: 8,
    climbUuid: 'lit',
    climbName: 'On the wall',
    angle: 35,
    isMirror: false,
    tickUuid: null,
    sessionId: null,
  },
};

describe('recording-specific evidence for matching lights', () => {
  it('uses the local filming day, excludes adjacent days and keeps the layout scoped', () => {
    const logs = [
      tick('yesterday', new Date(2026, 2, 31, 23, 59).getTime()),
      tick('first', new Date(2026, 3, 1).getTime()),
      tick('last', new Date(2026, 3, 1, 23, 59).getTime()),
      tick('tomorrow', new Date(2026, 3, 2).getTime()),
      tick('original', new Date(2026, 3, 1, 15).getTime(), 1),
    ];
    const { matches } = createReviewMatcher(
      logs,
      [],
    )([clip, { ...clip, id: 'copy' }, { ...clip, id: 'undated', filmedMs: null }]);
    const match = matches.get('clip');
    expect(match?.dayLogs).toHaveLength(3);
    expect(matches.get('copy')?.dayLogs).toBe(match?.dayLogs);
    expect(loggedLayout(match)).toBeUndefined();
    expect([...litHistory(match, target).keys()]).toEqual(['first', 'last']);
    expect(litHistory(matches.get('undated'), target).size).toBe(0);
    expect(match?.suggested).toBeNull();
  });

  it('prefers one logged board close to filming over conflicting IDs that day', () => {
    const morning = { ...tick('a', filmedMs - 4 * 3600_000), boardId: 1 };
    const evening = { ...tick('b', filmedMs + 4 * 3600_000), boardId: 2 };
    const nearby = { ...tick('c', filmedMs), boardId: 2 };
    const review = (...logs: VideoTick[]) => createReviewMatcher(logs, [])([clip]).matches.get(clip.id);
    expect(loggedBoardId(review(morning))).toBe(1);
    expect(loggedBoardId(review(morning, evening))).toBeUndefined();
    expect(loggedBoardId(review(morning, evening, nearby))).toBe(2);
    expect(loggedBoardId(review(morning, { ...nearby, boardId: -2 }))).toBe(1);
    expect(loggedBoardId(review(nearby, { ...morning, climbedAt: nearby.climbedAt }))).toBeUndefined();
    expect([...litHistory(review(morning, evening, nearby), target, undefined, new Set([2])).keys()]).toEqual(['a']);
  });

  it('counts an unnamed tick on another board before choosing a session kit', () => {
    const logs = [
      { ...tick('a', filmedMs - 20 * 60_000), sessionId: 'same', boardId: 10 },
      { ...tick('b', filmedMs + 20 * 60_000), sessionId: 'same', boardId: 11, climbName: null },
    ];
    const match = createReviewMatcher(logs, [])([clip]).matches.get(clip.id);
    expect(match?.session).toHaveLength(1);
    expect(loggedBoardId(match)).toBeUndefined();
  });

  it('checks board conflicts beyond the six visible suggestions', () => {
    const attempts = Array.from({ length: 7 }, (_, index) => ({
      ...tick('climb-' + index, filmedMs + index * 1000),
      boardId: index < 6 ? 10 : 11,
    }));
    const match = createReviewMatcher(attempts, [])([clip]).matches.get(clip.id);
    expect(match?.candidates).toHaveLength(6);
    expect(match?.candidates.every(({ boardId }) => boardId === 10)).toBe(true);
    expect(loggedBoardId(match)).toBeUndefined();
  });

  it('counts repeated attempts once and gives closer logs stronger weight', () => {
    const logs = [
      tick('other', filmedMs - 5 * 3600_000),
      tick('warmup', filmedMs - 30 * 60_000),
      tick('project', filmedMs),
      { ...tick('project', filmedMs + 60_000), uuid: 'another' },
    ];
    const match = createReviewMatcher(logs, [wall])([clip]).matches.get(clip.id);
    const hints = litHistory(match, target, 'gym');
    expect(match?.wallUuid).toBe('gym');
    expect(loggedLayout(match)?.layoutId).toBe(8);
    expect(hints.size).toBe(4);
    expect(hints.get('project')).toEqual({ source: 'log', bonus: 10 });
    expect(hints.get('warmup')).toEqual({ source: 'log', bonus: 6 });
    expect(hints.get('other')).toEqual({ source: 'log', bonus: 3 });
    expect(hints.get('lit')).toEqual({ source: 'display', bonus: 7 });
  });

  it('ends the local day at the next midnight even when the first hour is skipped', () => {
    const recording = { ...clip, filmedMs: new Date(2025, 8, 7, 12).getTime() };
    const logs = [
      tick('today', new Date(2025, 8, 7, 23).getTime()),
      tick('tomorrow', new Date(2025, 8, 8, 0, 25).getTime()),
    ];
    const match = createReviewMatcher(logs, [])([recording]).matches.get(clip.id);
    expect(match?.dayLogs?.map(({ project }) => project.climbUuid)).toEqual(['today']);
  });

  it('keeps owner logs but excludes a different kit and redacted displays', () => {
    const hidden = {
      ...wall,
      wallAt: filmedMs + 1000,
      project: { ...wall.project, climbUuid: 'private', climbName: '' },
    };
    const match = createReviewMatcher([tick('mine', filmedMs)], [wall, hidden])([clip]).matches.get(clip.id);
    expect([...litHistory(match, target, 'gym').keys()]).toEqual(['mine', 'lit']);
    expect([...litHistory(match, target, 'another').keys()]).toEqual(['mine']);
    expect([...litHistory(match, target).keys()]).toEqual(['mine']);
    const privateOnly = createReviewMatcher([], [hidden])([clip]).matches.get(clip.id);
    expect(privateOnly?.wallUuid).toBeUndefined();
    expect(litHistory(privateOnly, target, 'gym').size).toBe(0);
  });

  it('keeps independent display evidence when a matching log belongs to another kit', () => {
    const log = { ...tick('lit', filmedMs), boardId: 42 };
    const shown = createReviewMatcher([log], [wall])([clip]).matches.get(clip.id);
    expect(litHistory(shown, target, 'gym', new Set([42])).get('lit')).toEqual({ source: 'display', bonus: 7 });
    const hidden = { ...wall, project: { ...wall.project, climbName: '' } };
    const redacted = createReviewMatcher([log], [hidden])([clip]).matches.get(clip.id);
    expect(litHistory(redacted, target, 'gym', new Set([42])).size).toBe(0);
  });

  it('keeps the logbook label when a display adds support to a day log', () => {
    const match = createReviewMatcher([tick('lit', filmedMs - 5 * 3600_000)], [wall])([clip]).matches.get(clip.id);
    expect(litHistory(match, target, 'gym').get('lit')).toEqual({ source: 'log', bonus: 7 });
  });

  it('does not use an expired display or competing physical boards', () => {
    for (const walls of [[{ ...wall, wallAt: filmedMs - 301_000 }], [wall, { ...wall, wallUuid: 'elsewhere' }]]) {
      const match = createReviewMatcher([], walls)([clip]).matches.get(clip.id);
      expect(match?.wallUuid).toBeUndefined();
      expect(litHistory(match, target, 'gym').size).toBe(0);
    }
  });
});
