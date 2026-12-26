// @vitest-environment jsdom
vi.mock('../../../lib/schedule-idle-task', () => ({
  scheduleIdleTask: (task: () => void) => {
    task();
    return { cancel: vi.fn() };
  },
}));
vi.mock('../../../lib/consent-hooks', () => ({ useConsentSettled: () => true }));

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mockStorage = vi.hoisted(() => new Map<string, string>());
const pushMock = vi.hoisted(() => vi.fn());
const segmentsCtrl = vi.hoisted(() => ({ segments: ['(tabs)', 'climbs'] as string[] }));
const hasSeenOnboardingMock = vi.hoisted(() => vi.fn());
const getInitialURLMock = vi.hoisted(() => vi.fn());
const fetchStatusMock = vi.hoisted(() => vi.fn());
const ctrl = vi.hoisted(() => ({
  enabled: true,
  resolved: true,
  launchReady: true,
  authenticated: true,
  userId: 'user-1' as string | undefined,
  moonboard: true,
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
vi.mock('expo-router', () => ({
  router: { push: pushMock },
  useSegments: () => segmentsCtrl.segments,
}));
vi.mock('expo-linking', () => ({ getInitialURL: getInitialURLMock }));
vi.mock('../../../lib/onboarding/onboarding-storage', () => ({ hasSeenOnboarding: hasSeenOnboardingMock }));
vi.mock('../../../lib/moonboard-import/moonboard-import-api', () => ({
  fetchMoonBoardImportStatus: fetchStatusMock,
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useProfile: () => ({ data: ctrl.userId === undefined ? undefined : { id: ctrl.userId } }),
}));
vi.mock('../../../hooks/use-active-board-is-moonboard', () => ({ useActiveBoardIsMoonboard: () => ctrl.moonboard }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: ctrl.authenticated }) }));
vi.mock('../../../providers/launch-ready-context', () => ({ useLaunchReady: () => ctrl.launchReady }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useMoonBoardLogbookImportEnabled: () => ctrl.enabled,
  useFeatureFlagsResolved: () => ctrl.resolved,
  // "Bring your logbook" off: the invite runs as it always has.
  useFeatureFlag: () => undefined,
}));

import { noteLaunchPrompt, resetLaunchPromptsForTests } from '../../../lib/launch-prompts';
import { getSetting, resetAllSettings } from '../../../settings';
import { grantAnalyticsForTest } from '../../../../test/consent-fixture';
import { MoonBoardImportInviteGate, resetMoonBoardImportInviteSessionForTests } from '../MoonBoardImportInviteGate';
import {
  noteFirstBoardPickerShown,
  resetFirstBoardPickerSessionForTests,
} from '../../../lib/onboarding/first-board-picker-session';

function renderGate() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MoonBoardImportInviteGate />
    </QueryClientProvider>,
  );
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const INVITE = { pathname: '/moonboard-import', params: { source: 'invite' } };

beforeEach(() => {
  grantAnalyticsForTest();
  resetMoonBoardImportInviteSessionForTests();
  resetFirstBoardPickerSessionForTests();
  resetLaunchPromptsForTests();
  mockStorage.clear();
  resetAllSettings();
  pushMock.mockClear();
  hasSeenOnboardingMock.mockReset().mockResolvedValue(true);
  getInitialURLMock.mockReset().mockResolvedValue(null);
  fetchStatusMock.mockReset().mockResolvedValue({ linked: false, importOpen: true, import: null });
  segmentsCtrl.segments = ['(tabs)', 'climbs'];
  Object.assign(ctrl, {
    enabled: true,
    resolved: true,
    launchReady: true,
    authenticated: true,
    userId: 'user-1',
    moonboard: true,
  });
});

describe('MoonBoardImportInviteGate', () => {
  it('opens the invite for a signed-in MoonBoard climber and records it as seen first', async () => {
    renderGate();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(INVITE));
    expect(getSetting('moonboardImportInviteSeenBy')).toEqual(['user-1']);
  });

  it('stays off the Climb later introduction, and is still owed', async () => {
    noteLaunchPrompt('climbLaterIntro');
    renderGate();
    await waitFor(() => expect(fetchStatusMock).toHaveBeenCalled());
    await settle();
    expect(pushMock).not.toHaveBeenCalled();
    expect(getSetting('moonboardImportInviteSeenBy')).toEqual([]);
  });

  it('shows it once: a later launch for the same account says nothing', async () => {
    const first = renderGate();
    await waitFor(() => expect(pushMock).toHaveBeenCalledTimes(1));
    first.unmount();

    resetMoonBoardImportInviteSessionForTests();
    renderGate();
    await settle();
    expect(pushMock).toHaveBeenCalledTimes(1);
  });

  it('does nothing at all while the flag is off: no status call, no invite', async () => {
    ctrl.enabled = false;
    renderGate();
    await settle();
    expect(fetchStatusMock).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
    expect(getSetting('moonboardImportInviteSeenBy')).toEqual([]);
  });

  it('does nothing for a signed-out climber', async () => {
    ctrl.authenticated = false;
    ctrl.userId = undefined;
    renderGate();
    await settle();
    expect(fetchStatusMock).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('waits for a MoonBoard, then invites when the climber switches to one', async () => {
    ctrl.moonboard = false;
    const view = renderGate();
    await settle();
    expect(pushMock).not.toHaveBeenCalled();
    expect(getSetting('moonboardImportInviteSeenBy')).toEqual([]);

    ctrl.moonboard = true;
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MoonBoardImportInviteGate />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(INVITE));
  });

  it('records an account that already linked as seen, without opening anything', async () => {
    fetchStatusMock.mockResolvedValue({ linked: true, importOpen: true, import: null });
    renderGate();
    await waitFor(() => expect(getSetting('moonboardImportInviteSeenBy')).toEqual(['user-1']));
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('says nothing and records nothing while the backend is closed, though the app flag is on', async () => {
    fetchStatusMock.mockResolvedValue({ linked: false, importOpen: false, import: null });
    renderGate();
    await waitFor(() => expect(fetchStatusMock).toHaveBeenCalled());
    await settle();
    expect(pushMock).not.toHaveBeenCalled();
    expect(getSetting('moonboardImportInviteSeenBy')).toEqual([]);

    // Once the backend opens, a later launch asks.
    resetMoonBoardImportInviteSessionForTests();
    fetchStatusMock.mockResolvedValue({ linked: false, importOpen: true, import: null });
    renderGate();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(INVITE));
  });

  it('stands down for a launch that showed the first-board picker, and records nothing', async () => {
    // The newcomer picked a MoonBoard in "Where do you climb?" and is back on the tabs.
    noteFirstBoardPickerShown();
    renderGate();
    await settle();
    expect(pushMock).not.toHaveBeenCalled();
    expect(getSetting('moonboardImportInviteSeenBy')).toEqual([]);
  });

  it('skips the launch when the status cannot be read, and keeps the invite owed', async () => {
    fetchStatusMock.mockRejectedValue(new Error('moonboard_import_not-open'));
    renderGate();
    await waitFor(() => expect(fetchStatusMock).toHaveBeenCalled());
    await settle();
    expect(pushMock).not.toHaveBeenCalled();
    expect(getSetting('moonboardImportInviteSeenBy')).toEqual([]);
  });

  it('yields to a launch that came in through a link, and to the first-run walkthrough', async () => {
    getInitialURLMock.mockResolvedValue('com.boardsesh.app://join/abc');
    renderGate();
    await waitFor(() => expect(getInitialURLMock).toHaveBeenCalled());
    await settle();
    expect(pushMock).not.toHaveBeenCalled();

    resetMoonBoardImportInviteSessionForTests();
    getInitialURLMock.mockResolvedValue(null);
    hasSeenOnboardingMock.mockResolvedValue(false);
    renderGate();
    await waitFor(() => expect(hasSeenOnboardingMock).toHaveBeenCalled());
    await settle();
    expect(pushMock).not.toHaveBeenCalled();
    expect(getSetting('moonboardImportInviteSeenBy')).toEqual([]);
  });

  it('waits while another prompt is on top of the tabs', async () => {
    segmentsCtrl.segments = ['qa', 'brief'];
    renderGate();
    await settle();
    expect(pushMock).not.toHaveBeenCalled();
    expect(fetchStatusMock).not.toHaveBeenCalled();
  });

  it('asks again for another account on the same install', async () => {
    const first = renderGate();
    await waitFor(() => expect(pushMock).toHaveBeenCalledTimes(1));
    first.unmount();

    ctrl.userId = 'user-2';
    renderGate();
    await waitFor(() => expect(pushMock).toHaveBeenCalledTimes(2));
    expect(getSetting('moonboardImportInviteSeenBy')).toEqual(['user-1', 'user-2']);
  });
});
