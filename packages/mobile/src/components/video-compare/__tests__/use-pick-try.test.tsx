// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PickOptions } from '../pick-videos';

const { phone } = vi.hoisted(() => ({
  phone: {
    visits: 0,
    /** The line in front of Android's picker. */
    isFree: Promise.resolve(),
    picks: [] as object[],
    whileAsked: () => {},
  },
}));
vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('../../../lib/error-reporting', () => ({ reportError: () => {} }));
vi.mock('../../../lib/video-compare/comparison-store', () => ({ discardVideo: () => {} }));
vi.mock('../../../providers/dialog-provider', () => {
  const confirm = async () => {
    phone.whileAsked();
    return true;
  };
  return { useConfirm: () => confirm };
});
vi.mock('../pick-videos', () => ({
  pickVideos: async (_most: 1 | 2, { isWanted }: PickOptions) => {
    await phone.isFree;
    if (!isWanted?.()) {
      return [];
    }
    phone.visits += 1;
    return phone.picks.splice(0, 1);
  },
}));

import { usePickTry } from '../use-pick-try';

const asset = (uri: string, duration: number | null) => ({ uri, duration, width: 1080, height: 1920, fileSize: 1 });

beforeEach(() => Object.assign(phone, { visits: 0, isFree: Promise.resolve(), picks: [], whileAsked: () => {} }));
afterEach(cleanup);

it('opens the picker again for whoever wants another, also when the page is gone by now', async () => {
  phone.picks = [asset('broken.mov', null), asset('good.mov', 12_000)];
  const { result, unmount } = renderHook(usePickTry);
  phone.whileAsked = unmount;
  expect(await result.current()).toMatchObject({ uri: 'good.mov' });
  expect(phone.visits).toBe(2);
});

it('opens none for whoever left while it waited for its turn', async () => {
  const { promise, resolve: isFree } = Promise.withResolvers<void>();
  phone.isFree = promise;
  phone.picks = [asset('good.mov', 12_000)];
  const { result, unmount } = renderHook(usePickTry);
  const picked = result.current();
  unmount();
  isFree();
  expect([await picked, phone.visits]).toEqual([null, 0]);
});
