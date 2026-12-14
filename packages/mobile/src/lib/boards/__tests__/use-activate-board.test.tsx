// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { UserBoard } from '@boardsesh/shared-schema';

const setActiveBoardMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const adoptFoundBoardMock = vi.hoisted(() => vi.fn());
const willFollowFoundBoardMock = vi.hoisted(() => vi.fn((): boolean => true));
const dismissToMock = vi.hoisted(() => vi.fn());
const replaceMock = vi.hoisted(() => vi.fn());
const offerLogbookMock = vi.hoisted(() => vi.fn(async (): Promise<boolean> => false));
const linkState = vi.hoisted(() => ({
  logbook: false,
  enabled: false,
  offline: false,
  authenticated: true,
  answered: false,
  credentials: [] as { boardType: string }[] | undefined,
}));
const readAnswered = vi.hoisted(() => vi.fn());
const showToastMock = vi.hoisted(() => vi.fn());
const trackMock = vi.hoisted(() => vi.fn());
const hapticMock = vi.hoisted(() => vi.fn());
const markOnboardingSeenMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const setBoardRevealTipPendingMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const reportErrorMock = vi.hoisted(() => vi.fn());
const adoptOptionsSeen = vi.hoisted(() => ({ value: undefined as { offerOffline?: boolean } | undefined }));
// What the next render's adoption hooks hand back, when a test swaps them to
// stand in for a viewer id that loaded between renders.
const nextViewerCallbacks = vi.hoisted(() => ({
  adopt: undefined as ((board: UserBoard) => void) | undefined,
  willFollow: undefined as ((board: UserBoard) => boolean) | undefined,
}));

vi.mock('expo-router', () => ({ useRouter: () => ({ dismissTo: dismissToMock, replace: replaceMock }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../graphql/use-active-board', () => ({ useSetActiveBoard: () => setActiveBoardMock }));
vi.mock('../../board-discovery/use-adopt-found-board', () => ({
  useAdoptFoundBoard: (options?: { offerOffline?: boolean }) => {
    adoptOptionsSeen.value = options;
    return nextViewerCallbacks.adopt ?? adoptFoundBoardMock;
  },
  useWillFollowFoundBoard: () => nextViewerCallbacks.willFollow ?? willFollowFoundBoardMock,
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: showToastMock }) }));
vi.mock('../../haptics', () => ({ hapticSelection: hapticMock }));
vi.mock('../../analytics', () => ({ track: trackMock }));
vi.mock('../../onboarding/onboarding-storage', () => ({
  markOnboardingSeen: markOnboardingSeenMock,
  setBoardRevealTipPending: setBoardRevealTipPendingMock,
}));
vi.mock('../../error-reporting', () => ({ reportError: reportErrorMock }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: linkState.authenticated }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => (key === 'logbook-import-onboarding' ? linkState.logbook : linkState.enabled),
}));
vi.mock('../../logbook-import/use-first-board-logbook-offer', () => ({
  useFirstBoardLogbookOffer: (fromOnboarding: boolean) =>
    linkState.logbook && fromOnboarding ? offerLogbookMock : null,
}));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => linkState.offline }));
vi.mock('../../integrations/use-board-account-credentials', () => ({
  useBoardAccountCredentials: () => ({ data: linkState.credentials }),
}));
vi.mock('../../onboarding/link-step-answered', () => ({ hasAnsweredLinkStep: readAnswered }));
const consumePendingRecognitionMock = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../pending-board-recognition', () => ({ consumePendingBoardRecognition: consumePendingRecognitionMock }));

import { useActivateBoard, type ActivateBoardOptions } from '../use-activate-board';

const BOARD = { uuid: 'board-1', name: 'Klimmuur', boardType: 'kilter' } as unknown as UserBoard;

function activate(options: Partial<ActivateBoardOptions> = {}) {
  const { result } = renderHook(() => useActivateBoard({ returnTo: '/(tabs)/climbs', ...options }));
  return result;
}

describe('useActivateBoard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adoptOptionsSeen.value = undefined;
    nextViewerCallbacks.adopt = undefined;
    nextViewerCallbacks.willFollow = undefined;
    dismissToMock.mockReset();
    Object.assign(linkState, {
      logbook: false,
      enabled: false,
      offline: false,
      authenticated: true,
      answered: false,
      credentials: [],
    });
    offerLogbookMock.mockResolvedValue(false);
    readAnswered.mockImplementation(async () => linkState.answered);
    setActiveBoardMock.mockResolvedValue(undefined);
    willFollowFoundBoardMock.mockReturnValue(true);
    markOnboardingSeenMock.mockResolvedValue(undefined);
    setBoardRevealTipPendingMock.mockResolvedValue(undefined);
  });

  it('persists the board, then navigates, then adopts', async () => {
    const result = activate();
    await result.current(BOARD);

    expect(setActiveBoardMock).toHaveBeenCalledWith(BOARD);
    expect(dismissToMock).toHaveBeenCalledWith('/(tabs)/climbs');
    expect(adoptFoundBoardMock).toHaveBeenCalledWith(BOARD);
  });

  // A friend's board: the caller follows it itself (adoption never follows a
  // private board), so the bind neither adopts it nor says it was followed.
  it('skips adoption for a caller that follows the board itself', async () => {
    const onBound = vi.fn(async () => {});
    const result = activate({ adopt: false, onBound });
    await result.current(BOARD, { pickSource: 'friends', section: 'friends_boards', position: 2 });

    expect(setActiveBoardMock).toHaveBeenCalledWith(BOARD);
    expect(dismissToMock).toHaveBeenCalledWith('/(tabs)/climbs');
    expect(adoptFoundBoardMock).not.toHaveBeenCalled();
    expect(onBound).toHaveBeenCalledWith(BOARD, {
      pickSource: 'friends',
      section: 'friends_boards',
      position: 2,
      followed: false,
    });
  });

  // A board that won't survive the next cold start is worse than no board, so a
  // failed write must not be followed by a navigation that implies success.
  it('does not navigate when the write fails', async () => {
    setActiveBoardMock.mockRejectedValue(new Error('storage full'));
    const result = activate();
    await result.current(BOARD);

    expect(dismissToMock).not.toHaveBeenCalled();
    expect(adoptFoundBoardMock).not.toHaveBeenCalled();
    expect(showToastMock).toHaveBeenCalledWith('mobile.boardSwitchError', 'error');
    // Nothing bound, so nothing to name the waiting box after.
    expect(consumePendingRecognitionMock).not.toHaveBeenCalled();
  });

  // The picker's In range slot may be holding a box the climber set off to
  // find; every bind on every route is a chance to name it.
  it('hands every bound board to the pending box recognition', async () => {
    const result = activate();
    await result.current(BOARD);

    expect(consumePendingRecognitionMock).toHaveBeenCalledExactlyOnceWith(BOARD);
  });

  // Manage boards: a switch there says nothing about the box the climber stood at.
  it('leaves the held box alone for a caller that opts out', async () => {
    const result = activate({ recognizesHeldBox: false });
    await result.current(BOARD);

    expect(setActiveBoardMock).toHaveBeenCalledWith(BOARD);
    expect(consumePendingRecognitionMock).not.toHaveBeenCalled();
  });

  // The builder renders its failure inline and has submit state to unwind — a
  // toast is invisible behind its modal route, and a swallowed rejection would
  // leave its CTA spinning forever with nothing on screen to explain why.
  it('rethrows the write failure when the caller owns the error UI', async () => {
    setActiveBoardMock.mockRejectedValue(new Error('storage full'));
    const result = activate({ writeFailure: 'rethrow' });

    await expect(result.current(BOARD)).rejects.toThrow('storage full');
    expect(showToastMock).not.toHaveBeenCalled();
    expect(dismissToMock).not.toHaveBeenCalled();
  });

  it('buzzes on the bind, unless the caller already did', async () => {
    const result = activate();
    await result.current(BOARD);
    expect(hapticMock).toHaveBeenCalledTimes(1);

    hapticMock.mockClear();
    const quiet = activate({ haptic: false });
    await quiet.current(BOARD);
    expect(hapticMock).not.toHaveBeenCalled();
  });

  // The board IS bound by the time we navigate, so a stale-route throw must not
  // surface as a write failure and undo the caller's submit state.
  it('reports a navigation failure rather than raising it as a write failure', async () => {
    dismissToMock.mockImplementation(() => {
      throw new Error('navigate before mounting');
    });
    const result = activate({ writeFailure: 'rethrow' });

    await expect(result.current(BOARD)).resolves.toBeUndefined();
    expect(reportErrorMock).toHaveBeenCalled();
    expect(adoptFoundBoardMock).toHaveBeenCalled();
  });

  it('skips adoption when the rows came from the on-device snapshots', async () => {
    const result = activate({ isLocalOnly: true });
    await result.current(BOARD);

    expect(dismissToMock).toHaveBeenCalled();
    expect(adoptFoundBoardMock).not.toHaveBeenCalled();
  });

  describe('"bring your logbook" in place of the link step', () => {
    it('opens the logbook offer after the first pick when the server has one', async () => {
      Object.assign(linkState, { logbook: true, enabled: true });
      offerLogbookMock.mockResolvedValue(true);
      const result = activate({ source: 'onboarding' });
      await act(async () => {});
      await result.current(BOARD);
      expect(offerLogbookMock).toHaveBeenCalledWith('kilter');
      expect(replaceMock).toHaveBeenCalledExactlyOnceWith({
        pathname: '/onboarding',
        params: { step: 'logbook', source: 'onboarding' },
      });
      expect(dismissToMock).not.toHaveBeenCalled();
    });

    it('goes to Climbs, never the old link step, when there is no offer', async () => {
      Object.assign(linkState, { logbook: true, enabled: true });
      const result = activate({ source: 'onboarding' });
      await act(async () => {});
      await result.current(BOARD);
      expect(replaceMock).not.toHaveBeenCalled();
      expect(dismissToMock).toHaveBeenCalledWith('/(tabs)/climbs');
    });

    it('never asks for an ordinary board switch', async () => {
      linkState.logbook = true;
      const result = activate();
      await result.current(BOARD);
      expect(offerLogbookMock).not.toHaveBeenCalled();
    });
  });

  describe('optional linking on every onboarding activation path', () => {
    it.each(['picker', 'builder', 'carousel'] as const)('offers linking after a successful %s bind', async (entry) => {
      linkState.enabled = true;
      const navigate = entry === 'carousel' ? vi.fn() : undefined;
      const result = activate({
        source: 'onboarding',
        navigate,
        writeFailure: entry === 'builder' ? 'rethrow' : 'toast',
      });
      await act(async () => {});
      await result.current(BOARD);
      expect(replaceMock).toHaveBeenCalledExactlyOnceWith({
        pathname: '/onboarding',
        params: { step: 'link', boardType: 'kilter' },
      });
      expect(dismissToMock).not.toHaveBeenCalled();
      if (navigate) {
        expect(navigate).not.toHaveBeenCalled();
      }
      expect(adoptFoundBoardMock).toHaveBeenCalledWith(BOARD);
    });

    it.each(['offline', 'linked', 'answered', 'unknown', 'unsupported', 'ordinary', 'disabled'] as const)(
      'keeps the normal destination when %s',
      async (reason) => {
        linkState.enabled = reason !== 'disabled';
        linkState.offline = reason === 'offline';
        linkState.answered = reason === 'answered';
        const resolveCredentialFixture = () => {
          if (reason === 'unknown') {
            return undefined;
          }
          if (reason === 'linked') {
            return [
              {
                boardType: 'kilter',
              },
            ];
          }
          return [];
        };
        linkState.credentials = resolveCredentialFixture();
        const result = activate({ source: reason === 'ordinary' ? undefined : 'onboarding' });
        await act(async () => {});
        await result.current(reason === 'unsupported' ? { ...BOARD, boardType: 'moonboard' } : BOARD);
        expect(replaceMock).not.toHaveBeenCalled();
        expect(dismissToMock).toHaveBeenCalledWith('/(tabs)/climbs');
      },
    );

    it('uses eligibility updated while the download offer is open', async () => {
      linkState.enabled = true;
      let finishDownload: (() => void) | undefined;
      const onBound = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            finishDownload = resolve;
          }),
      );
      const { result, rerender } = renderHook(() =>
        useActivateBoard({ source: 'onboarding', returnTo: '/(tabs)/climbs', onBound }),
      );
      await act(async () => {});
      const activation = result.current(BOARD);
      await waitFor(() => expect(onBound).toHaveBeenCalled());
      linkState.offline = true;
      rerender();
      finishDownload?.();
      await activation;
      expect(replaceMock).not.toHaveBeenCalled();
      expect(dismissToMock).toHaveBeenCalledWith('/(tabs)/climbs');
    });

    it('does not offer linking after the builder fails to persist the board', async () => {
      linkState.enabled = true;
      setActiveBoardMock.mockRejectedValue(new Error('storage full'));
      const result = activate({ source: 'onboarding', writeFailure: 'rethrow' });
      await act(async () => {});
      await expect(result.current(BOARD)).rejects.toThrow('storage full');
      expect(replaceMock).not.toHaveBeenCalled();
      expect(dismissToMock).not.toHaveBeenCalled();
    });
  });

  describe('an ordinary board switch', () => {
    it('fires no onboarding side effects', async () => {
      const result = activate();
      await result.current(BOARD);

      expect(trackMock).not.toHaveBeenCalled();
      expect(setBoardRevealTipPendingMock).not.toHaveBeenCalled();
      expect(markOnboardingSeenMock).not.toHaveBeenCalled();
    });

    it('lets adoption offer the offline download', () => {
      activate();
      expect(adoptOptionsSeen.value).toEqual({ offerOffline: true });
    });
  });

  describe('the onboarding bind', () => {
    it('tracks the activation, arms the reveal banner and closes out first-run', async () => {
      const result = activate({ source: 'onboarding' });
      await result.current(BOARD);

      expect(trackMock).toHaveBeenCalledWith('Onboarding Board Activated', {
        boardType: 'kilter',
        source: 'onboarding',
      });
      expect(setBoardRevealTipPendingMock).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(markOnboardingSeenMock).toHaveBeenCalledTimes(1));
    });

    // The gate shows onboarding whenever there is no board, so a keychain that
    // refuses the write would loop the climber back through a flow they finished.
    // It still must not block the bind — report and carry on.
    it('navigates even when the seen flag cannot be written', async () => {
      markOnboardingSeenMock.mockRejectedValue(new Error('keychain locked'));
      const result = activate({ source: 'onboarding' });
      await result.current(BOARD);

      expect(dismissToMock).toHaveBeenCalled();
      await waitFor(() => expect(reportErrorMock).toHaveBeenCalled());
    });

    // The onboarding step makes its own offer in onBound; a second "Download X?"
    // from adoption would be the first thing a newcomer sees on Climbs.
    it('still follows the board but tells adoption not to ask about offline', async () => {
      const result = activate({ source: 'onboarding' });
      expect(adoptOptionsSeen.value).toEqual({ offerOffline: false });
      await result.current(BOARD);
      expect(adoptFoundBoardMock).toHaveBeenCalledWith(BOARD);
    });
  });

  describe('onBound', () => {
    it('runs after the bind and before the navigation', async () => {
      const order: string[] = [];
      setActiveBoardMock.mockImplementation(async () => void order.push('bind'));
      dismissToMock.mockImplementation(() => void order.push('navigate'));
      const result = activate({ onBound: async () => void order.push('onBound') });

      await result.current(BOARD);

      expect(order).toEqual(['bind', 'onBound', 'navigate']);
    });

    // The pick event rides onBound, so it has to learn where the tap came from
    // and whether this bind put the board in Your boards (#5654).
    it('hears where the board was picked and whether the bind follows it', async () => {
      const onBound = vi.fn((): Promise<void> => Promise.resolve());
      const result = activate({ onBound });

      await result.current(BOARD, { pickSource: 'nearby' });

      expect(willFollowFoundBoardMock).toHaveBeenCalledWith(BOARD);
      expect(onBound).toHaveBeenCalledWith(BOARD, { pickSource: 'nearby', followed: true });
    });

    it('reports no follow for a board that is already theirs, and no pick source when none was given', async () => {
      willFollowFoundBoardMock.mockReturnValue(false);
      const onBound = vi.fn((): Promise<void> => Promise.resolve());
      const result = activate({ onBound });

      await result.current(BOARD);

      expect(onBound).toHaveBeenCalledWith(BOARD, { pickSource: undefined, followed: false });
    });

    // `followed` is read before navigation and adoption runs after it. A viewer id
    // that loads in between re-renders the hook, but the bind already in flight
    // must adopt with the pair it reported, or the event could say "followed"
    // for a follow adoption then skips.
    it('adopts for the same viewer the pick event answered for, even when it loads mid-bind', async () => {
      const laterAdopt = vi.fn();
      const onBound = vi.fn((): Promise<void> => Promise.resolve());
      const { result, rerender } = renderHook(() => useActivateBoard({ returnTo: '/(tabs)/climbs', onBound }));
      onBound.mockImplementation(() => {
        nextViewerCallbacks.adopt = laterAdopt;
        nextViewerCallbacks.willFollow = () => false;
        rerender();
        return Promise.resolve();
      });

      await result.current(BOARD);

      expect(onBound).toHaveBeenCalledWith(BOARD, { pickSource: undefined, followed: true });
      expect(adoptFoundBoardMock).toHaveBeenCalledWith(BOARD);
      expect(laterAdopt).not.toHaveBeenCalled();
    });

    // Adoption is skipped for on-device rows, so nothing is followed.
    it('reports no follow when the rows came from the on-device snapshots', async () => {
      const onBound = vi.fn((): Promise<void> => Promise.resolve());
      const result = activate({ onBound, isLocalOnly: true });

      await result.current(BOARD, { pickSource: 'offline' });

      expect(onBound).toHaveBeenCalledWith(BOARD, { pickSource: 'offline', followed: false });
    });

    // The board IS bound by this point. Refusing to navigate over a failed extra
    // would strand the climber on a step they have already completed.
    it('still navigates when it throws', async () => {
      const result = activate({
        onBound: () => Promise.reject(new Error('dialog blew up')),
      });

      await result.current(BOARD);

      expect(dismissToMock).toHaveBeenCalled();
      expect(reportErrorMock).toHaveBeenCalled();
      expect(showToastMock).not.toHaveBeenCalled();
    });
  });

  it('uses the injected navigate when one is given', async () => {
    const navigate = vi.fn();
    const result = activate({ navigate });
    await result.current(BOARD);

    expect(navigate).toHaveBeenCalledTimes(1);
    expect(dismissToMock).not.toHaveBeenCalled();
  });
});

describe('refused board activation', () => {
  it('does not follow, download, track or navigate when the board write is refused', async () => {
    vi.clearAllMocks();
    setActiveBoardMock.mockResolvedValueOnce(false);
    const onBound = vi.fn();
    const { result } = renderHook(() =>
      useActivateBoard({ source: 'onboarding', returnTo: '/(tabs)/climbs', onBound }),
    );
    await act(async () => result.current(BOARD));
    expect(adoptFoundBoardMock).not.toHaveBeenCalled();
    expect(markOnboardingSeenMock).not.toHaveBeenCalled();
    expect(trackMock).not.toHaveBeenCalled();
    expect(dismissToMock).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
    expect(onBound).not.toHaveBeenCalled();
  });
});
