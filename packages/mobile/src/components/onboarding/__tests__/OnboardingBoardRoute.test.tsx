// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { OnboardingBoardStepProps } from '../OnboardingBoardStep';

const stepCtrl = vi.hoisted(() => ({ props: null as OnboardingBoardStepProps | null }));
const boardsCtrl = vi.hoisted(() => ({
  boards: [] as UserBoard[],
  isLoading: false,
  isError: false,
}));
const envCtrl = vi.hoisted(() => ({
  isOffline: false,
  offlineDownloadsEnabled: true,
  offlineState: 'off' as string,
}));

const dismissToMock = vi.hoisted(() => vi.fn());
const pushMock = vi.hoisted(() => vi.fn());
const confirmAndDownloadMock = vi.hoisted(() => vi.fn().mockResolvedValue(true));
const activateBoardMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const activateOptionsCtrl = vi.hoisted(() => ({ last: null as Record<string, unknown> | null }));
const nudgeMocks = vi.hoisted(() => ({
  trackNudgeShown: vi.fn(),
  trackNudgeAccepted: vi.fn(),
  trackNudgeDismissed: vi.fn(),
}));

vi.mock('expo-router', () => ({ router: { dismissTo: dismissToMock, push: pushMock } }));
vi.mock('../OnboardingBoardStep', () => ({
  OnboardingBoardStep: (props: OnboardingBoardStepProps) => {
    stepCtrl.props = props;
    return null;
  },
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useMyBoards: () => ({
    data: { boards: boardsCtrl.boards },
    isLoading: boardsCtrl.isLoading,
    isError: boardsCtrl.isError,
  }),
  useProfile: () => ({ data: { id: 'user-a' } }),
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => envCtrl.isOffline }));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: undefined, isLoading: false }),
}));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: () => false,
  useOfflineDownloadsEnabled: () => envCtrl.offlineDownloadsEnabled,
}));
vi.mock('../../../offline/use-confirm-board-download', () => ({
  useConfirmBoardDownload: () => ({ confirmAndDownload: confirmAndDownloadMock }),
}));
vi.mock('../../../offline/use-downloaded-scope-keys', () => ({
  useDownloadedScopeKeys: () => ({ data: ['kilter:9:99'] }),
}));
vi.mock('../../board-discovery/use-board-offline-state', () => ({
  useBoardOfflineState: () => () => envCtrl.offlineState,
}));
vi.mock('../../../lib/offline-nudges/nudge-analytics', () => nudgeMocks);
vi.mock('../../../settings', () => ({
  offlineBoardKeyForBoard: (board: UserBoard) => `${board.boardType}:${board.layoutId}:${board.sizeId}`,
}));
vi.mock('../../../lib/boards/use-activate-board', () => ({
  useActivateBoard: (options: Record<string, unknown>) => {
    activateOptionsCtrl.last = options;
    return activateBoardMock;
  },
}));

import { OnboardingBoardRoute } from '../OnboardingBoardRoute';

const BOARD = {
  uuid: 'board-1',
  name: 'Klimmuur',
  boardType: 'kilter',
  layoutId: 1,
  sizeId: 10,
  setIds: '20,1',
} as unknown as UserBoard;

const NUDGE_CONTEXT = {
  boardType: 'kilter',
  layoutId: 1,
  scopeKey: 'kilter:1:10',
  downloadedBoardCount: 1,
  primaryAction: 'single_board',
  offersAllBoards: false,
  nudgeExposureId: expect.any(String),
};

function renderRoute() {
  return render(<OnboardingBoardRoute bodyColor="#888" backgroundColor="#fff" />);
}

/** Run the `onBound` hook the route hands to `useActivateBoard`. */
async function runOnBound(board: UserBoard = BOARD) {
  const onBound = activateOptionsCtrl.last?.onBound as ((value: UserBoard) => Promise<void>) | undefined;
  await onBound?.(board);
}

describe('OnboardingBoardRoute', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    activateBoardMock.mockReset().mockResolvedValue(undefined);
    confirmAndDownloadMock.mockImplementation(async (_board, options) => {
      options.onDialog();
      return true;
    });
    boardsCtrl.boards = [BOARD];
    boardsCtrl.isLoading = false;
    boardsCtrl.isError = false;
    envCtrl.isOffline = false;
    envCtrl.offlineDownloadsEnabled = true;
    envCtrl.offlineState = 'off';
    stepCtrl.props = null;
    activateOptionsCtrl.last = null;
    cleanup();
  });

  it('binds as the onboarding activation, and leaves to Climbs rather than dismissing', () => {
    renderRoute();

    expect(activateOptionsCtrl.last?.source).toBe('onboarding');
    (activateOptionsCtrl.last!.navigate as () => void)();
    expect(dismissToMock).toHaveBeenCalledWith('/(tabs)/climbs');
  });

  it('keeps the pending selection until activation completes', async () => {
    let finishBinding!: () => void;
    activateBoardMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishBinding = resolve;
        }),
    );
    renderRoute();
    stepCtrl.props?.onSelect(BOARD);
    stepCtrl.props?.onSelect({ ...BOARD, uuid: 'board-2', boardType: 'tension' } as UserBoard);
    expect(activateBoardMock).toHaveBeenCalledExactlyOnceWith(BOARD);
    finishBinding();
    await waitFor(() => expect(activateBoardMock).toHaveBeenCalledTimes(1));
    stepCtrl.props?.onSelect(BOARD);
    expect(activateBoardMock).toHaveBeenCalledTimes(2);
  });

  describe('the download offer', () => {
    it('quotes the size and records the whole funnel when accepted', async () => {
      renderRoute();
      await runOnBound();

      expect(nudgeMocks.trackNudgeShown).toHaveBeenCalledWith({ surface: 'onboarding', ...NUDGE_CONTEXT });
      expect(confirmAndDownloadMock).toHaveBeenCalledWith(BOARD, {
        trigger: 'onboarding',
        source: 'onboarding',
        onDialog: expect.any(Function),
        nudgeExposureId: expect.any(String),
      });
      expect(nudgeMocks.trackNudgeAccepted).toHaveBeenCalledWith(
        { surface: 'onboarding', ...NUDGE_CONTEXT },
        'single_board',
      );
      expect(nudgeMocks.trackNudgeDismissed).not.toHaveBeenCalled();
    });

    it('records a decline, so the take rate is readable', async () => {
      confirmAndDownloadMock.mockImplementation(async (_board, options) => {
        options.onDialog();
        return false;
      });
      renderRoute();
      await runOnBound();

      expect(nudgeMocks.trackNudgeDismissed).toHaveBeenCalledWith({ surface: 'onboarding', ...NUDGE_CONTEXT }, 'once');
      expect(nudgeMocks.trackNudgeAccepted).not.toHaveBeenCalled();
    });

    // Quoting a download the climber has already asked for is noise, and the
    // dialog would have nothing to offer.
    it('stays quiet for a board already on the phone or on its way', async () => {
      envCtrl.offlineState = 'downloaded';
      renderRoute();
      await runOnBound();

      expect(confirmAndDownloadMock).not.toHaveBeenCalled();
      expect(nudgeMocks.trackNudgeShown).not.toHaveBeenCalled();
    });

    // Arming something invisible that lands "sometime after you reconnect" is
    // not a promise worth making on a first-run screen without asking.
    it('stays quiet with no connection', async () => {
      envCtrl.isOffline = true;
      renderRoute();
      await runOnBound();

      expect(confirmAndDownloadMock).not.toHaveBeenCalled();
    });

    it('stays quiet where the engine cannot run', async () => {
      envCtrl.offlineDownloadsEnabled = false;
      renderRoute();
      await runOnBound();

      expect(confirmAndDownloadMock).not.toHaveBeenCalled();
    });
  });

  // The cards carry no menu here, so the only download offer is the one after
  // the pick. The step is handed no way to download a board it has not bound.
  it('gives the step no download of its own, only the offer after the pick', () => {
    renderRoute();

    expect(stepCtrl.props).not.toBeNull();
    expect(Object.keys(stepCtrl.props ?? {})).not.toContain('onDownload');
    expect(confirmAndDownloadMock).not.toHaveBeenCalled();
  });

  it('hands off to the full picker tagged as the onboarding flow', () => {
    renderRoute();
    stepCtrl.props?.onFindBoard();

    expect(pushMock).toHaveBeenCalledWith({ pathname: '/boards', params: { source: 'onboarding' } });
  });

  describe('the escape hatch', () => {
    it('is withheld while there is any board to choose from', () => {
      envCtrl.isOffline = true;
      renderRoute();
      expect(stepCtrl.props?.onSkipUnusable).toBeNull();
    });

    it('is withheld while the list is still loading', () => {
      boardsCtrl.boards = [];
      boardsCtrl.isLoading = true;
      envCtrl.isOffline = true;
      renderRoute();
      expect(stepCtrl.props?.onSkipUnusable).toBeNull();
    });

    it('is withheld when the list simply came back empty online', () => {
      boardsCtrl.boards = [];
      renderRoute();
      // A climber with no boards and a working connection is not stuck — the
      // full picker can still find or build one for them.
      expect(stepCtrl.props?.onSkipUnusable).toBeNull();
    });

    it('opens when there is no connection and nothing cached', () => {
      boardsCtrl.boards = [];
      envCtrl.isOffline = true;
      renderRoute();

      stepCtrl.props?.onSkipUnusable?.();
      expect(dismissToMock).toHaveBeenCalledWith('/(tabs)/climbs');
    });

    // Captive-portal or gym wifi with a dead upstream reports ONLINE while every
    // request fails, so `isOffline` alone would leave that climber stuck.
    it('opens on a lying connection too', () => {
      boardsCtrl.boards = [];
      boardsCtrl.isError = true;
      envCtrl.isOffline = false;
      renderRoute();

      expect(stepCtrl.props?.onSkipUnusable).not.toBeNull();
    });
  });
});
