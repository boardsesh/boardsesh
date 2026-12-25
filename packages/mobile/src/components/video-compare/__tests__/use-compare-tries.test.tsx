// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Comparison } from '../../../lib/video-compare/comparison';
import type { ConfirmOptions } from '../../../providers/dialog-provider';

type Asset = { uri: string; width: number; height: number; duration: number | null; fileSize: number };
const { phone } = vi.hoisted(() => ({
  phone: {
    /** What each visit to the picker comes back with. */
    picks: [] as (Asset[] | null | Error)[],
    limits: [] as number[],
    /** What the climber answers to each dialog. Nothing left means yes. */
    answers: [] as boolean[],
    /** Somebody else signs in while a dialog is up. */
    signsOver: false,
    asked: [] as ConfirmOptions[],
    account: 1,
    known: [] as Comparison[],
    /** Somebody else signs in while the saved comparisons are being read. */
    signsOverReading: false,
    saved: [] as [comparison: Comparison, uris: { a: string; b: string }][],
    full: false,
    discarded: [] as string[],
    tracked: [] as unknown[],
    opened: [] as unknown[],
    cleanups: 0,
  },
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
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
vi.mock('react-i18next', () => {
  const t = (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${Object.values(values).join(' ')}` : key;
  return { useTranslation: () => ({ t }) };
});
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
  addComparison: async (comparison: Comparison, uris: { a: string; b: string }, stillWanted: () => boolean) => {
    if (phone.full) {
      throw new Error('no space');
    }
    if (stillWanted()) {
      phone.saved.push([comparison, uris]);
    }
    return stillWanted();
  },
  discardVideo: (uri: string) => phone.discarded.push(uri),
  dropOldVideos: async () => {
    phone.cleanups += 1;
  },
  listComparisons: async () => {
    phone.account += phone.signsOverReading ? 1 : 0;
    return phone.known;
  },
}));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm: () => async (options: ConfirmOptions) => {
    phone.asked.push(options);
    phone.account += phone.signsOver ? 1 : 0;
    return phone.answers.shift() ?? true;
  },
}));
vi.mock('../open-compare', () => ({ openCompare: (...to: unknown[]) => phone.opened.push(to) }));

import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import { useCompareTries } from '../use-compare-tries';

const asset = (uri: string, duration: number | null = 12000): Asset => ({
  uri,
  duration,
  width: 1080,
  height: 1920,
  fileSize: 40_000_000,
});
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
    answers: [],
    signsOver: false,
    asked: [],
    account: 1,
    known: [],
    signsOverReading: false,
    saved: [],
    full: false,
    discarded: [],
    tracked: [],
    opened: [],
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
    const [[saved, uris]] = phone.saved;
    expect(saved).toMatchObject({ id: 'new', owner: 'me', climb, savedAt: 5000 });
    expect(uris).toEqual({ a: '1.mov', b: '2.mov' });
    expect(onReady).toHaveBeenCalledWith('new', true);
    expect(phone.tracked).toEqual([
      ['Compare Opened', { surface: 'logbook', source: 'new', against: 'try', mode: 'ghost', moves: 0 }],
    ]);
    expect(phone.cleanups).toBe(1);
    // The kept files are the comparison's now.
    expect(phone.discarded).toEqual([]);
    expect(result.current.picking).toBe(false);
  });

  it('goes straight to the videos when their moves were lined up before', async () => {
    const { videos } = comparison();
    const known = comparison({
      other: { kind: 'try' },
      videos: { a: { ...videos.a, seconds: 12, file: 'old' }, b: { ...videos.b, seconds: 15, file: 'old' } },
    });
    phone.known = [known];
    phone.picks = [[asset('2.mov', 15000), asset('1.mov')]];
    const { onReady, pick } = start();
    await pick();
    expect(onReady).toHaveBeenCalledWith('one', false);
    const [[saved, uris]] = phone.saved;
    expect(saved.moves).toEqual(known.moves);
    expect(uris).toEqual({ a: '1.mov', b: '2.mov' });
    expect(phone.tracked).toEqual([
      ['Compare Opened', { surface: 'logbook', source: 'restored', against: 'try', mode: 'split', moves: 1 }],
    ]);
  });

  it('asks for a second video when only one was picked', async () => {
    phone.picks = [[asset('1.mov')], [asset('2.mov')]];
    const { onReady, pick } = start();
    await pick();
    expect(phone.limits).toEqual([2, 1]);
    // By name: the crew may have put up another climb by now.
    expect(phone.asked).toMatchObject([{ message: `offer.oneMoreBody ${climb.name}` }]);
    expect(onReady).toHaveBeenCalledOnce();
  });

  it('leaves no file behind when the climber stops halfway', async () => {
    phone.answers = [false];
    phone.picks = [[asset('1.mov')]];
    const { onReady, pick, result } = start();
    await pick();
    phone.picks = [null];
    await pick();
    expect(onReady).not.toHaveBeenCalled();
    expect(phone.discarded).toEqual(['1.mov']);
    expect(phone.asked).toHaveLength(1);
    expect([phone.saved, phone.tracked]).toEqual([[], []]);
    expect(result.current.picking).toBe(false);
  });

  it('asks for other videos when one can not be read, and to try again when the picker fails', async () => {
    phone.picks = [[asset('1.mov'), asset('2.mov', null)], new Error('no signal'), [asset('3.mov'), asset('4.mov')]];
    const { onReady, pick, result } = start();
    await pick();
    expect(phone.asked).toMatchObject([
      { title: 'offer.unreadable', confirmLabel: 'compare.pickOthers' },
      { title: 'offer.failed', message: 'offer.failedBody', confirmLabel: 'actions.retry' },
    ]);
    expect(phone.discarded).toEqual(['1.mov', '2.mov']);
    expect(phone.tracked).toMatchObject([
      ['Compare Pick Failed', { reason: 'unreadable' }],
      ['Compare Pick Failed', { reason: 'error' }],
      ['Compare Opened', {}],
    ]);
    expect(onReady).toHaveBeenCalledOnce();
    expect(result.current.picking).toBe(false);
  });

  it('stops asking once the climber has had enough, and can start over later', async () => {
    phone.picks = [new Error('no signal')];
    phone.answers = [false];
    const { onReady, pick, result } = start();
    await pick();
    expect(phone.limits).toEqual([2]);
    expect(result.current.picking).toBe(false);
    phone.picks = [[asset('1.mov'), asset('2.mov')]];
    await pick();
    expect(onReady).toHaveBeenCalledOnce();
  });

  it('gives up the first video when the visit for the second one fails', async () => {
    phone.picks = [[asset('1.mov')], new Error('no signal')];
    phone.answers = [true, false];
    await start().pick();
    expect(phone.discarded).toEqual(['1.mov']);
  });

  it('gives up both when there is no room to keep them', async () => {
    phone.full = true;
    phone.picks = [[asset('1.mov'), asset('2.mov')]];
    phone.answers = [false];
    await start().pick();
    expect(phone.discarded).toEqual(['1.mov', '2.mov']);
    expect(phone.asked).toMatchObject([{ title: 'offer.failed' }]);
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

  it('saves nothing for a climber who signs out while the saved comparisons are read', async () => {
    phone.picks = [[asset('1.mov'), asset('2.mov')]];
    phone.signsOverReading = true;
    const { pick, onReady, result } = start();
    await pick();
    expect(phone.saved).toEqual([]);
    expect(phone.discarded).toEqual(['1.mov', '2.mov']);
    expect(onReady).not.toHaveBeenCalled();
    // Nothing went wrong, so nothing is said or counted.
    expect([phone.asked, phone.tracked, phone.cleanups]).toEqual([[], [], 0]);
    expect(result.current.picking).toBe(false);
  });

  it('does not try again for a climber who has signed out by then', async () => {
    phone.picks = [new Error('no signal'), [asset('1.mov'), asset('2.mov')]];
    phone.signsOver = true;
    const { pick, onReady } = start();
    await pick();
    expect(phone.limits).toEqual([2]);
    expect(phone.saved).toEqual([]);
    expect(onReady).not.toHaveBeenCalled();
  });

  it('does not open a pair for whoever signed in while it was offered', async () => {
    phone.picks = [[asset('1.mov'), asset('2.mov')]];
    phone.signsOver = true;
    const { result, unmount } = start();
    const picked = result.current.pick();
    unmount();
    await picked;
    expect(phone.opened).toEqual([]);
  });

  it.each([
    ['opens it when the climber still wants to', true],
    ['leaves it for later when they do not', false],
  ])('keeps the pair when another climb is up by now, and %s', async (_what, wanted) => {
    phone.picks = [[asset('1.mov'), asset('2.mov')]];
    phone.answers = [wanted];
    const { result, unmount, onReady } = start();
    const picked = result.current.pick();
    unmount();
    await picked;
    expect(phone.saved).toHaveLength(1);
    expect(phone.asked).toMatchObject([{ title: `offer.readyTitle ${climb.name}` }]);
    // The row is gone, so nobody is listening to it.
    expect(onReady).not.toHaveBeenCalled();
    expect(phone.opened).toEqual(wanted ? [['new', true]] : []);
    expect(phone.tracked).toHaveLength(wanted ? 1 : 0);
  });

  it('still opens the picker for whoever wants one more when another climb is up by now', async () => {
    phone.picks = [[asset('1.mov')], [asset('2.mov')]];
    const { result, unmount } = start();
    const picked = result.current.pick();
    unmount();
    await picked;
    expect([phone.limits, phone.discarded]).toEqual([[2, 1], []]);
    expect(phone.saved).toHaveLength(1);
  });

  it.each([
    ['others', [asset('1.mov'), asset('2.mov', null)]],
    ['to try again', new Error('no signal')],
  ])('still opens the picker for whoever wants %s when another climb is up by now', async (_what, failed) => {
    phone.picks = [failed, [asset('3.mov'), asset('4.mov')]];
    const { result, unmount } = start();
    const picked = result.current.pick();
    unmount();
    await picked;
    expect(phone.limits).toEqual([2, 2]);
    expect(phone.saved).toHaveLength(1);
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
