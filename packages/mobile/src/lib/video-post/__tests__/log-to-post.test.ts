import { describe, expect, it } from 'vitest';
import { logToPost, newestLogsFirst, type ClimbLog, type LogQuestion } from '../log-to-post';

const NOW = Date.UTC(2026, 11, 24, 20, 0);
const HOUR = 60 * 60_000;
/** The server's own way to write a time: without a time zone. */
const at = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const log = (uuid: string, hoursAgo: number, changes: Partial<ClimbLog> = {}): ClimbLog => ({
  uuid,
  angle: 40,
  is_mirror: false,
  is_ascent: true,
  climbed_at: at(NOW - hoursAgo * HOUR),
  ...changes,
});
const TRY = { is_ascent: false };
const answer = (changes: Partial<LogQuestion<ClimbLog>> = {}) => {
  const found = logToPost({
    logs: [],
    cameFrom: [],
    filmedMs: null,
    nowMs: NOW,
    angle: 40,
    isMirror: false,
    ...changes,
  });
  return found.kind === 'log' ? found.uuid : found.kind;
};
const filmed = (hoursAgo: number) => ({ filmedMs: NOW - hoursAgo * HOUR });

describe('the log they came from', () => {
  const logs = [log('today', 1), log('old', 500, { angle: 25, is_mirror: true })];

  it('is the one, however old it is and whenever the video was filmed', () => {
    expect(answer({ logs, cameFrom: ['old'], ...filmed(1) })).toBe('old');
  });

  it('is the one before the logbook on this phone has it', () => {
    expect(logToPost({ logs, cameFrom: ['on its way'], ...filmed(1), nowMs: NOW, angle: 40, isMirror: false })).toEqual(
      {
        kind: 'log',
        uuid: 'on its way',
        log: null,
      },
    );
  });

  it('is never the name of a log that is still being saved: that name is gone a moment later', () => {
    expect(answer({ logs, cameFrom: ['temp-1'], ...filmed(1) })).toBe('today');
    expect(answer({ cameFrom: ['temp-1'], ...filmed(1) })).toBe('new');
  });

  it('is one of the row’s own for a row that stands for several, and never a new one', () => {
    const row = [log('first', 400, TRY), log('sent', 399), log('after', 398, TRY)];
    const cameFrom = row.map(({ uuid }) => uuid);
    expect(answer({ logs: [...row, ...logs], cameFrom })).toBe('sent');
    // Filmed today, and still about that row.
    expect(answer({ logs: [...row, ...logs], cameFrom, ...filmed(1) })).toBe('sent');
    expect(answer({ logs: row.slice(0, 1), cameFrom, ...filmed(400) })).toBe('first');
  });
});

describe('the time it was filmed', () => {
  it('finds the closest within a day, before or after', () => {
    const logs = [log('before', 60), log('close', 47), log('far', 30)];
    expect(answer({ logs, ...filmed(48) })).toBe('close');
  });

  it('puts a send before a try of that day, also when the try is closer', () => {
    const logs = [log('try', 48, TRY), log('send', 40)];
    expect(answer({ logs, ...filmed(48) })).toBe('send');
  });

  it('goes by the moment, not by the angle or the way round', () => {
    const logs = [log('steep', 48, { angle: 55, is_mirror: true }), log('here', 200)];
    expect(answer({ logs, ...filmed(48) })).toBe('steep');
  });

  it('counts a whole day as close, for a log that came in with another time zone', () => {
    expect(answer({ logs: [log('abroad', 72), log('newest', 1)], ...filmed(48) })).toBe('abroad');
    expect(answer({ logs: [log('abroad', 73), log('newest', 1)], ...filmed(48) })).toBe('newest');
  });

  it('reads a time without a zone as UTC, wherever the phone is', () => {
    const logs = [log('iso', 72, { climbed_at: new Date(NOW - 72 * HOUR).toISOString() }), log('newest', 1)];
    expect(answer({ logs, ...filmed(48) })).toBe('iso');
  });

  it('asks for a new log for a video of the last day that no log is close to', () => {
    expect(answer({ logs: [log('old', 300)], ...filmed(2) })).toBe('new');
    expect(answer({ logs: [log('old', 300)], ...filmed(23.9) })).toBe('new');
    expect(answer({ logs: [log('old', 300)], ...filmed(24) })).toBe('old');
  });
});

describe('without a time that helps', () => {
  it('takes the newest send at this angle and this way round', () => {
    const logs = [
      log('try', 1, TRY),
      log('steeper', 2, { angle: 45 }),
      log('mirrored', 3, { is_mirror: true }),
      log('here', 50),
      log('here before', 90),
    ];
    expect(answer({ logs })).toBe('here');
    expect(answer({ logs, angle: 45 })).toBe('steeper');
    expect(answer({ logs, isMirror: true })).toBe('mirrored');
  });

  it('takes a try here before a send at another angle, and then the newest send of any', () => {
    expect(answer({ logs: [log('steeper', 1, { angle: 45 }), log('try', 90, TRY)] })).toBe('try');
    expect(answer({ logs: [log('try', 1, { ...TRY, angle: 45 }), log('steep', 9, { angle: 50 })] })).toBe('steep');
  });

  it('is a new one without any log', () => {
    expect([answer(), answer(filmed(1)), answer(filmed(900))]).toEqual(['new', 'new', 'new']);
  });
});

describe('a saved video that nobody knows the time of', () => {
  const isUndated = true;

  it('has no log picked for it, whichever is the newest and however few there are', () => {
    expect(answer({ logs: [log('today', 1)], isUndated })).toBe('ask');
    expect(answer({ logs: [log('today', 1), log('old', 500)], isUndated })).toBe('ask');
  });

  it('stays on the log that it is on, and gets a new one where there is none', () => {
    const logs = [log('today', 1), log('old', 500)];
    expect(answer({ logs, cameFrom: ['old'], isUndated })).toBe('old');
    expect(answer({ isUndated })).toBe('new');
  });
});

it('has the newest first and every log once, in an order that never changes', () => {
  const twin = log('twin', 5);
  const logs = [log('b', 9), twin, log('a', 9), log('try', 9, TRY), { ...twin }, log('now', 0)];
  const order = ['now', 'twin', 'a', 'b', 'try'];
  expect(newestLogsFirst(logs).map(({ uuid }) => uuid)).toEqual(order);
  expect(newestLogsFirst([...logs].reverse()).map(({ uuid }) => uuid)).toEqual(order);
});

it('still answers for a log whose time nobody can read', () => {
  expect(answer({ logs: [log('odd', 0, { climbed_at: 'yesterday' })], ...filmed(48) })).toBe('odd');
});
