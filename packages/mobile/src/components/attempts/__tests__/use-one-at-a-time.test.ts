// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
const phone = vi.hoisted(() => ({ os: 'ios', announce: vi.fn() }));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
}));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: phone.announce }));
import { useOneAtATime } from '../use-one-at-a-time';

const archive = { current: () => true } as unknown as Archive;

it('does one thing at a time, and says what went wrong with it', async () => {
  const { result } = renderHook(() => useOneAtATime(archive));
  const first = Promise.withResolvers<void>();
  const other = vi.fn();
  let running: Promise<void>;
  act(() => {
    running = result.current.run(
      () => first.promise,
      (failure) => (failure instanceof Error ? failure.message : ''),
    );
  });
  expect(result.current.busy).toBe(true);
  await act(async () => result.current.run(other, 'other'));
  expect(other).not.toHaveBeenCalled();
  await act(async () => {
    first.reject(new Error('its own reason'));
    await running;
  });
  expect(result.current).toMatchObject({ busy: false, problem: 'its own reason' });
});

it('stops work that takes long once the screen is gone', () => {
  const { result, unmount } = renderHook(() => useOneAtATime(archive));
  const { signal } = result.current.begin();
  expect(signal.aborted).toBe(false);
  unmount();
  expect(signal.aborted).toBe(true);
});

it.each([
  ['ios', 1],
  ['android', 0],
])('says a notice out loud where nothing else does: %s', (os, times) => {
  phone.os = os;
  phone.announce.mockClear();
  const { result } = renderHook(() => useOneAtATime(archive));
  act(() => result.current.setNotice('1 video stays'));
  expect(phone.announce).toHaveBeenCalledTimes(times);
});
