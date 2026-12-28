// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import type { PickedVideo } from '../../../lib/video-compare/new-comparison';

const { phone } = vi.hoisted(() => ({
  phone: {
    copied: (_video: { uri: string }) => {},
    saves: [] as string[][],
    save: async () => {},
    discarded: [] as string[],
    asked: 0,
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/auth-store', () => ({ isAuthCredentialGenerationCurrent: () => true }));
vi.mock('../../../lib/error-reporting', () => ({ reportError: () => {} }));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  discardVideo: (uri: string) => void phone.discarded.push(uri),
}));
vi.mock('../../../lib/video-compare/keep-pair', () => ({
  keepPair: async ({ picked }: { picked: PickedVideo[] }) => {
    phone.saves.push(picked.map(({ uri, attempt }) => attempt?.id ?? uri));
    await phone.save();
    return { comparison: { id: 'new', moves: [] }, restored: false };
  },
}));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm: () => async () => {
    phone.asked += 1;
    return false;
  },
}));
vi.mock('../use-pick-try', () => ({
  usePickTry: () => () =>
    new Promise((resolve) => {
      phone.copied = resolve;
    }),
}));

import { usePickTheirs } from '../use-pick-theirs';

const { videos } = comparison();
const PAIR = comparison({
  other: { kind: 'climber', name: null, reel: null },
  videos: { a: { ...videos.a, file: '', attempt: { id: 'mine', startMs: 0 } }, b: videos.b },
});
const onReady = vi.fn();
const show = (pair = PAIR) => renderHook(() => usePickTheirs(pair, 1, onReady));
const copies = (uri: string) => act(async () => phone.copied({ uri }));

beforeEach(() => {
  onReady.mockClear();
  Object.assign(phone, { saves: [], save: async () => {}, discarded: [], asked: 0 });
});
afterEach(cleanup);

it('opens their own video beside the one they picked', async () => {
  const { result } = show();
  act(() => void result.current.pick?.());
  expect(result.current.isPicking).toBe(true);
  await copies('file:///picked.mov');
  expect(phone.saves).toEqual([['mine', 'file:///picked.mov']]);
  expect(onReady).toHaveBeenCalledWith('new', true);
  expect([result.current.isPicking, phone.discarded]).toEqual([false, []]);
});

it('keeps nothing when they closed the page while it was still being copied', async () => {
  const { result, unmount } = show();
  act(() => void result.current.pick?.());
  unmount();
  await copies('file:///picked.mov');
  expect([phone.saves, phone.discarded]).toEqual([[], ['file:///picked.mov']]);
  expect(onReady).not.toHaveBeenCalled();
});

it('asks nobody to try again on another screen', async () => {
  const saving = Promise.withResolvers<void>();
  phone.save = () => saving.promise;
  const { result, unmount } = show();
  act(() => void result.current.pick?.());
  await copies('file:///picked.mov');
  unmount();
  await act(async () => saving.reject(new Error('disk full')));
  expect([phone.asked, phone.discarded]).toEqual([0, ['file:///picked.mov']]);
});

it('is only for a pair with a picked video in it', () => {
  expect(show(comparison()).result.current.pick).toBeNull();
  expect(show(comparison({ other: { kind: 'try' } })).result.current.pick).toBeNull();
});
