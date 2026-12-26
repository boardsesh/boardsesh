// @vitest-environment jsdom
// The first three toasts of the bookmark when a save is lost without a word, or
// refused long after it was queued, and a tap before the account is known. Everything else is tested through the bookmark and the
// menu, down to the store (`ClimbLaterBookmark.test.tsx`, `use-climb-later-action.test.tsx`).
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ClimbLaterFailure } from '../../lib/climb-later/climb-later-session';

const mocks = vi.hoisted(() => ({
  showToast: vi.fn(),
  tell: vi.fn(async () => {}),
  hasAccount: true,
  isHeld: true,
  refusals: [] as ((reason: ClimbLaterFailure) => void)[],
}));
vi.mock('expo-router', () => ({ useNavigationContainerRef: () => ({ isReady: () => false }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../lib/announce-queued', () => ({ announceQueued: vi.fn() }));
vi.mock('../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../providers/toast-provider', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
vi.mock('../use-go-to-climb-later-list', () => ({ useGoToClimbLaterList: () => vi.fn() }));
vi.mock('../use-tell', () => ({ useTell: () => mocks.tell }));
vi.mock('../../lib/climb-later/climb-later-session', () => ({
  // Queued on the phone, so the save holds until the server says otherwise.
  toggleClimbLater: (_target: unknown, _source: unknown, onFailure: (reason: ClimbLaterFailure) => void) => {
    if (!mocks.hasAccount) {
      return null;
    }
    mocks.refusals.push(onFailure);
    return { action: 'added', saved: Promise.resolve(mocks.isHeld) };
  },
}));

import { resetBookmarkToastsForTests } from '../../lib/climb-later/bookmark-toasts';
import { useClimbLaterTaps } from '../use-climb-later-taps';

beforeEach(() => {
  resetBookmarkToastsForTests(null);
  mocks.tell.mockClear();
  mocks.hasAccount = true;
  mocks.isHeld = true;
  mocks.refusals.length = 0;
});

/** Saves climbs one after another. Each call answers how many toasts it showed. */
function saver() {
  const { result } = renderHook(() => useClimbLaterTaps());
  return async (climbUuid: string) => {
    mocks.showToast.mockClear();
    await act(async () =>
      result.current.tapBookmark({ boardType: 'kilter', climbUuid, angle: 40, isMirror: false }, 'session'),
    );
    return mocks.showToast.mock.calls.length;
  };
}

it('gives a toast back when a save did not hold and nobody was told', async () => {
  const save = saver();
  mocks.isHeld = false;
  expect([await save('one'), await save('two'), await save('three')]).toEqual([1, 1, 1]);
  mocks.isHeld = true;
  expect(await save('four')).toBe(1);
});

it('gives a toast back when a full list refuses the save hours later', async () => {
  const save = saver();
  expect([await save('one'), await save('two'), await save('three'), await save('four')]).toEqual([1, 1, 1, 0]);
  act(() => mocks.refusals[0]?.('full'));
  expect([await save('five'), await save('six')]).toEqual([1, 0]);
});

it.each([false, true])('says that a tap before the account is known did not save (quiet: %s)', (quiet) => {
  mocks.hasAccount = false;
  mocks.showToast.mockClear();
  const { result } = renderHook(() => useClimbLaterTaps());
  const target = { boardType: 'kilter', climbUuid: 'one', angle: 40, isMirror: false };
  act(() => result.current.toggle(target, 'player', { quiet, climbName: 'Crimp Line' }));
  expect(mocks.tell).toHaveBeenCalledExactlyOnceWith('climbLater.errors.failed', 'Crimp Line');
  expect(mocks.showToast).not.toHaveBeenCalled();
});
