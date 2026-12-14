// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../../analytics', () => ({ track: mocks.track }));

// A fresh module per test: the once-per-launch set lives at module scope.
async function load() {
  vi.resetModules();
  const hooks = await import('../use-logbook-import-analytics');
  const calls = await import('../logbook-import-analytics');
  return { ...hooks, ...calls };
}

const named = (name: string) => mocks.track.mock.calls.filter(([event]) => event === name);

describe('logbook import analytics', () => {
  beforeEach(() => {
    mocks.track.mockReset();
  });

  describe('Logbook Import Opened', () => {
    it('waits for the flag, then sends once whatever re-renders follow', async () => {
      const { useLogbookImportOpenedTracking } = await load();
      const { rerender } = renderHook(
        ({ enabled, board }: { enabled: boolean; board?: string }) =>
          useLogbookImportOpenedTracking(enabled, 'connected_apps', board),
        { initialProps: { enabled: false, board: 'kilter' as string | undefined } },
      );
      expect(mocks.track).not.toHaveBeenCalled();
      rerender({ enabled: true, board: 'kilter' });
      rerender({ enabled: true, board: 'tension' });
      rerender({ enabled: true, board: 'tension' });
      expect(mocks.track).toHaveBeenCalledExactlyOnceWith('Logbook Import Opened', {
        entry: 'connected_apps',
        boardType: 'kilter',
      });
    });

    it('sends nothing while the flag is off', async () => {
      const { useLogbookImportOpenedTracking } = await load();
      const { unmount } = renderHook(() => useLogbookImportOpenedTracking(false, 'offer', 'kilter'));
      unmount();
      expect(mocks.track).not.toHaveBeenCalled();
    });

    it('reads a link with no entry as other', async () => {
      const { useLogbookImportOpenedTracking } = await load();
      renderHook(() => useLogbookImportOpenedTracking(true, undefined, undefined));
      expect(mocks.track).toHaveBeenCalledWith('Logbook Import Opened', { entry: 'other', boardType: null });
    });
  });

  describe('Logbook Import Card Action', () => {
    it('counts a card as shown once per launch, across re-renders and remounts', async () => {
      const { useLogbookImportCardShownTracking } = await load();
      const first = renderHook(() => useLogbookImportCardShownTracking('progress', 'kilter'));
      first.rerender();
      first.unmount();
      renderHook(() => useLogbookImportCardShownTracking('progress', 'kilter'));
      expect(named('Logbook Import Card Action')).toEqual([
        ['Logbook Import Card Action', { card: 'progress', action: 'shown', boardType: 'kilter', state: null }],
      ]);
    });

    it('counts the Home card again when it moves from copying to done', async () => {
      const { useLogbookImportCardShownTracking } = await load();
      const { rerender } = renderHook(
        ({ state }: { state: 'copying' | 'done' }) => useLogbookImportCardShownTracking('home', 'tension', state),
        { initialProps: { state: 'copying' as 'copying' | 'done' } },
      );
      rerender({ state: 'done' });
      rerender({ state: 'done' });
      expect(named('Logbook Import Card Action').map(([, props]) => props.state)).toEqual(['copying', 'done']);
    });

    it('sends nothing for a card that is not on screen', async () => {
      const { useLogbookImportCardShownTracking } = await load();
      renderHook(() => useLogbookImportCardShownTracking('home', null));
      expect(mocks.track).not.toHaveBeenCalled();
    });

    it('sends taps and the Progress card ✕ every time', async () => {
      const { trackLogbookImportCardTapped, trackLogbookImportCardHidden } = await load();
      trackLogbookImportCardTapped('home', 'kilter', 'done');
      trackLogbookImportCardTapped('progress', 'kilter');
      trackLogbookImportCardHidden('progress', 'kilter');
      expect(named('Logbook Import Card Action').map(([, props]) => [props.card, props.action, props.state])).toEqual([
        ['home', 'tapped', 'done'],
        ['progress', 'tapped', null],
        ['progress', 'hidden', null],
      ]);
    });
  });

  describe('Logbook Replay Closed', () => {
    type Props = { enabled: boolean; ready: boolean; pageCount: number; pageIndex: number };
    const start: Props = { enabled: true, ready: false, pageCount: 0, pageIndex: 0 };

    it('sends once on close with the furthest page and a Done on the last page', async () => {
      const { useLogbookReplayTracking } = await load();
      const { result, rerender, unmount } = renderHook(
        (props: Props) => useLogbookReplayTracking({ ...props, boardType: 'kilter', source: 'push' }),
        { initialProps: start },
      );
      rerender({ enabled: true, ready: true, pageCount: 3, pageIndex: 0 });
      rerender({ enabled: true, ready: true, pageCount: 3, pageIndex: 1 });
      rerender({ enabled: true, ready: true, pageCount: 3, pageIndex: 2 });
      expect(mocks.track).not.toHaveBeenCalled();
      result.current();
      unmount();
      expect(mocks.track).toHaveBeenCalledExactlyOnceWith('Logbook Replay Closed', {
        boardType: 'kilter',
        source: 'push',
        pageCount: 3,
        pagesSeen: 3,
        finished: true,
      });
    });

    it('reports an early close, and a close before anything loaded', async () => {
      const { useLogbookReplayTracking } = await load();
      const early = renderHook(
        (props: Props) => useLogbookReplayTracking({ ...props, boardType: 'tension', source: 'home_card' }),
        { initialProps: { enabled: true, ready: true, pageCount: 4, pageIndex: 1 } },
      );
      early.unmount();
      const blank = renderHook(() => useLogbookReplayTracking({ ...start, boardType: 'tension', source: undefined }));
      blank.unmount();
      expect(named('Logbook Replay Closed').map(([, props]) => props)).toEqual([
        { boardType: 'tension', source: 'home_card', pageCount: 4, pagesSeen: 2, finished: false },
        { boardType: 'tension', source: 'other', pageCount: 0, pagesSeen: 0, finished: false },
      ]);
    });

    it('sends nothing with the flag off or signed out', async () => {
      const { useLogbookReplayTracking } = await load();
      const { unmount } = renderHook(() =>
        useLogbookReplayTracking({
          enabled: false,
          ready: true,
          pageCount: 4,
          pageIndex: 3,
          boardType: 'kilter',
          source: 'push',
        }),
      );
      unmount();
      expect(mocks.track).not.toHaveBeenCalled();
    });
  });
});
