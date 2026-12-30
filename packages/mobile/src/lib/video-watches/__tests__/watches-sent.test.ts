import { expect, it, vi } from 'vitest';
import type { WatchQueueIO } from '../watch-queue';

const phone = vi.hoisted(() => ({ io: null as unknown, sendLooks: vi.fn(async () => {}) }));
vi.mock('react-native-mmkv', () => ({ createMMKV: () => ({}) }));
vi.mock('../../auth-store', () => ({ captureAuthCredentialGeneration: () => 1 }));
vi.mock('../../clock', () => ({ nowMs: () => 0 }));
vi.mock('../../consent-state', () => ({ subscribeConsent: () => () => {} }));
vi.mock('../../is-signed-in-as', () => ({ isSignedInAs: async () => true }));
vi.mock('../watch-detail', () => ({
  detailAllow: vi.fn(),
  hearWatchHistory: vi.fn(),
  isDetailUnasked: vi.fn(),
  mayTellHow: vi.fn(),
}));
vi.mock('../watch-look', () => ({ WatchLook: class {} }));
vi.mock('../watch-requests', () => ({ sendLooks: phone.sendLooks }));
vi.mock('../watch-queue', () => ({
  WatchQueue: class {
    constructor(io: unknown) {
      phone.io = io;
    }
  },
}));

import { onWatchesSent } from '../video-watches';

const send = (...ids: string[]) =>
  (phone.io as WatchQueueIO).send(
    ids.map((id) => ({ id, watchedAt: '2026-12-20T10:00:00.000Z' })),
    '2026-12-20T10:01:00.000Z',
    new AbortController().signal,
  );

it('tells which videos the server took looks at, and nothing about ones that it did not take', async () => {
  const heard = vi.fn();
  const stop = onWatchesSent(heard);
  await send('one', 'two');
  phone.sendLooks.mockRejectedValueOnce(new Error('no signal'));
  await expect(send('three')).rejects.toThrow('no signal');
  stop();
  await send('four');
  expect(heard.mock.calls).toEqual([[['one', 'two']]]);
});
