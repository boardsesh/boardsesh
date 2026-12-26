// @vitest-environment jsdom
// Lost taps that are told in a dialog. Toast or dialog, and the words, are tested
// where the taps are made (`player-climb-later.test.tsx`, `use-climb-later-action.test.tsx`).
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ tell: vi.fn(), close: () => {} }));
vi.mock('expo-router', () => ({ useNavigationContainerRef: () => ({ isReady: () => false }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../use-tell', () => ({ useTell: () => mocks.tell }));

import { useClimbLaterLoss } from '../use-climb-later-loss';

const FAILED = 'climbLater.errors.failed';
const NOT_REMOVED = 'climbLater.errors.notRemoved';

beforeEach(() => {
  const closers: (() => void)[] = [];
  mocks.tell.mockReset().mockImplementation(() => new Promise<void>((resolve) => closers.push(resolve)));
  mocks.close = () => closers.splice(0).forEach((resolve) => resolve());
  return () => act(async () => mocks.close());
});

it('tells a few fast taps on one climb once, from the player and the bar alike, and again after OK', async () => {
  const player = renderHook(() => useClimbLaterLoss()).result.current;
  const bar = renderHook(() => useClimbLaterLoss()).result.current;
  player('save', 'Crimp Line')('failed');
  player('save', 'Crimp Line')('failed');
  bar('save', 'Crimp Line')('failed');
  expect(mocks.tell.mock.calls).toEqual([[FAILED, 'Crimp Line']]);

  await act(async () => mocks.close());
  player('save', 'Crimp Line')('failed');
  expect(mocks.tell).toHaveBeenCalledTimes(2);
});

it('still tells of another climb, and of another loss of the same one', () => {
  const sayLoss = renderHook(() => useClimbLaterLoss()).result.current;
  sayLoss('save', 'Crimp Line')('failed');
  sayLoss('save', 'Sloper Line')('failed');
  sayLoss('removal', 'Crimp Line')('failed');
  expect(mocks.tell.mock.calls).toEqual([
    [FAILED, 'Crimp Line'],
    [FAILED, 'Sloper Line'],
    [NOT_REMOVED, 'Crimp Line'],
  ]);
});
