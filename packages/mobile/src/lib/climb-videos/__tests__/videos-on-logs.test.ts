import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  isOffline: false,
  asked: [] as unknown[],
  answer: async (): Promise<unknown> => ({ logExtras: [] }),
}));
vi.mock('../../connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ effectiveOffline: phone.isOffline }),
}));
vi.mock('../../graphql/client', () => ({
  getHttpClient: () => ({
    request: (_document: string, variables: unknown) => {
      phone.asked.push(variables);
      return phone.answer();
    },
  }),
}));

import { videosOnLogs } from '../videos-on-logs';

const one = (tickUuid: string, videoCount: number) => ({ tickUuid, videoCount });

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(phone, { isOffline: false, asked: [], answer: async () => ({ logExtras: [] }) });
});
afterEach(() => {
  vi.useRealTimers();
});

it('says how many are on each log, and nothing about one the server does not name', async () => {
  phone.answer = async () => ({ logExtras: [one('a', 2), one('b', 0)] });
  expect([...(await videosOnLogs(['a', 'b', 'c']))]).toEqual([
    ['a', 2],
    ['b', 0],
  ]);
  expect(phone.asked).toEqual([{ tickUuids: ['a', 'b', 'c'] }]);
});

it('knows nothing without a signal, and does not ask', async () => {
  phone.isOffline = true;
  expect([(await videosOnLogs(['a'])).size, phone.asked]).toEqual([0, []]);
});

it('knows nothing when the server is too old or too slow for it', async () => {
  phone.answer = () => Promise.reject(new Error('Cannot query field "logExtras"'));
  expect((await videosOnLogs(['a'])).size).toBe(0);
  phone.answer = () => new Promise(() => {});
  const waited = videosOnLogs(['a']);
  await vi.advanceTimersByTimeAsync(1_500);
  expect((await waited).size).toBe(0);
});

it('asks about no more than the server takes', async () => {
  await videosOnLogs(Array.from({ length: 130 }, (_, index) => `log-${index}`));
  expect((phone.asked[0] as { tickUuids: string[] }).tickUuids).toHaveLength(100);
});
