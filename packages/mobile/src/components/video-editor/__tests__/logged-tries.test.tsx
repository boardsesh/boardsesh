// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { book } = vi.hoisted(() => ({ book: { logbook: [] as unknown[] } }));
vi.mock('@boardsesh/board-react', () => ({ useLogbook: () => book }));

import { useLoggedTries } from '../use-logged-tries';

const climb = { boardName: 'kilter', uuid: 'abc', name: 'Floats Your Boat', angle: 40, isMirror: false };
const send = (tries: number, climbed_at: string, changes = {}) => ({
  climb_uuid: 'abc',
  angle: 40,
  is_ascent: true,
  tries,
  climbed_at,
  ...changes,
});
const triesOf = (...logbook: unknown[]) => {
  book.logbook = logbook;
  const { result } = renderHook(() => useLoggedTries(climb));
  return result.current;
};
afterEach(cleanup);

describe('how many tries the logbook says it took', () => {
  it('is what the newest send says, whatever the order', () => {
    const old = send(9, '2026-11-01T10:00:00Z');
    const newest = send(3, '2026-12-01T10:00:00Z');
    expect([triesOf(old, newest), triesOf(newest, old)]).toEqual([3, 3]);
  });

  it('leaves out other angles, other climbs and attempts', () => {
    expect(
      triesOf(
        send(4, '2026-12-03T10:00:00Z', { angle: 45 }),
        send(5, '2026-12-03T10:00:00Z', { climb_uuid: 'other' }),
        send(6, '2026-12-03T10:00:00Z', { is_ascent: false }),
      ),
    ).toBeNull();
  });

  it('has nothing to say about a flash, or without a send', () => {
    expect([triesOf(send(1, '2026-12-01T10:00:00Z')), triesOf()]).toEqual([null, null]);
  });
});
