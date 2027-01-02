// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage');
  },
}));

import {
  answerWifiRow,
  forgetAnsweredWifiRows,
  MAX_ANSWERED_ROWS,
  resetAnsweredWifiRowsForTests,
  useIsWifiRowAnswered,
} from '../answered-wifi-rows';

const CELLAR = { gymUuid: 'cellar', updatedAt: '2027-01-01T09:00:00.000Z' };
/** Staff saved it again. */
const CHANGED = { ...CELLAR, updatedAt: '2027-01-02T09:00:00.000Z' };

function fakeStorage(stored?: string) {
  const values = new Map<string, string>(stored === undefined ? [] : [['answered', stored]]);
  return {
    values,
    getString: (key: string) => values.get(key),
    set: (key: string, value: unknown) => void values.set(key, String(value)),
    remove: (key: string) => values.delete(key),
  };
}
let storage = fakeStorage();
const isAnswered = (userId: string | null, network: typeof CELLAR | null) =>
  renderHook(() => useIsWifiRowAnswered(userId, network)).result.current;

beforeEach(() => {
  storage = fakeStorage();
  resetAnsweredWifiRowsForTests(storage);
});
afterEach(cleanup);

it('holds over a restart, for this account and this network only', () => {
  const { result } = renderHook(() => useIsWifiRowAnswered('me', CELLAR));
  expect(result.current).toBe(false);
  act(() => answerWifiRow('me', CELLAR));
  expect(result.current).toBe(true);
  resetAnsweredWifiRowsForTests(storage);
  expect(isAnswered('me', CELLAR)).toBe(true);
  expect(isAnswered('me', CHANGED)).toBe(false);
  expect(isAnswered('me', { ...CELLAR, gymUuid: 'attic' })).toBe(false);
  expect(isAnswered('someone-else', CELLAR)).toBe(false);
  expect([isAnswered(null, CELLAR), isAnswered('me', null)]).toEqual([false, false]);
});

it('keeps which gym and when staff saved its Wi-Fi, never the name', () => {
  const network = { ...CELLAR, ssid: 'Cellar_Guest', passwordAccess: 'SHARED' };
  answerWifiRow('me', network);
  expect(storage.values.get('answered')).toBe(JSON.stringify({ userId: 'me', answered: [CELLAR] }));
  // One row for each gym.
  answerWifiRow('me', CHANGED);
  expect(storage.values.get('answered')).toBe(JSON.stringify({ userId: 'me', answered: [CHANGED] }));
});

it('lets the oldest go', () => {
  for (let gym = 0; gym <= MAX_ANSWERED_ROWS; gym += 1) {
    answerWifiRow('me', { ...CELLAR, gymUuid: `gym-${gym}` });
  }
  expect(isAnswered('me', { ...CELLAR, gymUuid: 'gym-0' })).toBe(false);
  expect(isAnswered('me', { ...CELLAR, gymUuid: 'gym-1' })).toBe(true);
});

it('is gone at sign-out', () => {
  answerWifiRow('me', CELLAR);
  const { result } = renderHook(() => useIsWifiRowAnswered('me', CELLAR));
  act(() => forgetAnsweredWifiRows());
  expect(result.current).toBe(false);
  expect(storage.values.size).toBe(0);
});

it.each(['not json', '[]', '{"userId":1,"answered":[]}', '{"userId":"me","answered":[1,{"gymUuid":"cellar"}]}'])(
  'reads %s as nothing',
  (stored) => {
    resetAnsweredWifiRowsForTests(fakeStorage(stored));
    expect(isAnswered('me', CELLAR)).toBe(false);
  },
);

it('holds for this run without storage', () => {
  resetAnsweredWifiRowsForTests();
  answerWifiRow('me', CELLAR);
  expect(isAnswered('me', CELLAR)).toBe(true);
});
