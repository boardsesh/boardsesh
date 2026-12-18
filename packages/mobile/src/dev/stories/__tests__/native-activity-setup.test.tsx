// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
const state = vi.hoisted(() => ({
  params: {
    board: 'moonboard-2024',
    server: 'http://localhost:4812',
    shot: 'one',
    end: undefined as string | undefined,
  },
  native: { isAvailable: vi.fn(), startSession: vi.fn(), endSession: vi.fn(), updateActivity: vi.fn() },
  backgrounds: vi.fn(),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock('expo-router', () => ({ useLocalSearchParams: () => state.params }));
vi.mock('../../../../modules/live-activity/src', () => ({ liveActivityNative: state.native }));
vi.mock('../../../lib/background-image-cache', () => ({ ensureBackgroundsCached: state.backgrounds }));
import NativeActivitySetup from '../NativeActivitySetup';
afterEach(async () => {
  await act(async () => cleanup());
  vi.restoreAllMocks();
});
beforeEach(() => {
  state.params = { board: 'moonboard-2024', server: 'http://localhost:4812', shot: 'one', end: undefined };
  for (const method of Object.values(state.native)) {
    method.mockReset().mockResolvedValue(undefined);
  }
  state.native.isAvailable.mockResolvedValue({ available: true });
  state.backgrounds.mockReset().mockResolvedValue({ paths: ['/bundled/moonboard-thumb.webp'], missingCount: 0 });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
describe('actual native activity capture setup', () => {
  it('loads the two pinned MoonBoard Aura thumbnails without live auth or mutation endpoints', async () => {
    await act(async () => {
      render(<NativeActivitySetup />);
    });
    await waitFor(() => expect(state.native.startSession).toHaveBeenCalledOnce());
    const start = state.native.startSession.mock.calls[0][0];
    expect(start).toMatchObject({
      boardName: 'moonboard',
      layoutId: 3,
      sizeId: 1,
      setIds: '5,6,7,8,9,10',
      angle: 40,
      renderMode: 'aura',
      serverUrl: 'http://localhost:4812',
      wsUrl: 'ws://127.0.0.1:1',
      widgetNavigationAllowed: false,
      boardConnection: 'connectedByMe',
      isPartySession: false,
      boardBackgroundPaths: ['/bundled/moonboard-thumb.webp'],
    });
    expect(state.backgrounds).toHaveBeenCalledExactlyOnceWith({
      boardName: 'moonboard',
      layoutId: 3,
      sizeId: 1,
      setIds: [5, 6, 7, 8, 9, 10],
      variant: 'thumb',
    });
    expect(start.authToken).toBeUndefined();
    expect(start.graphqlUrl).toBeUndefined();
    const accessory = '7fc49fa0-dcad-5977-b339-190127cb9be7';
    expect(state.native.updateActivity.mock.calls[0][0]).toMatchObject({
      renderMode: 'aura',
      climbUuid: accessory,
      boardConnection: 'connectedByMe',
      widgetNavigationAllowed: false,
      climbName: 'BIRTHDAY CAKE TRAIL MIX',
      climbDifficulty: '6b+/V4',
      currentIndex: 0,
      totalClimbs: 2,
      hasNext: true,
      queue: [
        {
          climbUuid: accessory,
          angle: 40,
          frames: 'p48r42p52r42p124r43p128r43p147r43p166r43p93r43p190r44',
        },
        {
          climbUuid: '62f43f16-9ac8-59d7-8803-794268fec151',
          climbName: 'MOON GIRL',
          angle: 40,
          frames: 'p16r42p48r42p108r43p128r43p152r43p161r43p55r43p73r43p93r43p196r44',
        },
      ],
    });
    expect(console.log).toHaveBeenCalledWith(`[stories] native started moonboard-2024 ${accessory}-aura.webp`);
  });
  it('keeps the original queue and classic thumbnail for other boards', async () => {
    state.params.board = 'kilter-original-12x12';
    await act(async () => {
      render(<NativeActivitySetup />);
    });
    expect(state.native.startSession.mock.calls[0][0].renderMode).toBe('classic');
    const update = state.native.updateActivity.mock.calls[0][0];
    expect(update.boardConnection).toBe('disconnected');
    expect(update).toMatchObject({ renderMode: 'classic', climbUuid: 'story-kilter-1-10', totalClimbs: 1 });
    expect(console.log).toHaveBeenCalledWith(
      '[stories] native started kilter-original-12x12 story-kilter-1-10-classic.webp',
    );
  });
  it('refuses external servers and unsupported binaries', async () => {
    state.params.server = 'https://ws.boardsesh.com';
    await act(async () => {
      render(<NativeActivitySetup />);
    });
    expect(state.native.startSession).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('local read-only replay server'));
  });
  it('ends the session without starting a new one on cleanup route', async () => {
    state.params.end = '1';
    await act(async () => {
      render(<NativeActivitySetup />);
    });
    expect(state.native.endSession).toHaveBeenCalledOnce();
    expect(state.native.startSession).not.toHaveBeenCalled();
    expect(console.log).toHaveBeenCalledWith('[stories] native ended');
  });

  it.each([null, { paths: [], missingCount: 0 }, { paths: ['/bundled/one.webp'], missingCount: 1 }])(
    'fails capture rather than starting with incomplete backgrounds: %j',
    async (backgrounds) => {
      state.backgrounds.mockResolvedValue(backgrounds);
      render(<NativeActivitySetup />);
      await waitFor(() =>
        expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Missing bundled board backgrounds')),
      );
      expect(state.native.startSession).not.toHaveBeenCalled();
      expect(state.native.updateActivity).not.toHaveBeenCalled();
      expect(console.log).not.toHaveBeenCalled();
    },
  );

  it('does not start after unmount during background resolution', async () => {
    let resolveBackgrounds!: (backgrounds: { paths: string[]; missingCount: number }) => void;
    state.backgrounds.mockReturnValue(
      new Promise((resolve) => {
        resolveBackgrounds = resolve;
      }),
    );
    const view = render(<NativeActivitySetup />);
    await waitFor(() => expect(state.backgrounds).toHaveBeenCalledOnce());
    view.unmount();
    await act(async () => resolveBackgrounds({ paths: ['/bundled/late.webp'], missingCount: 0 }));
    expect(state.native.startSession).not.toHaveBeenCalled();
    expect(state.native.updateActivity).not.toHaveBeenCalled();
  });

  it('finishes a cancelled native start and teardown before starting the next shot', async () => {
    let finishStart!: () => void;
    state.native.startSession.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishStart = resolve;
        }),
    );
    const view = render(<NativeActivitySetup />);
    await waitFor(() => expect(state.native.startSession).toHaveBeenCalledOnce());
    state.params = { ...state.params, shot: 'two' };
    view.rerender(<NativeActivitySetup />);
    expect(state.native.startSession).toHaveBeenCalledOnce();
    await act(async () => finishStart());
    await waitFor(() => expect(state.native.startSession).toHaveBeenCalledTimes(2));
    expect(state.native.updateActivity).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ sessionId: 'native-capture-two' }),
    );
    expect(state.native.endSession.mock.invocationCallOrder.at(-1)).toBeLessThan(
      state.native.startSession.mock.invocationCallOrder[1],
    );
    expect(console.log).toHaveBeenCalledOnce();
  });
});
