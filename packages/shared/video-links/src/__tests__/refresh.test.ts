import { describe, expect, it } from 'vitest';
import { nextRefresh, refreshDelay } from '../refresh';

const MINUTE = 60_000;
const NOW = Date.parse('2026-12-27T18:00:00.000Z');

describe('refreshDelay', () => {
  it('asks a minute before the link ends', () => {
    expect(refreshDelay(new Date(NOW + 90 * MINUTE).toISOString(), NOW)).toBe(89 * MINUTE);
  });

  it.each([
    ['a link that has already ended', new Date(NOW - MINUTE).toISOString()],
    ['a link ending within the minute', new Date(NOW + 30_000).toISOString()],
    ['a date it cannot read', 'soon'],
  ])('waits five seconds at least for %s', (_label, expiresAt) => {
    expect(refreshDelay(expiresAt, NOW)).toBe(5_000);
  });

  it('never waits longer than a timer can', () => {
    expect(refreshDelay('9999-01-01T00:00:00.000Z', NOW)).toBe(2_147_483_647);
  });
});

describe('nextRefresh', () => {
  const ended = new Date(NOW - 2 * 60 * MINUTE).toISOString();

  it('doubles the wait for each link in a row that looks ended on arrival, up to five minutes', () => {
    let floorsInARow = 0;
    const waits: number[] = [];
    for (let link = 0; link < 9; link += 1) {
      const next = nextRefresh(ended, NOW, floorsInARow);
      waits.push(next.delay / 1000);
      floorsInARow = next.floorsInARow;
    }
    expect(waits).toEqual([5, 10, 20, 40, 80, 160, 300, 300, 300]);
  });

  it('starts over with the first link that has time left on it', () => {
    expect(nextRefresh(new Date(NOW + 90 * MINUTE).toISOString(), NOW, 6)).toEqual({
      delay: 89 * MINUTE,
      floorsInARow: 0,
    });
    expect(nextRefresh(ended, NOW, 0)).toEqual({ delay: 5_000, floorsInARow: 1 });
  });
});
