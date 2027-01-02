// @vitest-environment jsdom
// Climb later from a row on the Wall display: the real layout, the real session
// row, its real menu and the real store. iOS draws a toast behind this screen,
// and none of its pages say so to the menu.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, useState, type ReactNode } from 'react';
import { climbLaterStore } from '@boardsesh/climb-actions';
import type { SessionDetailTick } from '@boardsesh/shared-schema';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  showToast: vi.fn(),
  announce: vi.fn(),
  tell: vi.fn(async () => {}),
  /** The app's stack, bottom first. */
  stack: ['(tabs)', 'wall-display'],
  /** What the display's own stack shows. */
  page: null as ReactNode,
}));

vi.mock('expo-router', () => {
  const Stack = () => createElement('main', null, mocks.page);
  Stack.Screen = () => null;
  const navigationRef = {
    isReady: () => true,
    getCurrentRoute: () => ({ name: 'session/[sessionId]' }),
    getRootState: () => ({
      key: 'app',
      index: mocks.stack.length - 1,
      routes: mocks.stack.map((name) => ({ name })),
    }),
  };
  const router = { push: vi.fn(), dismissTo: vi.fn() };
  return { Stack, useRouter: () => router, useNavigationContainerRef: () => navigationRef };
});
vi.mock('react-native', () => ({
  // Android here only for its plain colour values.
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 1024, fontScale: 1 }),
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('react-native-gesture-handler', () => ({
  useTapGesture: () => ({}),
  GestureDetector: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children }: { children?: ReactNode }) => createElement('div', null, children) },
  runOnJS: <Callback,>(callback: Callback) => callback,
  useSharedValue: (value: number) => ({ value }),
  useAnimatedStyle: () => ({}),
  withSpring: (value: number) => value,
}));
const translation = { t: (key: string) => key, i18n: { language: 'en-US' } };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));

// The layout, as in wall-display-layout.test.tsx.
vi.mock('../../../src/components/launch-update/hold-until-launch-ready', () => ({
  holdUntilLaunchReady: <Props extends object>(Component: (props: Props) => ReactNode) => Component,
}));
vi.mock('../../../src/hooks/use-stack-screen-options', () => ({ useStackScreenOptions: () => ({}) }));
vi.mock('../../../src/components/ble/DevicePickerSheetHost', () => ({ DevicePickerSheetHost: () => null }));
vi.mock('../../../src/components/highlight-share/HighlightShareHost', () => ({ HighlightShareHost: () => null }));
vi.mock('../../../src/providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { background: '#000' }, actionColors: {}, brandColors: {} }),
}));

// What the session row draws. What it gives its menu is its own.
vi.mock('../../../src/components/session/climbs/SessionClimbRowView', () => ({
  SessionClimbRowView: ({
    renderPress,
    bookmark,
  }: {
    renderPress: (label: string, children: ReactNode) => ReactNode;
    bookmark?: ReactNode;
  }) => createElement('div', null, renderPress('row', null), bookmark),
}));
vi.mock('../../../src/components/session/climbs/ClimbRowLayout', () => ({ climbRowBody: {} }));
vi.mock('../../../src/components/session/climbs/ClimbRowGrade', () => ({ LiveClimbRowGrade: () => null }));
vi.mock('../../../src/components/session/climbs/ClimbRowStills', () => ({ ClimbRowStills: () => null }));
vi.mock('../../../src/components/Icon', () => ({ Icon: () => null }));
vi.mock('../../../src/components/PressableSurface', () => ({
  PressableSurface: ({ onPress, testID }: { onPress: () => void; testID?: string }) =>
    createElement('button', { onClick: onPress, 'data-testid': testID }),
}));
vi.mock('../../../src/components/ClimbListItemContent', () => ({ ClimbListItemContent: () => null }));
vi.mock('../../../src/components/PressableAvatar', () => ({ PressableAvatar: () => null }));
vi.mock('../../../src/components/you/profile-chart-colors', () => ({ gradeBadgeColor: () => '#000' }));
vi.mock('../../../src/hooks/use-display-grade', () => ({ useBoardseshGradesActive: () => false }));
vi.mock('../../../src/hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (grade: string) => grade, formatGradeByDifficultyId: () => null }),
}));
vi.mock('../../../src/hooks/use-reduce-motion', () => ({ useReduceMotion: () => true }));
vi.mock('../../../src/theme/animations', () => ({ springs: { snappy: {} } }));
vi.mock('../../../src/providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({
    // Adds nothing to what the row gives it, as the real one.
    getClimbActions: (climb: unknown, boardConfig: unknown, options?: object) => ({ climb, boardConfig, ...options }),
    boardConfig: null,
  }),
  boardConfigsMatch: () => false,
}));

// The menu's platform I/O, as in climb-menus-provider-commands.test.tsx.
vi.mock('../../../src/components/AppMenu', () => ({
  AppMenu: (props: { actions: { label: string }[]; children?: ReactNode; onSelectIndex: (index: number) => void }) =>
    createElement(
      'div',
      null,
      props.children,
      props.actions.map((action, index) =>
        createElement('button', { key: action.label, onClick: () => props.onSelectIndex(index) }, action.label),
      ),
    ),
}));
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const original = await importOriginal<typeof import('@tanstack/react-query')>();
  const client = new original.QueryClient();
  return { ...original, useQueryClient: () => client };
});
vi.mock('../../../src/db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../src/lib/privacy/privacy-cache', () => ({ getCredentialGeneration: () => 0 }));
vi.mock('../../../src/hooks/use-privacy-scoped-state', () => ({ usePrivacyScopedState: useState }));
vi.mock('../../../src/hooks/use-share-climb', () => ({ useShareClimb: () => vi.fn() }));
vi.mock('../../../src/lib/error-reporting', () => ({ reportHandledError: vi.fn() }));
vi.mock('../../../src/components/play-drawer/use-climb-change-lights', () => ({ isDrivingWall: () => false }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'queue-uuid' }));
vi.mock('expo-web-browser', () => ({ openBrowserAsync: vi.fn() }));
vi.mock('../../../src/lib/spray/use-spray-wall-archive', () => ({ useSprayWallIsArchived: () => false }));
vi.mock('../../../src/providers/feature-flags-provider', () => ({
  useClimbModerationEnabled: () => false,
  useFeatureFlag: () => undefined,
}));
vi.mock('../../../src/providers/queue-provider', () => ({
  useQueueActions: () => ({ findReplayFromHereItem: () => null }),
  useQueueData: () => ({ queue: [], currentClimbQueueItem: null }),
  useQueueSessionId: () => ({ sessionId: null }),
  useActiveClimbUuid: () => null,
  useIsSharedSession: () => false,
}));
vi.mock('../../../src/lib/climb-to-queue-item', () => ({ climbToQueueItem: vi.fn() }));
vi.mock('../../../src/lib/sentry', () => ({ captureToSentry: vi.fn() }));
vi.mock('../../../src/components/video-post/video-posting', () => ({ useVideoPosting: () => null }));
vi.mock('../../../src/components/climb-actions/use-delete-climb-action', () => ({
  useDeleteClimbAction: () => vi.fn(),
}));

// Where a tap goes, and what it can say.
vi.mock('../../../src/hooks/favorite-offline-writes', () => ({}));
vi.mock('../../../src/hooks/use-offline-mutations', () => ({ scheduleDrain: vi.fn() }));
vi.mock('../../../src/offline/offline-write-transport', () => ({ offlineWriteFetch: vi.fn() }));
vi.mock('../../../src/lib/graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
vi.mock('../../../src/lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../src/lib/announce-queued', () => ({ announceQueued: mocks.announce }));
vi.mock('../../../src/lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../src/hooks/use-tell', () => ({ useTell: () => mocks.tell }));
vi.mock('../../../src/providers/toast-provider', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));

import WallDisplayLayout from '../_layout';
import { ClimbMenusProvider } from '../../../src/components/climb-actions/ClimbActionsMenu';
import { climbEntryOf } from '../../../src/components/session/climbs/session-climb-entries';
import { SessionClimbRow } from '../../../src/components/session/climbs/SessionClimbRow';
import { resetBookmarkToastsForTests } from '../../../src/lib/climb-later/bookmark-toasts';
import { startClimbLaterSession } from '../../../src/lib/climb-later/climb-later-session';

const tick = {
  uuid: 'tick-1',
  userId: 'someone',
  climbUuid: 'climb-1',
  climbName: 'Crimp Line',
  boardType: 'kilter',
  layoutId: 1,
  angle: 40,
  status: 'send',
  attemptCount: 1,
  isMirror: false,
  frames: 'p1r12',
  climbedAt: '2026-06-15T10:00:00.000Z',
} as SessionDetailTick;
const entry = climbEntryOf([tick], false) as NonNullable<ReturnType<typeof climbEntryOf>>;
const videoActions = { onOpenVideo: vi.fn(), onOpenLink: vi.fn(), onPosterError: vi.fn() };
const row = (
  <ClimbMenusProvider currentUserId="viewer" isAuthenticated>
    <SessionClimbRow
      entry={entry}
      set={null}
      isVariant={false}
      logsByClimb={new Map()}
      participantById={null}
      stillsByTick={new Map()}
      videoActions={videoActions}
      onOpenClimb={vi.fn()}
    />
  </ClimbMenusProvider>
);
const save = () => fireEvent.click(screen.getByText('common:climbLater.save'));

let end: () => void;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.request.mockResolvedValue({});
  mocks.stack = ['(tabs)', 'wall-display'];
  mocks.page = row;
  resetBookmarkToastsForTests(null);
  end = startClimbLaterSession({ userId: 'viewer', queryClient: new QueryClient(), offlineEnabled: () => false });
  climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp());
});
afterEach(() => {
  cleanup();
  end();
});

it('saves from a session on the Wall display with a spoken line and no toast behind it', async () => {
  render(<WallDisplayLayout />);
  save();
  await waitFor(() => expect(mocks.announce).toHaveBeenCalledExactlyOnceWith('climbLater.savedTo'));
  expect(climbLaterStore.getSave({ boardType: 'kilter', climbUuid: 'climb-1' })).toMatchObject({ angle: 40 });
  // So See list, which would close the display, is not offered either.
  expect(mocks.showToast).not.toHaveBeenCalled();
});

it('says a lost save in a dialog there', async () => {
  mocks.request.mockRejectedValue(new Error('offline'));
  render(<WallDisplayLayout />);
  save();
  await waitFor(() => expect(mocks.tell).toHaveBeenCalledExactlyOnceWith('climbLater.errors.failed', 'Crimp Line'));
  expect(mocks.showToast).not.toHaveBeenCalled();
});

it('answers the same row in a tab with a toast', async () => {
  mocks.stack = ['(tabs)'];
  render(row);
  save();
  await waitFor(() => expect(mocks.showToast).toHaveBeenCalledOnce());
  expect(mocks.showToast.mock.lastCall?.[3]).toMatchObject({ label: 'climbLater.seeList' });
  expect(mocks.announce).not.toHaveBeenCalled();
});

it('keeps the bookmark quiet there too, and its first three toasts for later', async () => {
  const bookmark = () => screen.getByTestId('climb-later-bookmark');
  const { unmount } = render(<WallDisplayLayout />);
  for (let tap = 0; tap < 4; tap += 1) {
    fireEvent.click(bookmark());
    expect(mocks.announce).toHaveBeenLastCalledWith(tap % 2 ? 'climbLater.removedFrom' : 'climbLater.savedTo');
  }
  expect(mocks.announce).toHaveBeenCalledTimes(4);
  expect(mocks.showToast).not.toHaveBeenCalled();
  unmount();

  mocks.stack = ['(tabs)'];
  render(row);
  for (let tap = 0; tap < 6; tap += 1) {
    fireEvent.click(bookmark());
  }
  // Three saves, each with its toast, and each taken off while that toast was up.
  expect(mocks.showToast.mock.calls.map(([words]) => words as string)).toEqual(
    Array(3).fill(['climbLater.savedTo', 'climbLater.removedFrom']).flat(),
  );
});
