// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CardActionRowProps } from '../../../CardActionRow';
import type { LiveCardModel } from '../../../live-sessions/live-session-model';
import { liveSession } from '../../__tests__/crew-rings-fixture';

const KILTER = {
  uuid: 'board-1',
  name: 'Kilter 12×12',
  boardType: 'kilter',
  gymName: 'Blochaus',
  sizeId: 10,
  // The server sends none: the app has the sizes itself.
  sizeName: null,
  angle: 40,
};
const HOME_WALL = { ...KILTER, uuid: 'board-2', name: "Marco's wall", gymName: null, sizeId: 17, angle: 35 };

type ViewStubProps = {
  children?: ReactNode;
  testID?: string;
  accessibilityLabel?: string;
  style?: { height?: number };
  onLayout?: (event: { nativeEvent: { layout: { height: number; width: number } } }) => void;
};

const phone = vi.hoisted(() => ({
  layOut: (_height: number): void => {},
  homeBoard: null as object | null,
  myBoards: [] as object[],
  bind: 'saves' as 'saves' | 'is refused' | 'throws',
  isResolving: false,
  activeBoard: null as object | null,
  isBoardError: false,
  sessionId: null as string | null,
  liveStats: null as { sessionId: string; totalSends: number } | null,
  sessionUsers: [] as { id: string; userId: string | null; username: string; connectionState?: string }[],
  summarySends: undefined as number | undefined,
  isOffline: false,
  liveSessions: undefined as LiveCardModel[] | undefined,
  asksLive: vi.fn(),
}));
const textStyles = vi.hoisted(() => ({
  subheadline: { fontSize: 15 },
  footnote: { fontSize: 13 },
  caption1: { fontSize: 12 },
}));
const taps = vi.hoisted(() => ({
  navigate: vi.fn(),
  push: vi.fn(),
  activate: vi.fn(),
  track: vi.fn(),
  refetch: vi.fn(),
  haptic: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('expo-router', () => ({ useRouter: () => ({ navigate: taps.navigate, push: taps.push }) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${Object.values(options).join(',')}` : key,
  }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: () => undefined },
  useWindowDimensions: () => ({ width: 402, fontScale: 1 }),
  View: ({ onLayout, ...props }: ViewStubProps) => {
    if (onLayout) {
      // The tiles' own box draws first. The grid in it measures its width alone.
      const layOutOthers = phone.layOut;
      phone.layOut = (height) => {
        layOutOthers(height);
        onLayout({ nativeEvent: { layout: { height, width: 402 } } });
      };
    }
    return createElement(
      'div',
      { 'data-testid': props.testID, 'aria-label': props.accessibilityLabel, 'data-height': props.style?.height },
      props.children,
    );
  },
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { live: 'amber', primaryFill: '#5B22F2' }, textStyles }),
}));
vi.mock('../../../../providers/queue-provider', () => ({
  useQueueSessionControls: () => ({ sessionId: phone.sessionId, participantId: 'my-seat' }),
  useQueueSessionId: () => ({ sessionId: phone.sessionId }),
  useQueueLiveStats: () => ({ liveStats: phone.liveStats, sessionUsers: phone.sessionUsers }),
}));
vi.mock('../../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: taps.toast }) }));
vi.mock('../../../../lib/error-reporting', () => ({ reportError: vi.fn() }));
vi.mock('../../../../lib/graphql/hooks', () => ({
  useSessionSummary: (sessionId: string | null) => ({
    data: sessionId && phone.summarySends !== undefined ? { totalSends: phone.summarySends } : undefined,
  }),
}));
vi.mock('../../../../lib/graphql/hooks/use-home-board', () => ({
  useHomeBoard: () => ({ board: phone.homeBoard, boards: phone.myBoards, isResolving: phone.isResolving }),
}));
// The real shortcut hook runs on these, so the routes below are the ones the app opens.
vi.mock('../../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({
    data: phone.isBoardError ? undefined : phone.activeBoard,
    isSuccess: !phone.isBoardError,
    isError: phone.isBoardError,
    refetch: taps.refetch,
  }),
}));
vi.mock('../../../../hooks/use-board-visibility', () => ({ useIsBoardConfigVisible: () => () => true }));
vi.mock('../../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'me' }) }));
vi.mock('../../../../lib/boards/use-activate-board', () => ({
  // As the real one: `onBound` only for a board that was saved, and a failed write re-raised.
  useActivateBoard: (options: { navigate: () => void; onBound: () => Promise<void> }) => async (board: unknown) => {
    taps.activate(board);
    if (phone.bind === 'throws') {
      throw new Error('disk full');
    }
    if (phone.bind === 'saves') {
      await options.onBound();
      options.navigate();
    }
  },
}));
vi.mock('../../../../hooks/use-is-offline', () => ({ useIsOffline: () => phone.isOffline }));
vi.mock('../../../../lib/graphql/hooks/use-live-sessions', () => ({
  useFollowedLiveSessions: (enabled: boolean) => {
    phone.asksLive(enabled);
    return { data: phone.liveSessions };
  },
}));
vi.mock('../../../../lib/routing/scoped-navigation', () => ({
  useScopedRouter: () => ({ navigate: taps.navigate, push: taps.push }),
}));
vi.mock('../../../../lib/analytics', () => ({ track: taps.track }));
vi.mock('../../../../lib/haptics', () => ({ hapticLight: taps.haptic }));
vi.mock('../../../Card', () => ({
  Card: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('react-native-mmkv', () => ({ createMMKV: () => new Map() }));
vi.mock('../../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('p', null, children),
}));
vi.mock('../../../PressableSurface', () => ({
  PressableSurface: (props: {
    children?: ReactNode;
    onPress: () => void;
    accessibilityLabel: string;
    accessibilityHint: string;
    testID: string;
  }) =>
    createElement(
      'button',
      {
        onClick: props.onPress,
        'aria-label': props.accessibilityLabel,
        'aria-description': props.accessibilityHint,
        'data-testid': props.testID,
      },
      props.children,
    ),
}));
vi.mock('../../../CardActionRow', () => ({
  CardActionRow: ({ primary, secondary }: CardActionRowProps) =>
    [primary, secondary].map((action) =>
      action
        ? createElement(
            'button',
            { key: action.title, onClick: action.onPress, 'data-testid': action.testID },
            action.title,
          )
        : null,
    ),
}));

const { HomeClimbTiles: Tiles } = await import('../HomeClimbTiles');
const HomeClimbTiles = ({ crewIsAsked = true }: { crewIsAsked?: boolean }) => createElement(Tiles, { crewIsAsked });

const buttons = () => screen.getAllByRole('button').map((button) => button.getAttribute('data-testid'));
const label = (testId: string) => screen.getByTestId(testId).getAttribute('aria-label');
const tap = (testId: string) => act(async () => void fireEvent.click(screen.getByTestId(testId)));

function on(board: object | null) {
  phone.homeBoard = board;
  phone.activeBoard = board;
}

beforeEach(() => {
  phone.layOut = () => {};
  on(KILTER);
  phone.myBoards = [];
  phone.bind = 'saves';
  phone.isResolving = false;
  phone.isBoardError = false;
  phone.sessionId = null;
  phone.liveStats = null;
  phone.sessionUsers = [];
  phone.summarySends = undefined;
  phone.isOffline = false;
  phone.liveSessions = undefined;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('on a board', () => {
  it('has Climb and Session, in words a screen reader can act on', () => {
    render(createElement(HomeClimbTiles));
    expect(buttons()).toEqual(['home-board-climb', 'home-board-start-session']);
    expect(screen.getByTestId('home-board-climb').textContent).toBe('mobile.home.boardCard.climb');
    expect(screen.getByTestId('home-board-start-session').textContent).toBe('mobile.session.recordTab');
    expect(label('home-board-start-session')).toBe('mobile.home.boardCard.startWithCrew');
    expect(screen.queryByTestId('home-board-live-dot')).toBeNull();
  });

  it('Climb opens the climb list of the board in the bar, without picking it again', async () => {
    render(createElement(HomeClimbTiles));
    await tap('home-board-climb');
    expect(taps.navigate.mock.calls).toEqual([['/(tabs)/climbs']]);
    expect(taps.activate).not.toHaveBeenCalled();
    expect(taps.track.mock.calls).toEqual([['Home Climb Tapped', { board_name: 'kilter', has_session: false }]]);
  });

  it.each([
    ['home-board-climb', '/(tabs)/climbs'],
    ['home-board-start-session', '/(tabs)/record'],
  ])('%s picks a board Home worked out by itself first, once, so the next screen has it', async (button, route) => {
    phone.activeBoard = null;
    render(createElement(HomeClimbTiles));
    await act(async () => {
      fireEvent.click(screen.getByTestId(button));
      fireEvent.click(screen.getByTestId(button));
    });
    expect(taps.activate.mock.calls).toEqual([[KILTER]]);
    expect(taps.navigate.mock.calls).toEqual([[route]]);
    expect(taps.toast).not.toHaveBeenCalled();
  });

  it.each(['is refused', 'throws'] as const)('stays, says so and counts nothing when the pick %s', async (bind) => {
    phone.activeBoard = null;
    phone.bind = bind;
    render(createElement(HomeClimbTiles));
    await tap('home-board-climb');
    expect(taps.toast.mock.calls).toEqual([['mobile.boardSwitchError', 'error']]);
    expect(taps.navigate).not.toHaveBeenCalled();
    expect(taps.track).not.toHaveBeenCalled();
    // The next tap can try again.
    phone.bind = 'saves';
    await tap('home-board-climb');
    expect(taps.navigate).toHaveBeenCalledOnce();
  });

  it('buzzes once per tap', async () => {
    render(createElement(HomeClimbTiles));
    await tap('home-board-climb');
    expect(taps.haptic).toHaveBeenCalledOnce();
    await tap('home-board-start-session');
    expect(taps.haptic).toHaveBeenCalledTimes(2);
  });

  it('starts a session on the Session tab', async () => {
    render(createElement(HomeClimbTiles));
    await tap('home-board-start-session');
    expect(taps.navigate.mock.calls).toEqual([['/(tabs)/record']]);
    expect(taps.track.mock.calls).toEqual([
      ['Start Session Prompt Tapped', { surface: 'home_board_card', variant: 'home_board_card' }],
      ['Home Section Tapped', { section: 'jumpBackIn', target: 'start' }],
    ]);
  });
});

describe('climbers on this board', () => {
  const here = (id: string, count: number, changes: Partial<LiveCardModel> = {}) =>
    liveSession(id, ['maya'], {
      boardUuid: 'board-1',
      participantCount: count,
      reasons: ['FOLLOWED_BOARD'],
      ...changes,
    });
  const dot = () => screen.queryByTestId('home-board-live-dot');
  const tile = () => screen.getByTestId('home-board-start-session');

  it('counts them over its sessions on the Session tile, and asks for nothing itself', () => {
    phone.liveSessions = [
      here('small', 1),
      here('big', 3),
      here('quiet', 0),
      here('other', 5, { boardUuid: 'board-2' }),
    ];
    render(createElement(HomeClimbTiles));
    expect(buttons()).toEqual(['home-board-climb', 'home-board-start-session']);
    expect(tile().textContent).toBe('mobile.session.recordTabmobile.home.boardCard.climbingHereShort:4');
    expect(label('home-board-start-session')).toBe(
      'mobile.home.boardCard.startWithCrew, mobile.home.boardCard.climbingHere:4',
    );
    expect(dot()).toBeTruthy();
    expect(phone.asksLive.mock.calls.every(([enabled]) => enabled === false)).toBe(true);
  });

  it('never joins them: a tap starts a session of your own, as with nobody here', async () => {
    phone.activeBoard = null;
    phone.liveSessions = [here('big', 3)];
    render(createElement(HomeClimbTiles));
    await tap('home-board-start-session');
    expect(taps.activate.mock.calls).toEqual([[KILTER]]);
    expect(taps.navigate.mock.calls).toEqual([['/(tabs)/record']]);
    expect(taps.push).not.toHaveBeenCalled();
    expect(taps.track.mock.calls).toEqual([
      ['Start Session Prompt Tapped', { surface: 'home_board_card', variant: 'home_board_card' }],
      ['Home Section Tapped', { section: 'jumpBackIn', target: 'start' }],
    ]);
  });

  it.each([
    ['nobody is there', () => (phone.liveSessions = [here('quiet', 0)])],
    ['they are in a session on this phone', () => (phone.sessionId = 'session-1')],
    ['they are in it on another phone', () => (phone.liveSessions = [here('mine', 2, { viewerIsMember: true })])],
    ['there is no signal', () => (phone.isOffline = true)],
  ])('says nothing when %s', (_why, change) => {
    phone.liveSessions = [here('big', 3)];
    change();
    render(createElement(HomeClimbTiles));
    expect(screen.queryByText(/climbingHere/)).toBeNull();
  });

  it('says nothing while the crew rings are off, as nobody keeps the answer fresh', () => {
    phone.liveSessions = [here('big', 3)];
    render(createElement(HomeClimbTiles, { crewIsAsked: false }));
    expect(screen.queryByText(/climbingHere/)).toBeNull();
  });
});

describe('with a session running', () => {
  beforeEach(() => {
    phone.sessionId = 'session-1';
  });

  it('says so in words, with the live send count and the other climber', () => {
    phone.summarySends = 3;
    phone.liveStats = { sessionId: 'session-1', totalSends: 14 };
    phone.sessionUsers = [
      { id: 'my-seat', userId: null, username: 'Marco' },
      { id: 'old-seat', userId: null, username: 'Marco', connectionState: 'RECONNECTING' },
      { id: 'b', userId: 'alex', username: 'Alex R' },
      { id: 'c', userId: 'alex', username: 'Alex R' },
    ];
    render(createElement(HomeClimbTiles));
    expect(screen.getByTestId('home-board-live-dot')).toBeTruthy();
    expect(screen.getByTestId('home-board-open-session').textContent).toBe(
      'mobile.home.sections.session.openmobile.home.sections.session.lastWorkoutSends:14 · mobile.home.boardCard.withClimber:Alex R',
    );
    expect(label('home-board-open-session')).toBe(
      'mobile.home.sections.session.open, mobile.home.sections.session.running, mobile.home.sections.session.lastWorkoutSends:14, mobile.home.boardCard.withClimber:Alex R',
    );
  });

  it('falls back to the saved count, never to another session’s, and names nobody in a bigger crew', () => {
    phone.summarySends = 3;
    phone.liveStats = { sessionId: 'session-0', totalSends: 14 };
    phone.sessionUsers = ['me', 'alex', 'priya'].map((userId) => ({ id: userId, userId, username: userId }));
    render(createElement(HomeClimbTiles));
    expect(label('home-board-open-session')).toMatch(/lastWorkoutSends:3$/);
  });

  it('never names the climber themselves', () => {
    phone.sessionUsers = [{ id: 'my-seat', userId: null, username: 'Marco' }];
    render(createElement(HomeClimbTiles));
    expect(label('home-board-open-session')).not.toContain('withClimber');
  });

  it.each([undefined, 0])('says Live while there is no send to count: %s', (sends) => {
    phone.summarySends = sends;
    render(createElement(HomeClimbTiles));
    expect(screen.getByTestId('home-board-open-session').textContent).toBe(
      'mobile.home.sections.session.openmobile.liveSessions.live',
    );
  });

  it('Open session goes to the running session', async () => {
    render(createElement(HomeClimbTiles));
    await tap('home-board-open-session');
    expect(taps.navigate.mock.calls).toEqual([['/(tabs)/record']]);
    expect(taps.track.mock.calls).toEqual([['Home Section Tapped', { section: 'jumpBackIn', target: 'open' }]]);
  });

  it('Keep climbing goes back to the climbs, and Start is gone', async () => {
    render(createElement(HomeClimbTiles));
    expect(screen.getByTestId('home-board-climb').textContent).toBe('mobile.home.boardCard.keepClimbing');
    expect(buttons()).toEqual(['home-board-climb', 'home-board-open-session']);
    await tap('home-board-climb');
    expect(taps.navigate.mock.calls).toEqual([['/(tabs)/climbs']]);
    expect(taps.track.mock.calls).toEqual([['Home Climb Tapped', { board_name: 'kilter', has_session: true }]]);
  });
});

describe('without a board', () => {
  beforeEach(() => on(null));

  it('offers Find your board, and the first pick goes on to Climbs', async () => {
    render(createElement(HomeClimbTiles));
    expect(buttons()).toEqual(['home-board-find']);
    await tap('home-board-find');
    expect(taps.push.mock.calls).toEqual([[{ pathname: '/boards', params: { returnTo: '/(tabs)/climbs' } }]]);
  });

  it('offers nothing while the board is still being worked out', () => {
    phone.isResolving = true;
    render(createElement(HomeClimbTiles));
    expect(screen.getByTestId('home-board-loading')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps the place as tall as the tiles were last time, without the climbers who were there', () => {
    const show = () => {
      cleanup();
      phone.layOut = () => {};
      render(createElement(HomeClimbTiles));
    };
    const placeHeight = () => {
      phone.homeBoard = null;
      phone.isResolving = true;
      show();
      return screen.getByTestId('home-board-loading').getAttribute('data-height');
    };
    expect(placeHeight()).toBe('56');
    act(() => phone.layOut(999));
    phone.homeBoard = KILTER;
    show();
    act(() => phone.layOut(74));
    phone.liveSessions = [liveSession('big', ['kim'], { boardUuid: 'board-1' })];
    show();
    act(() => phone.layOut(92));
    expect(placeHeight()).toBe('74');
  });

  it('says Find your board once to a screen reader', () => {
    const { container } = render(createElement(HomeClimbTiles));
    const words = container.querySelector('[aria-label]');
    expect(words?.getAttribute('aria-label')).toBe('mobile.home.boardCard.findBody');
    expect(screen.getByTestId('home-board-find').textContent).toBe('mobile.home.boardCard.findTitle');
  });

  it('offers Retry, not a board Home worked out, when the stored board could not be read', () => {
    phone.isBoardError = true;
    phone.homeBoard = HOME_WALL;
    render(createElement(HomeClimbTiles));
    expect(buttons()).toEqual(['home-board-retry']);
  });

  it('offers Retry when the stored board could not be read', async () => {
    phone.isBoardError = true;
    render(createElement(HomeClimbTiles));
    expect(buttons()).toEqual(['home-board-retry']);
    await tap('home-board-retry');
    expect(taps.refetch).toHaveBeenCalledOnce();
  });
});
