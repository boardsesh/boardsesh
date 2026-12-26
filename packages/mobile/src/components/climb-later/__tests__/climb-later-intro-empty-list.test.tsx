// @vitest-environment jsdom
//
// An empty list that this launch has not pulled yet (#6002). The climber's favorites
// may all be on another phone, so the introduction keeps for a launch that knows.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { climbLaterStore } from '@boardsesh/climb-actions';
import type { ClimbLaterIntroContent } from '../../../lib/climb-later/climb-later-intro-rule';

const app = vi.hoisted(() => ({ tab: 'climbs', offline: false, stored: new Map<string, string>() }));
const isCountSettled = vi.hoisted(() => vi.fn(() => false));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { currentState: 'active' },
  Keyboard: { isVisible: () => false },
}));
vi.mock('expo-router', () => ({ useSegments: () => ['(tabs)', app.tab] }));
vi.mock('expo-linking', () => ({ getInitialURL: async () => null, addEventListener: () => ({ remove: () => {} }) }));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => app.stored.get(key),
    set: (key: string, answer: string) => void app.stored.set(key, answer),
  }),
}));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
vi.mock('../../../lib/climb-later/climb-later-count-settled', () => ({ isClimbLaterCountSettled: isCountSettled }));
vi.mock('../../../lib/consent-hooks', () => ({ useConsentSettled: () => true }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useProfile: () => ({ data: { id: 'ana', createdAt: '2025-01-01T00:00:00Z' } }),
}));
vi.mock('../../../lib/logbook-import/logbook-import-flag', () => ({ useLogbookImportOnboardingEnabled: () => false }));
vi.mock('../../../lib/onboarding/launch-notification', () => ({ wasOpenedFromNotification: () => false }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'ana' }) }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => app.offline }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../providers/launch-ready-context', () => ({ useLaunchReady: () => true }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useFeatureFlagsResolved: () => true }));
vi.mock('../../../providers/queue-provider', () => ({
  useQueueRestored: () => true,
  useQueueSessionId: () => ({ sessionId: null }),
}));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({}) }));
vi.mock('../ClimbLaterIntroPrompt', () => ({
  ClimbLaterIntroPrompt: ({ content }: { content: ClimbLaterIntroContent }) => <p role="dialog">{content.kind}</p>,
}));

import { CLIMB_LATER_INTRO_QUIET_MS } from '../../../hooks/use-climb-later-intro-turn';
import { resetClimbLaterIntroStateForTests } from '../../../lib/climb-later/climb-later-intro-state';
import { resetLaunchPromptsForTests, wasLaunchPromptShown } from '../../../lib/launch-prompts';
import { ClimbLaterIntroGate } from '../ClimbLaterIntroGate';

let view: ReturnType<typeof render>;
const passMs = (ms: number) => act(async () => await vi.advanceTimersByTimeAsync(ms));
const goTo = async (tab: string) => {
  app.tab = tab;
  view.rerender(<ClimbLaterIntroGate key="gate" />);
  await passMs(10 * CLIMB_LATER_INTRO_QUIET_MS);
};
const launch = async () => {
  cleanup();
  resetClimbLaterIntroStateForTests();
  resetLaunchPromptsForTests();
  isCountSettled.mockClear();
  view = render(<ClimbLaterIntroGate key="gate" />);
  await passMs(0);
};
const fillList = (climbs: number) =>
  climbLaterStore.replaceAll(
    Array.from({ length: climbs }, (_, index) => ({
      boardType: 'kilter',
      climbUuid: `climb-${index}`,
      angle: 40,
      isMirror: false,
      savedAt: '2026-01-01T12:00:00.000Z',
    })),
    climbLaterStore.getWriteStamp(),
  );

beforeEach(() => {
  vi.useFakeTimers();
  app.stored.clear();
  Object.assign(app, { tab: 'climbs', offline: false });
  isCountSettled.mockReturnValue(false);
  climbLaterStore.reset();
  fillList(0);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it.each([
  ['with a slow pull', false],
  ['with no signal', true],
])('says nothing %s, asks three times at most, and leaves the launch free', async (_when, offline) => {
  app.offline = offline;
  await launch();
  await passMs(60 * CLIMB_LATER_INTRO_QUIET_MS);
  await goTo('home');
  await goTo('discover');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(isCountSettled).toHaveBeenCalledTimes(3);
  expect(wasLaunchPromptShown('climbLaterIntro')).toBe(false);
  expect(app.stored.size).toBe(0);
});

it('is still owed, and tells them at a launch that knows', async () => {
  await launch();
  await passMs(3 * CLIMB_LATER_INTRO_QUIET_MS);
  // The pull arrives after it gave up. That is for the next launch.
  isCountSettled.mockReturnValue(true);
  fillList(12);
  await goTo('home');
  expect(screen.queryByRole('dialog')).toBeNull();
  await launch();
  await passMs(CLIMB_LATER_INTRO_QUIET_MS);
  expect(screen.getByRole('dialog').textContent).toBe('counted');
});

it('tells a climber whose list is empty for sure about the bookmark', async () => {
  await launch();
  await passMs(CLIMB_LATER_INTRO_QUIET_MS);
  isCountSettled.mockReturnValue(true);
  await passMs(CLIMB_LATER_INTRO_QUIET_MS);
  expect(screen.getByRole('dialog').textContent).toBe('none');
});
