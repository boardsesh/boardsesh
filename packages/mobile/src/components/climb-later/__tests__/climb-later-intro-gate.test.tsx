// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { climbLaterStore } from '@boardsesh/climb-actions';

type SheetProps = {
  visible: boolean;
  accessibilityLabel?: string;
  header?: ReactNode;
  children?: ReactNode;
  onPresented?: () => void;
  onClose?: () => void;
  onDisplaced?: () => void;
  onFullyDismissed?: () => void;
};

// The app around the gate, and the one install it runs on.
const app = vi.hoisted(() => ({
  os: 'ios',
  segments: ['(tabs)', 'climbs'] as string[],
  launchReady: true,
  flagsResolved: true,
  consentSettled: true,
  queueRestored: true,
  sessionId: null as string | null,
  paneClimb: null as object | null,
  offline: false,
  offerEnabled: false,
  offerVerdict: 'none' as 'pending' | 'none' | 'shown',
  sheetVisible: false,
  appState: 'active',
  keyboard: false,
  launchUrl: null as string | null,
  fromNotification: false,
  userId: 'ana' as string | undefined,
  profile: { id: 'ana', createdAt: '2025-01-01T00:00:00Z' } as { id: string; createdAt: string } | undefined,
  dialogOpen: false,
  stored: new Map<string, string>(),
  storageReads: 0,
  countSettled: true,
}));
const track = vi.hoisted(() => vi.fn());
const useProfile = vi.hoisted(() => vi.fn());
const links = vi.hoisted(() => new Set<() => void>());
const sheet = vi.hoisted(() => ({ latest: null as SheetProps | null }));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return app.os;
    },
  },
  AppState: {
    get currentState() {
      return app.appState;
    },
  },
  Keyboard: { isVisible: () => app.keyboard },
  StyleSheet: { create: (styles: object) => styles },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('expo-router', () => ({ useSegments: () => app.segments }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
vi.mock('../../../lib/climb-later/climb-later-count-settled', () => ({
  isClimbLaterCountSettled: () => app.countSettled,
}));
vi.mock('../../../hooks/use-go-to-climb-later-list', () => ({ useGoToClimbLaterList: () => () => {} }));
vi.mock('expo-linking', () => ({
  getInitialURL: async () => app.launchUrl,
  addEventListener: (_event: string, listener: () => void) => {
    links.add(listener);
    return { remove: () => links.delete(listener) };
  },
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => {
      app.storageReads += 1;
      return app.stored.get(key);
    },
    set: (key: string, answer: string) => void app.stored.set(key, answer),
  }),
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/analytics', () => ({ track }));
vi.mock('../../../lib/open-dialogs', () => ({ isAnyDialogOpen: () => app.dialogOpen }));
vi.mock('../../../lib/consent-hooks', () => ({ useConsentSettled: () => app.consentSettled }));
vi.mock('../../../lib/sheet-visibility-store', () => ({
  isAnySheetVisible: () => app.sheetVisible,
  useAnySheetVisible: () => app.sheetVisible,
}));
vi.mock('../../../lib/logbook-import/logbook-import-flag', () => ({
  useLogbookImportOnboardingEnabled: () => app.offerEnabled,
}));
vi.mock('../../../lib/logbook-import/logbook-offer-session', () => ({
  logbookOfferVerdictFor: () => (app.offerEnabled ? app.offerVerdict : 'off'),
  useLogbookOfferVerdict: () => (app.offerEnabled ? app.offerVerdict : 'off'),
}));
vi.mock('../../../lib/onboarding/launch-notification', () => ({
  wasOpenedFromNotification: () => app.fromNotification,
}));
vi.mock('../../../lib/graphql/hooks', () => ({ useProfile }));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: (enabled: boolean) => ({ userId: enabled ? app.userId : undefined, isLoading: false }),
}));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => app.offline }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: app.userId !== undefined }) }));
vi.mock('../../../providers/launch-ready-context', () => ({ useLaunchReady: () => app.launchReady }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useFeatureFlagsResolved: () => app.flagsResolved }));
vi.mock('../../../providers/queue-provider', () => ({
  useQueueRestored: () => app.queueRestored,
  useQueueSessionId: () => ({ sessionId: app.sessionId }),
}));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ playDrawerPaneProps: { openTarget: app.paneClimb } }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: {} }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <p>{children}</p> }));
vi.mock('../use-climb-later-intro-size', () => import('./intro-size-stub'));
vi.mock('../../SheetTopBar', () => import('../../../../test/sheet-top-bar-stub'));
// A sheet that waits to be told: it is up when the phone says so, and gone when its animation has run.
vi.mock('../../ModalSheet', () => ({
  ModalSheet: (props: SheetProps) => {
    sheet.latest = props;
    return props.visible ? (
      <div role="dialog" aria-label={props.accessibilityLabel}>
        {props.header}
        {props.children}
      </div>
    ) : null;
  },
}));

import { CLIMB_LATER_INTRO_QUIET_MS } from '../../../hooks/use-climb-later-intro-turn';
import { CLIMB_LATER_INTRO_ACCOUNTS_BEFORE } from '../../../lib/climb-later/climb-later-intro-rule';
import { resetClimbLaterIntroStateForTests } from '../../../lib/climb-later/climb-later-intro-state';
import { noteLaunchPrompt, resetLaunchPromptsForTests, wasLaunchPromptShown } from '../../../lib/launch-prompts';
import {
  noteFirstBoardPickerShown,
  resetFirstBoardPickerSessionForTests,
} from '../../../lib/onboarding/first-board-picker-session';
import { ClimbLaterIntroGate } from '../ClimbLaterIntroGate';
import { CLIMB_LATER_INTRO_PRESENT_MS } from '../ClimbLaterIntroPrompt';

const FRESH = { ...app };
let view: ReturnType<typeof render>;

const isUp = () => screen.queryByRole('dialog') !== null;
const passMs = (ms: number) => act(async () => await vi.advanceTimersByTimeAsync(ms));
const quietMoment = () => passMs(CLIMB_LATER_INTRO_QUIET_MS);
/** Something changes in the app, and the gate renders with it. */
const change = async (changes: Partial<typeof app>) => {
  Object.assign(app, changes);
  view.rerender(<ClimbLaterIntroGate key="gate" />);
  await passMs(0);
};
/** The app starts: nothing in memory, and on the phone what the last launch left. */
const launch = async () => {
  cleanup();
  resetClimbLaterIntroStateForTests();
  resetLaunchPromptsForTests();
  resetFirstBoardPickerSessionForTests();
  sheet.latest = null;
  view = render(<ClimbLaterIntroGate key="gate" />);
  await passMs(0);
};
const save = (climbUuid: string) => ({
  boardType: 'kilter',
  climbUuid,
  angle: 40,
  isMirror: false,
  savedAt: '2026-01-01T12:00:00.000Z',
});
const fillList = (climbs: number) =>
  climbLaterStore.replaceAll(
    Array.from({ length: climbs }, (_, index) => save(`climb-${index}`)),
    climbLaterStore.getWriteStamp(),
  );
const present = () => act(() => sheet.latest?.onPresented?.());
const dismissed = () => act(() => sheet.latest?.onFullyDismissed?.());
const BEN = { id: 'ben', createdAt: '2025-01-01T00:00:00Z' };
const SHOWN = ['Climb Later Intro Shown', { favorites: 'counted', climbs: 3 }];

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(app, FRESH, { stored: new Map() });
  useProfile.mockReset().mockImplementation(() => ({ data: app.profile }));
  track.mockClear();
  climbLaterStore.reset();
  fillList(3);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('who sees it', () => {
  it('tells an older account, once', async () => {
    await launch();
    expect(isUp()).toBe(false);
    await quietMoment();
    expect(screen.getByRole('dialog', { name: 'Favorites are now Climb later' }).textContent).toContain(
      'All 3 climbs you favorited are on your list.',
    );
    present();
    fireEvent.click(screen.getByText('close'));
    dismissed();
    await passMs(60_000);
    expect(isUp()).toBe(false);
    await launch();
    await passMs(60_000);
    expect(isUp()).toBe(false);
    expect(track.mock.calls).toEqual([SHOWN, ['Climb Later Intro Resolved', { choice: 'closed' }]]);
  });

  it('never tells an account made after the change, on any phone', async () => {
    app.profile = { id: 'ana', createdAt: CLIMB_LATER_INTRO_ACCOUNTS_BEFORE };
    await launch();
    await passMs(60_000);
    expect(isUp()).toBe(false);
  });

  it('waits for the date of the account, and for the right one', async () => {
    app.profile = undefined;
    await launch();
    await passMs(60_000);
    expect(isUp()).toBe(false);
    // The profile of whoever was here before is no answer.
    await change({ profile: BEN });
    await passMs(60_000);
    expect(isUp()).toBe(false);
    await change({ profile: { id: 'ana', createdAt: '2025-01-01T00:00:00Z' } });
    await quietMoment();
    expect(isUp()).toBe(true);
  });

  it('tells a climber who signs in later, and each account on the phone', async () => {
    Object.assign(app, { userId: undefined, profile: undefined });
    await launch();
    await passMs(60_000);
    expect(isUp()).toBe(false);
    await change({ userId: 'ana', profile: FRESH.profile });
    await quietMoment();
    present();
    fireEvent.click(screen.getByText('close'));
    dismissed();
    await change({ userId: 'ben', profile: BEN });
    await quietMoment();
    expect(isUp()).toBe(true);
  });

  it('comes up when the signal goes after the account has loaded', async () => {
    Object.assign(app, { offline: true, offerEnabled: true, offerVerdict: 'pending' });
    await launch();
    await quietMoment();
    expect(isUp()).toBe(true);
  });

  it.each<[string, () => void | Promise<void>]>([
    [
      'has seen it',
      async () => {
        await quietMoment();
        present();
      },
    ],
    ['is too new', () => change({ profile: { id: 'ana', createdAt: CLIMB_LATER_INTRO_ACCOUNTS_BEFORE } })],
  ])('costs a launch of an account that %s one read, and no question to the server', async (_what, settle) => {
    await launch();
    await settle();
    app.storageReads = 0;
    useProfile.mockClear();
    await launch();
    await passMs(60_000);
    expect(useProfile).not.toHaveBeenCalled();
    expect(links.size).toBe(0);
    // React reads a subscribed value again to see that it held: never on a timer.
    expect(app.storageReads).toBeLessThanOrEqual(3);
  });

  it('stays out of the browser app', async () => {
    app.os = 'web';
    await launch();
    await passMs(60_000);
    expect(isUp()).toBe(false);
    expect(app.stored.size).toBe(0);
  });
});

describe('its turn', () => {
  it.each<[string, Partial<typeof app>, Partial<typeof app>]>([
    ['the launch', { launchReady: false }, { launchReady: true }],
    ['the flags', { flagsResolved: false }, { flagsResolved: true }],
    ['the privacy question', { consentSettled: false }, { consentSettled: true }],
    ['the last queue', { queueRestored: false }, { queueRestored: true }],
    ['the logbook offer', { offerEnabled: true, offerVerdict: 'pending' }, { offerVerdict: 'none' }],
    ['the player', { segments: ['play'] }, { segments: ['(tabs)', 'climbs'] }],
    ['the player beside the tabs', { paneClimb: {} }, { paneClimb: null }],
    ['a video', { segments: ['video'] }, { segments: ['(tabs)', 'home'] }],
    ['a session', { sessionId: 'session-1' }, { sessionId: null }],
    ['a session being put together', { segments: ['(tabs)', 'record'] }, { segments: ['(tabs)', 'climbs'] }],
    ['a page inside a tab', { segments: ['(tabs)', 'discover', 'all'] }, { segments: ['(tabs)', 'discover'] }],
    ['another sheet', { sheetVisible: true }, { sheetVisible: false }],
    ['a dialog', { dialogOpen: true }, { dialogOpen: false }],
    ['the keyboard', { keyboard: true }, { keyboard: false }],
    ['the app in the background', { appState: 'background' }, { appState: 'active' }],
  ])('waits for %s', async (_what, busy, free) => {
    Object.assign(app, busy);
    await launch();
    await passMs(60_000);
    expect(isUp()).toBe(false);
    await change(free);
    await quietMoment();
    expect(isUp()).toBe(true);
  });

  it('starts its wait again when the climber moves on', async () => {
    await launch();
    await passMs(CLIMB_LATER_INTRO_QUIET_MS - 100);
    await change({ segments: ['(tabs)', 'home'] });
    await passMs(CLIMB_LATER_INTRO_QUIET_MS - 100);
    expect(isUp()).toBe(false);
    await passMs(100);
    expect(isUp()).toBe(true);
  });

  it('starts its wait again when a sheet has closed', async () => {
    app.sheetVisible = true;
    await launch();
    await passMs(CLIMB_LATER_INTRO_QUIET_MS - 100);
    await change({ sheetVisible: false });
    await passMs(CLIMB_LATER_INTRO_QUIET_MS - 100);
    expect(isUp()).toBe(false);
    await passMs(100);
    expect(isUp()).toBe(true);
  });

  it('tells the other prompts that it has had this launch', async () => {
    await launch();
    expect(wasLaunchPromptShown('climbLaterIntro')).toBe(false);
    await quietMoment();
    present();
    expect(wasLaunchPromptShown('climbLaterIntro')).toBe(true);
  });

  it.each<[string, () => void]>([
    ['a link opened the app', () => (app.launchUrl = 'https://www.boardsesh.com/b/garage')],
    ['a notification opened the app', () => (app.fromNotification = true)],
    ['the logbook offer opened', () => Object.assign(app, { offerEnabled: true, offerVerdict: 'shown' })],
  ])('leaves the launch alone when %s', async (_why, happen) => {
    happen();
    await launch();
    await passMs(60_000);
    expect(isUp()).toBe(false);
  });

  it.each<[string, () => void | Promise<void>]>([
    ['the first-board picker', noteFirstBoardPickerShown],
    ['the invitation sheet', () => noteLaunchPrompt('referral')],
    ['the privacy question', () => change({ segments: ['privacy-consent'] })],
    ['the import invite', () => change({ segments: ['moonboard-import'] })],
    ['a link that arrived while the app ran', () => links.forEach((arrive) => arrive())],
  ])('leaves the launch alone after %s, and takes the next one', async (_what, happen) => {
    await launch();
    await happen();
    await change({ segments: ['(tabs)', 'climbs'] });
    await passMs(60_000);
    expect(isUp()).toBe(false);
    await launch();
    await quietMoment();
    expect(isUp()).toBe(true);
  });
});

describe('what it says', () => {
  it('says what Liked Climbs is now, and leaves privacy out to stay short', async () => {
    await launch();
    await quietMoment();
    const text = screen.getByRole('dialog').textContent;
    expect(text).toContain('Liked Climbs now shows the climbs you gave five stars.');
    expect(text).not.toContain('Only you');
  });

  it.each([
    ['loading', () => climbLaterStore.reset()],
    ['still being brought up to date', () => (app.countSettled = false)],
  ])('waits a moment for the number of a list that is %s, then goes without it', async (_what, hold) => {
    hold();
    await launch();
    await quietMoment();
    expect(isUp()).toBe(false);
    await passMs(2 * CLIMB_LATER_INTRO_QUIET_MS);
    expect(screen.getByRole('dialog').textContent).toContain('Every climb you favorited is on your list.');
    present();
    expect(track.mock.calls).toEqual([['Climb Later Intro Shown', { favorites: 'unknown', climbs: null }]]);
  });

  it('says nothing of favorites to a climber with none', async () => {
    fillList(0);
    await launch();
    await quietMoment();
    const text = screen.getByRole('dialog', { name: 'The heart is now a bookmark' }).textContent;
    expect(text).not.toMatch(/favorite|\d/i);
    expect(text).toContain('Liked Climbs now shows the climbs you gave five stars.');
    expect(text).toContain('Only you can see your list.');
  });

  it('keeps its words while it is up', async () => {
    await launch();
    await quietMoment();
    act(() => fillList(9));
    expect(screen.getByRole('dialog').textContent).toContain('All 3 climbs');
  });

  it('leaves a server without Climb later alone', async () => {
    climbLaterStore.reset();
    climbLaterStore.markUnsupported();
    await launch();
    await passMs(60_000);
    expect(isUp()).toBe(false);
  });
});

describe('being seen', () => {
  it('is still owed when the app closes before the sheet is on screen', async () => {
    await launch();
    await quietMoment();
    expect(isUp()).toBe(true);
    await launch();
    await quietMoment();
    expect(isUp()).toBe(true);
    expect(track).not.toHaveBeenCalled();
  });

  it('counts from the moment it is on screen, however the app ends', async () => {
    await launch();
    await quietMoment();
    present();
    present();
    await launch();
    await passMs(60_000);
    expect(isUp()).toBe(false);
    expect(track.mock.calls[0]).toEqual(SHOWN);
    expect(track.mock.calls.filter(([name]) => name === SHOWN[0])).toHaveLength(1);
  });

  it('tries twice when the phone never puts the sheet up, and then waits for the next launch', async () => {
    await launch();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await quietMoment();
      expect(isUp()).toBe(true);
      await passMs(CLIMB_LATER_INTRO_PRESENT_MS);
      dismissed();
      await passMs(0);
    }
    // Not after a change of tabs either, which starts every wait again.
    await change({ segments: ['(tabs)', 'home'] });
    await passMs(60_000);
    expect(isUp()).toBe(false);
    expect(track).not.toHaveBeenCalled();
    await launch();
    await quietMoment();
    expect(isUp()).toBe(true);
  });

  it('comes back when another sheet takes its place before it was on screen', async () => {
    await launch();
    await quietMoment();
    act(() => sheet.latest?.onDisplaced?.());
    expect(isUp()).toBe(false);
    expect(track).not.toHaveBeenCalled();
    await passMs(0);
    await quietMoment();
    expect(isUp()).toBe(true);
  });

  it('is over when another sheet takes its place after that, or the climber signs out', async () => {
    await launch();
    await quietMoment();
    present();
    act(() => sheet.latest?.onDisplaced?.());
    await passMs(60_000);
    expect(isUp()).toBe(false);
    expect(track.mock.calls).toEqual([SHOWN, ['Climb Later Intro Resolved', { choice: 'replaced' }]]);

    await change({ userId: 'ben', profile: BEN });
    await quietMoment();
    present();
    await change({ userId: undefined });
    expect(track).toHaveBeenCalledTimes(4);
    expect(track).toHaveBeenLastCalledWith('Climb Later Intro Resolved', { choice: 'replaced' });
  });
});
