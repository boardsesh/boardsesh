// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Archive } from '../../../../lib/attempts/use-archive';
import type { BoardFrame } from '../../../../lib/which-climb/board-video';
import type { LitHoldTarget } from '../../../../lib/which-climb/lit-targets';
import { useAutoGrid } from '../use-auto-grid';

const find = vi.hoisted(() => vi.fn());
vi.mock('../../../../lib/which-climb/board-video', () => ({ findBoardFrame: find }));
vi.mock('react-native', async () => (await import('../../../video-post/__tests__/fake-native')).reactNative);

const source = { key: 'from-share', uri: 'file:///clip.mp4' };
const video = { uri: source.uri, seconds: 30, width: 1080, height: 1920, notice: null, onBroke: vi.fn() };
const target = { generation: 1 } as LitHoldTarget;
const lights = { source, target, onScan: vi.fn() };
type Options = Parameters<typeof useAutoGrid>[0];
const options: Options = { video, lights, boardKey: 'selected', alignment: 'wall-v1', hasMarks: false };
function picture(atSeconds = 5) {
  const still = { release: vi.fn() };
  return {
    released: still.release,
    score: 0.8,
    confident: true,
    atSeconds,
    frame: { still },
    lineUp: { board: [], frame: [] },
  } as unknown as BoardFrame & { released: typeof still.release };
}
function library(opened = Promise.resolve({ uri: 'file:///library.mov' })) {
  const release = vi.fn();
  const openVideo = vi.fn(() => ({ opened, release }));
  const current = vi.fn(() => true);
  const archive = { openVideo, current } as unknown as Archive;
  const fromLibrary = { ...lights, source: { archive, id: 'one', key: 'one-v1' } };
  return { release, openVideo, current, initialProps: { ...options, lights: fromLibrary } };
}
const firstSignal = (): AbortSignal => find.mock.calls[0][2];

beforeEach(() => {
  vi.clearAllMocks();
  find.mockReset();
});
afterEach(cleanup);

describe('an automatic alignment visit', () => {
  it('opens one offline library lease and holds it until pending native reads have finished', async () => {
    const { initialProps, openVideo, release } = library();
    const pending = Promise.withResolvers<BoardFrame>();
    find.mockReturnValueOnce(pending.promise);
    const view = renderHook(useAutoGrid, { initialProps });
    await waitFor(() => expect(find).toHaveBeenCalledOnce());
    expect(openVideo).toHaveBeenCalledExactlyOnceWith('one', { network: false });
    expect(find).toHaveBeenCalledWith('file:///library.mov', target, firstSignal(), undefined, undefined);
    view.unmount();
    expect(firstSignal().aborted).toBe(true);
    expect(release).not.toHaveBeenCalled();
    const best = picture();
    await act(async () => pending.resolve(best));
    expect(release).toHaveBeenCalledOnce();
    expect(best.released).toHaveBeenCalledOnce();
    expect(lights.onScan).not.toHaveBeenCalled();
  });

  it('updates a pending frame comparison for late history and retains the displayed grid', async () => {
    const pending = Promise.withResolvers<BoardFrame>();
    const best = picture(7);
    find.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(best);
    const view = renderHook(useAutoGrid, { initialProps: options });
    await waitFor(() => expect(find).toHaveBeenCalledOnce());
    view.rerender({ ...options, lights: { ...lights, allowPair: true } });
    expect(firstSignal().aborted).toBe(true);
    await waitFor(() => expect(view.result.current.selected).toBe(best));
    expect(find).toHaveBeenLastCalledWith(source.uri, target, expect.anything(), undefined, true);
    const stale = picture();
    await act(async () => pending.resolve(stale));
    expect(stale.released).toHaveBeenCalledOnce();
    view.rerender(options);
    expect(view.result.current.selected).toBe(best);
    expect(best.released).not.toHaveBeenCalled();
    expect(lights.onScan).toHaveBeenCalledOnce();
  });

  it('cancels an unopened lease when the climber starts placing corners', async () => {
    const opening = Promise.withResolvers<{ uri: string }>();
    const { initialProps, openVideo, release } = library(opening.promise);
    const view = renderHook(useAutoGrid, { initialProps });
    await waitFor(() => expect(openVideo).toHaveBeenCalledOnce());
    act(() => view.result.current.takeOver());
    expect(release).toHaveBeenCalledOnce();
    await act(async () => opening.resolve({ uri: source.uri }));
    expect(find).not.toHaveBeenCalled();
    expect(view.result.current.searching).toBe(false);
  });

  it('waits for a drag to finish, then checks only the chosen time without opening the scanner', async () => {
    const pending = Promise.withResolvers<BoardFrame>();
    const early = picture();
    const pinned = picture(8);
    find.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(pinned);
    const view = renderHook(useAutoGrid, { initialProps: options });
    await waitFor(() => expect(find).toHaveBeenCalledOnce());
    act(() => view.result.current.onGrab());
    expect(firstSignal().aborted).toBe(true);
    act(() => view.result.current.onSeek(3));
    await act(async () => pending.resolve(early));
    expect(early.released).toHaveBeenCalledOnce();
    expect(view.result.current.searching).toBe(false);
    act(() => view.result.current.onSeek(8));
    act(() => view.result.current.onRelease());
    await waitFor(() => expect(view.result.current.selected).toBe(pinned));
    expect(find).toHaveBeenCalledTimes(2);
    expect(find).toHaveBeenLastCalledWith(source.uri, target, expect.anything(), 8, undefined);
    expect(lights.onScan).not.toHaveBeenCalled();
    view.unmount();
    expect(pinned.released).toHaveBeenCalledOnce();
  });

  it('handles a tap or accessibility seek with no grab, including repeating a pending time', async () => {
    const first = picture();
    const pending = Promise.withResolvers<BoardFrame>();
    const last = picture(4);
    find
      .mockResolvedValueOnce({ ...first, confident: false })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(last);
    const view = renderHook(useAutoGrid, { initialProps: options });
    await waitFor(() => expect(view.result.current.selected?.frame).toBe(first.frame));
    act(() => view.result.current.onSeek(4));
    expect(first.released).toHaveBeenCalledOnce();
    await waitFor(() => expect(find).toHaveBeenCalledTimes(2));
    act(() => view.result.current.onSeek(4));
    expect(find.mock.calls[1][2].aborted).toBe(true);
    const late = picture(4);
    await act(async () => pending.resolve(late));
    expect(late.released).toHaveBeenCalledOnce();
    await waitFor(() => expect(view.result.current.selected).toBe(last));
    expect(lights.onScan).not.toHaveBeenCalled();
  });

  it.each([
    { boardKey: 'another-board' },
    { alignment: 'wall-v2' },
    { lights: { ...lights, source: { ...source, key: 'edited' } } },
    { lights: { ...lights, source: { ...source, uri: 'file:///new.mp4' } } },
    { lights: { ...lights, target: { ...target, generation: 2 } } },
    { lights: { ...lights, active: false } },
    { lights: undefined },
    { hasMarks: true },
  ])('ignores late results after a scope or focus change (%#)', async (changes) => {
    const pending = Promise.withResolvers<BoardFrame>();
    find.mockReturnValueOnce(pending.promise).mockResolvedValue(null);
    const view = renderHook(useAutoGrid, { initialProps: options });
    await waitFor(() => expect(find).toHaveBeenCalledOnce());
    view.rerender({ ...options, ...changes });
    expect(firstSignal().aborted).toBe(true);
    const late = picture();
    await act(async () => pending.resolve(late));
    expect(late.released).toHaveBeenCalledOnce();
    expect(view.result.current.selected).toBeFalsy();
    expect(lights.onScan).not.toHaveBeenCalled();
  });

  it('ignores a withdrawn Photos session even when it changes during alignment', async () => {
    const { initialProps, current } = library();
    const best = picture();
    find.mockImplementationOnce(async () => {
      current.mockReturnValue(false);
      return best;
    });
    const view = renderHook(useAutoGrid, { initialProps });
    await waitFor(() => expect(view.result.current.searching).toBe(false));
    expect(best.released).toHaveBeenCalledOnce();
    expect(lights.onScan).not.toHaveBeenCalled();
  });
});
