// @vitest-environment jsdom
vi.mock('../../../lib/schedule-idle-task', () => ({
  scheduleIdleTask: (task: () => void) => {
    task();
    return { cancel: vi.fn() };
  },
}));
vi.mock('../../../lib/consent-hooks', () => ({ useConsentSettled: () => true }));
// A short launch deadline, so a read that never answers settles inside a test.
vi.mock('../../../lib/logbook-import/logbook-offer-deadline', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/logbook-import/logbook-offer-deadline')>()),
  LAUNCH_OFFER_TIMEOUT_MS: 20,
}));

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mockStorage = vi.hoisted(() => new Map<string, string>());
const pushMock = vi.hoisted(() => vi.fn());
const segmentsCtrl = vi.hoisted(() => ({ segments: ['(tabs)', 'climbs'] as string[] }));
const hasSeenOnboardingMock = vi.hoisted(() => vi.fn());
const getInitialURLMock = vi.hoisted(() => vi.fn());
const requestMock = vi.hoisted(() => vi.fn());
const ctrl = vi.hoisted(() => ({
  logbook: true,
  moonInvite: true,
  authenticated: true,
  userId: 'user-1' as string | undefined,
  boardType: 'kilter',
  activeBoardFailed: false,
}));

vi.mock('react-native-mmkv', () => {
  const createMockInstance = () => ({
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => void mockStorage.set(key, value),
    remove: (key: string) => void mockStorage.delete(key),
    clearAll: () => mockStorage.clear(),
  });
  return { createMMKV: vi.fn(() => createMockInstance()) };
});
vi.mock('expo-router', () => ({ router: { push: pushMock }, useSegments: () => segmentsCtrl.segments }));
vi.mock('expo-linking', () => ({ getInitialURL: getInitialURLMock }));
vi.mock('../../../lib/onboarding/onboarding-storage', () => ({ hasSeenOnboarding: hasSeenOnboardingMock }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: requestMock }) }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useProfile: () => ({ data: ctrl.userId === undefined ? undefined : { id: ctrl.userId } }),
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () =>
    ctrl.activeBoardFailed
      ? { data: undefined, isError: true }
      : { data: { boardType: ctrl.boardType }, isError: false },
}));
vi.mock('../../../hooks/use-active-board-is-moonboard', () => ({
  useActiveBoardIsMoonboard: () => ctrl.boardType === 'moonboard',
}));
vi.mock('../../../lib/moonboard-import/moonboard-import-api', () => ({
  fetchMoonBoardImportStatus: async () => ({ linked: false, importOpen: true, import: null }),
}));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: ctrl.authenticated, isLoading: false }),
}));
vi.mock('../../../providers/launch-ready-context', () => ({ useLaunchReady: () => true }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => (key === 'logbook-import-onboarding' ? ctrl.logbook : undefined),
  useMoonBoardLogbookImportEnabled: () => ctrl.moonInvite,
  useFeatureFlagsResolved: () => true,
}));

import { grantAnalyticsForTest } from '../../../../test/consent-fixture';
import { getSetting, resetAllSettings, setSetting } from '../../../settings';
import { ImportInviteGates } from '../../integrations/ImportInviteGates';
import { resetMoonBoardImportInviteSessionForTests } from '../../integrations/MoonBoardImportInviteGate';
import { resetLogbookImportOfferGateForTests } from '../LogbookImportOfferGate';
import { resetLogbookOfferSessionForTests } from '../../../lib/logbook-import/logbook-offer-session';
import { noteLaunchPrompt, resetLaunchPromptsForTests } from '../../../lib/launch-prompts';
import { resetFirstBoardPickerSessionForTests } from '../../../lib/onboarding/first-board-picker-session';

const OFFER_PAGE = { pathname: '/onboarding', params: { step: 'logbook' } };
const MOON_INVITE = { pathname: '/moonboard-import', params: { source: 'invite' } };

function offer(boardType: string) {
  return { logbookImportOffer: { audience: 'FEW_TICKS', boardType, tickCount: 3, sendCount: 2, firstClimbedAt: null } };
}

function renderGates() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ImportInviteGates />
    </QueryClientProvider>,
  );
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  grantAnalyticsForTest();
  resetLogbookImportOfferGateForTests();
  resetLogbookOfferSessionForTests();
  resetMoonBoardImportInviteSessionForTests();
  resetFirstBoardPickerSessionForTests();
  resetLaunchPromptsForTests();
  mockStorage.clear();
  resetAllSettings();
  pushMock.mockClear();
  onlineManager.setOnline(true);
  hasSeenOnboardingMock.mockReset().mockResolvedValue(true);
  getInitialURLMock.mockReset().mockResolvedValue(null);
  requestMock.mockReset().mockResolvedValue(offer('kilter'));
  segmentsCtrl.segments = ['(tabs)', 'climbs'];
  Object.assign(ctrl, {
    logbook: true,
    moonInvite: true,
    authenticated: true,
    userId: 'user-1',
    boardType: 'kilter',
    activeBoardFailed: false,
  });
});

describe('LogbookImportOfferGate', () => {
  it('opens the page once for a climber the server has an offer for', async () => {
    const view = renderGates();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(OFFER_PAGE));
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ImportInviteGates />
      </QueryClientProvider>,
    );
    await settle();
    expect(pushMock).toHaveBeenCalledTimes(1);
  });

  it('asks nothing with the flag off', async () => {
    ctrl.logbook = false;
    renderGates();
    await settle();
    expect(requestMock).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('skips silently offline, and when the read fails or there is no offer', async () => {
    onlineManager.setOnline(false);
    renderGates();
    await settle();
    expect(requestMock).not.toHaveBeenCalled();

    for (const answer of [Promise.reject(new Error('network')), Promise.resolve({ logbookImportOffer: null })]) {
      resetLogbookImportOfferGateForTests();
      onlineManager.setOnline(true);
      requestMock.mockReturnValueOnce(answer);
      renderGates();
      await waitFor(() => expect(requestMock).toHaveBeenCalled());
      await settle();
      requestMock.mockClear();
    }
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('waits a launch when another screen came first', async () => {
    segmentsCtrl.segments = ['qa', 'brief'];
    const view = renderGates();
    await settle();
    segmentsCtrl.segments = ['(tabs)', 'climbs'];
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ImportInviteGates />
      </QueryClientProvider>,
    );
    await settle();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('waits a launch when the Climb later introduction came first', async () => {
    noteLaunchPrompt('climbLaterIntro');
    renderGates();
    await settle();
    expect(requestMock).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('replaces the MoonBoard invite for a MoonBoard climber with an offer', async () => {
    ctrl.boardType = 'moonboard';
    requestMock.mockResolvedValue(offer('moonboard'));
    renderGates();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(OFFER_PAGE));
    await settle();
    expect(pushMock).not.toHaveBeenCalledWith(MOON_INVITE);
  });

  it('lets the MoonBoard invite run when there is no offer', async () => {
    ctrl.boardType = 'moonboard';
    requestMock.mockResolvedValue({ logbookImportOffer: null });
    renderGates();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(MOON_INVITE));
    expect(pushMock).not.toHaveBeenCalledWith(OFFER_PAGE);
  });

  it('lets the MoonBoard invite run when the read never answers', async () => {
    ctrl.boardType = 'moonboard';
    requestMock.mockImplementation(() => new Promise(() => undefined));
    renderGates();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(MOON_INVITE));
    expect(pushMock).not.toHaveBeenCalledWith(OFFER_PAGE);
    // A slow read is not an answer: no week of quiet.
    expect(getSetting('logbookOfferNoneUntilV1')).toBeNull();
  });

  it('lets the MoonBoard invite run when the stored board cannot be read', async () => {
    Object.assign(ctrl, { boardType: 'moonboard', activeBoardFailed: true });
    requestMock.mockResolvedValue({ logbookImportOffer: null });
    renderGates();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(MOON_INVITE));
  });

  it('never reads the offer on a launch through a link', async () => {
    getInitialURLMock.mockResolvedValue('com.boardsesh.app://climb/abc');
    renderGates();
    await settle();
    await settle();
    expect(requestMock).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('quiets the read for a week after a null answer, but not after a failed one', async () => {
    requestMock.mockRejectedValueOnce(new Error('network'));
    renderGates();
    await waitFor(() => expect(requestMock).toHaveBeenCalledTimes(1));
    await settle();
    expect(getSetting('logbookOfferNoneUntilV1')).toBeNull();

    resetLogbookImportOfferGateForTests();
    requestMock.mockResolvedValueOnce({ logbookImportOffer: null });
    renderGates();
    await waitFor(() => expect(getSetting('logbookOfferNoneUntilV1')?.userId).toBe('user-1'));

    resetLogbookImportOfferGateForTests();
    requestMock.mockClear();
    renderGates();
    await settle();
    expect(requestMock).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('drops the stamp on sign-out and when another account signs in', async () => {
    const stamp = { userId: 'user-1', until: Date.now() + 60_000 };
    setSetting('logbookOfferNoneUntilV1', stamp);
    ctrl.userId = 'user-2';
    renderGates();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(OFFER_PAGE));
    expect(getSetting('logbookOfferNoneUntilV1')).toBeNull();

    setSetting('logbookOfferNoneUntilV1', stamp);
    Object.assign(ctrl, { authenticated: false, userId: undefined });
    renderGates();
    await settle();
    expect(getSetting('logbookOfferNoneUntilV1')).toBeNull();
  });
});
