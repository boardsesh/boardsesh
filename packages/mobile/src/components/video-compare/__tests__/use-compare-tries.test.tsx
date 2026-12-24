// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Comparison } from '../../../lib/video-compare/comparison';

type Asset = { uri: string; width: number; height: number; duration: number | null };
const { phone } = vi.hoisted(() => ({
  phone: {
    /** What each visit to the picker comes back with. */
    picks: [] as (Asset[] | null | Error)[],
    limits: [] as number[],
    onward: true,
    account: 1,
    known: [] as Comparison[],
    saved: [] as Comparison[],
    discarded: [] as string[],
    tracked: [] as unknown[],
    toasts: [] as string[],
    cleanups: 0,
  },
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new' }));
vi.mock('expo-image-picker', () => ({
  UIImagePickerPreferredAssetRepresentationMode: { Current: 'current' },
  launchImageLibraryAsync: async ({ selectionLimit }: { selectionLimit: number }) => {
    phone.limits.push(selectionLimit);
    const assets = phone.picks.shift() ?? null;
    if (assets instanceof Error) {
      throw assets;
    }
    return { canceled: assets === null, assets };
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/analytics', () => ({
  track: (name: string, properties: unknown) => phone.tracked.push([name, properties]),
}));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.account,
  isAuthCredentialGenerationCurrent: (account: number) => account === phone.account,
}));
vi.mock('../../../lib/clock', () => ({ nowMs: () => 5000 }));
vi.mock('../../../lib/error-reporting', () => ({ reportError: () => {} }));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  discardVideo: (uri: string) => phone.discarded.push(uri),
  dropOldVideos: async () => {
    phone.cleanups += 1;
  },
  keepVideo: (uri: string) => `kept-${uri}`,
  listComparisons: async () => phone.known,
  saveComparison: async (comparison: Comparison) => void phone.saved.push(comparison),
}));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => async () => phone.onward }));
vi.mock('../../../providers/toast-provider', () => ({
  useToast: () => ({ showToast: (message: string) => phone.toasts.push(message) }),
}));

import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import { useCompareTries } from '../use-compare-tries';

const asset = (uri: string, duration: number | null = 12000): Asset => ({ uri, duration, width: 1080, height: 1920 });
const { climb } = comparison();

function start(owner: string | undefined = 'me') {
  const onReady = vi.fn<(id: string, lineUp: boolean) => void>();
  const hook = renderHook(() => useCompareTries({ climb, owner, surface: 'logbook', onReady }));
  return { ...hook, onReady, pick: () => act(() => hook.result.current.pick()) };
}

beforeEach(() => {
  Object.assign(phone, {
    picks: [],
    limits: [],
    onward: true,
    account: 1,
    known: [],
    saved: [],
    discarded: [],
    tracked: [],
    toasts: [],
    cleanups: 0,
  });
});
afterEach(cleanup);

describe('useCompareTries', () => {
  it('keeps two picked videos and opens them on lining up', async () => {
    phone.picks = [[asset('1.mov'), asset('2.mov', 15000)]];
    const { onReady, pick, result } = start();
    await pick();
    expect(phone.limits).toEqual([2]);
    const [saved] = phone.saved;
    expect(saved).toMatchObject({ id: 'new', owner: 'me', climb, savedAt: 5000 });
    expect([saved.videos.a.file, saved.videos.b.file]).toEqual(['kept-1.mov', 'kept-2.mov']);
    expect(onReady).toHaveBeenCalledWith('new', true);
    expect(phone.tracked).toEqual([['Compare Opened', { surface: 'logbook', source: 'new', mode: 'ghost', moves: 0 }]]);
    expect(phone.cleanups).toBe(1);
    // The kept files are the comparison's now.
    expect(phone.discarded).toEqual([]);
    expect(result.current.picking).toBe(false);
  });

  it('goes straight to the videos when their moves were lined up before', async () => {
    const { videos } = comparison();
    const known = comparison({
      videos: { a: { ...videos.a, seconds: 12, file: 'old' }, b: { ...videos.b, seconds: 15, file: 'old' } },
    });
    phone.known = [known];
    phone.picks = [[asset('2.mov', 15000), asset('1.mov')]];
    const { onReady, pick } = start();
    await pick();
    expect(onReady).toHaveBeenCalledWith('one', false);
    const [saved] = phone.saved;
    expect(saved.moves).toEqual(known.moves);
    expect([saved.videos.a.file, saved.videos.b.file]).toEqual(['kept-1.mov', 'kept-2.mov']);
    expect(phone.tracked).toEqual([
      ['Compare Opened', { surface: 'logbook', source: 'restored', mode: 'split', moves: 1 }],
    ]);
  });

  it('asks for a second video when only one was picked', async () => {
    phone.picks = [[asset('1.mov')], [asset('2.mov')]];
    const { onReady, pick } = start();
    await pick();
    expect(phone.limits).toEqual([2, 1]);
    expect(onReady).toHaveBeenCalledOnce();
  });

  it('leaves no file behind when the climber stops halfway', async () => {
    phone.onward = false;
    phone.picks = [[asset('1.mov')]];
    const { onReady, pick, result } = start();
    await pick();
    phone.picks = [null];
    await pick();
    expect(onReady).not.toHaveBeenCalled();
    expect(phone.discarded).toEqual(['1.mov']);
    expect([phone.saved, phone.toasts, phone.tracked]).toEqual([[], [], []]);
    expect(result.current.picking).toBe(false);
  });

  it('says so when a video can not be read, or the picker fails', async () => {
    phone.picks = [[asset('1.mov'), asset('2.mov', null)], new Error('no space')];
    const { onReady, pick } = start();
    await pick();
    expect(phone.toasts).toEqual(['offer.unreadable']);
    expect(phone.discarded).toEqual(['1.mov', '2.mov']);
    await pick();
    expect(phone.toasts).toEqual(['offer.unreadable', 'offer.failed']);
    expect(phone.tracked).toEqual([
      ['Compare Pick Failed', { reason: 'unreadable' }],
      ['Compare Pick Failed', { reason: 'error' }],
    ]);
    expect(onReady).not.toHaveBeenCalled();
  });

  it("saves nothing for the last climber once someone else's account is in use", async () => {
    phone.picks = [[asset('1.mov')], [asset('2.mov')]];
    const { pick, onReady } = start();
    const picked = pick();
    phone.account = 2;
    await picked;
    expect(phone.saved).toEqual([]);
    expect(phone.discarded).toEqual(['1.mov', '2.mov']);
    expect(onReady).not.toHaveBeenCalled();
  });

  it('keeps the pair but opens nothing once the climber has moved on to another climb', async () => {
    phone.picks = [[asset('1.mov'), asset('2.mov')]];
    const { result, unmount, onReady } = start();
    const picked = result.current.pick();
    unmount();
    await picked;
    expect(phone.saved).toHaveLength(1);
    expect(onReady).not.toHaveBeenCalled();
    expect(phone.tracked).toEqual([]);
  });

  it('opens one picker at a time, and none without an account', async () => {
    phone.picks = [[asset('1.mov'), asset('2.mov')]];
    const { result } = start();
    await act(async () => {
      await Promise.all([result.current.pick(), result.current.pick()]);
    });
    expect(phone.limits).toEqual([2]);
    const signedOut = renderHook(() =>
      useCompareTries({ climb, owner: undefined, surface: 'logbook', onReady: () => {} }),
    );
    await act(() => signedOut.result.current.pick());
    expect(phone.limits).toEqual([2]);
  });
});
