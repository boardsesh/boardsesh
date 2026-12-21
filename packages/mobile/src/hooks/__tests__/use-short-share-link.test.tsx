// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { Climb } from '@boardsesh/shared-schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useShareClimb } from '../use-share-climb';
import { useShareLinkAction } from '../use-share-link-action';
import { useSheetShareUrl } from '../use-short-share-link';

const ctrl = vi.hoisted(() => ({
  flag: undefined as string | boolean | undefined,
  offline: false,
  publicWall: true,
  platform: { OS: 'ios' },
  issue: vi.fn<typeof fetch>(),
  warm: vi.fn(),
  share: vi.fn(async () => 'shared'),
}));

vi.mock('react-native', () => ({ Platform: ctrl.platform }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../providers/feature-flag-context', () => ({
  useFeatureFlag: (key: string) => (key === 'short-share-links' ? ctrl.flag : undefined),
}));
vi.mock('../../lib/connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ effectiveOffline: ctrl.offline }),
}));
vi.mock('../../lib/env', () => ({
  CLIMB_SHARE_BASE_URL: 'https://www.boardsesh.com',
  BACKEND_URL: 'https://ws.boardsesh.com',
}));
vi.mock('../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../lib/share-prewarm', () => ({ prewarmShareCaches: ctrl.warm, buildOgImageUrl: () => null }));
vi.mock('../../lib/share-link', () => ({ shareLink: ctrl.share }));
vi.mock('../../lib/spray/spray-wall-registry', () => ({
  getSprayWall: () => ({
    wallUuid: '11111111-2222-3333-4444-555555555555',
    angle: 35,
    share: { slug: 'east-wall', isPublic: ctrl.publicWall, isUnlisted: !ctrl.publicWall },
  }),
}));

const site = 'https://www.boardsesh.com';
const url = `${site}/playlists/one`;
const button = { url, message: 'Open this', errorMessage: 'Oops', copiedMessage: 'Copied' };
const climb = {
  uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
  name: 'Blue Traverse',
} as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 7, setIds: '1,20', angle: 40 };

beforeEach(() => {
  vi.clearAllMocks();
  ctrl.flag = true;
  ctrl.offline = false;
  ctrl.publicWall = true;
  ctrl.platform.OS = 'ios';
  ctrl.issue.mockImplementation(async () => Response.json({ url: 'https://bse.sh/p/7Kp3mQ2x' }));
  vi.stubGlobal('fetch', ctrl.issue);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('choosing a link for a share', () => {
  it.each([false, undefined, 'true'])('keeps the full URL with flag %s', (flag) => {
    ctrl.flag = flag;
    const { result } = renderHook(() => useShareLinkAction(button));
    result.current();
    expect(ctrl.share).toHaveBeenCalledWith({ url, message: button.message });
    expect(ctrl.issue).not.toHaveBeenCalled();
  });

  it('does not fetch when offline, including in a sheet', () => {
    ctrl.offline = true;
    const { result } = renderHook(() => useShareLinkAction(button));
    result.current();
    expect(renderHook(() => useSheetShareUrl(url)).result.current).toBe(url);
    expect(ctrl.share).toHaveBeenCalledWith({ url, message: button.message });
    expect(ctrl.issue).not.toHaveBeenCalled();
  });

  it('shortens a native climb only at tap and prewarms the original card', async () => {
    ctrl.issue.mockResolvedValueOnce(Response.json({ url: 'https://bse.sh/c/7Kp3mQ2x' }));
    const { result } = renderHook(() => useShareClimb({ climb, ...board }));
    expect(ctrl.issue).not.toHaveBeenCalled();
    await act(async () => result.current());
    const path = `/kilter/original/12x14-commercial/screw_bolt/40/view/blue-traverse-${climb.uuid}`;
    expect(ctrl.issue).toHaveBeenCalledWith(
      'https://ws.boardsesh.com/share-links',
      expect.objectContaining({
        body: JSON.stringify({ path }),
      }),
    );
    expect(ctrl.warm).toHaveBeenCalledWith(site + path, null);
    expect(ctrl.share).toHaveBeenCalledWith({ url: 'https://bse.sh/c/7Kp3mQ2x', message: climb.name });
  });

  it('keeps web sharing synchronous when cold and uses the prepared link when ready', async () => {
    ctrl.platform.OS = 'web';
    vi.useFakeTimers();
    const { result, rerender } = renderHook((target) => useShareLinkAction({ ...button, url: target }), {
      initialProps: `${site}/playlists/first`,
    });
    result.current();
    expect(ctrl.share).toHaveBeenCalledWith({ url: `${site}/playlists/first`, message: button.message });
    rerender(`${site}/playlists/skipped`);
    vi.advanceTimersByTime(300);
    rerender(`${site}/playlists/next`);
    await vi.advanceTimersByTimeAsync(600);
    expect(ctrl.issue).toHaveBeenCalledTimes(2);
    result.current();
    expect(ctrl.share).toHaveBeenLastCalledWith({ url: 'https://bse.sh/p/7Kp3mQ2x', message: button.message });
    ctrl.flag = false;
    rerender(`${site}/playlists/next`);
    result.current();
    expect(ctrl.share).toHaveBeenLastCalledWith({ url: `${site}/playlists/next`, message: button.message });
  });

  it('rechecks wall visibility at tap even when the public code was already available', async () => {
    ctrl.platform.OS = 'web';
    vi.useFakeTimers();
    ctrl.issue.mockResolvedValueOnce(Response.json({ url: 'https://bse.sh/c/7Kp3mQ2x' }));
    const { result } = renderHook(() => useShareClimb({ climb, ...board, boardName: 'spray' }));
    await vi.advanceTimersByTimeAsync(600);
    await act(async () => result.current());
    expect(ctrl.share).toHaveBeenLastCalledWith({ url: 'https://bse.sh/c/7Kp3mQ2x', message: climb.name });
    ctrl.publicWall = false;
    await act(async () => result.current());
    expect(ctrl.share).toHaveBeenLastCalledWith({
      url: `${site}/b/east-wall/35/view/blue-traverse-${climb.uuid}?wall=11111111-2222-3333-4444-555555555555`,
      message: climb.name,
    });
    expect(ctrl.issue).toHaveBeenCalledTimes(1);
  });

  it('leaves hidden climbs out of both the prefetch and the tap lookup', async () => {
    ctrl.platform.OS = 'web';
    vi.useFakeTimers();
    const { result } = renderHook(() => useShareClimb({ climb: { ...climb, is_hidden: true }, ...board }));
    await vi.advanceTimersByTimeAsync(600);
    await act(async () => result.current());
    expect(ctrl.issue).not.toHaveBeenCalled();
    expect(ctrl.share).toHaveBeenCalledWith({ url: expect.stringContaining(site), message: climb.name });
  });

  it('ignores a late sheet response when the current destination changes', async () => {
    let finish!: (response: Response) => void;
    ctrl.issue.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const { result, rerender } = renderHook((target) => useSheetShareUrl(target), {
      initialProps: `${site}/playlists/stale`,
    });
    rerender(`${site}/playlists/current`);
    await act(async () => finish(Response.json({ url: 'https://bse.sh/p/Stale123' })));
    expect(result.current).toBe('https://bse.sh/p/7Kp3mQ2x');
  });

  it('never prepares a playlist while publication has not succeeded', async () => {
    ctrl.platform.OS = 'web';
    vi.useFakeTimers();
    const { result } = renderHook(() => useShareLinkAction({ ...button, prepare: async () => false }));
    await vi.advanceTimersByTimeAsync(700);
    await act(async () => result.current());
    expect(ctrl.share).not.toHaveBeenCalled();
    expect(ctrl.issue).not.toHaveBeenCalled();
  });
});
