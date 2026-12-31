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
  onLayout?: (event: { nativeEvent: { layout: { height: number } } }) => void;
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
      phone.layOut = (height) => onLayout({ nativeEvent: { layout: { height } } });
    }
    return createElement(
      'div',
      { 'data-testid': props.testID, 'aria-label': props.accessibilityLabel },
      props.children,
    );
  },
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { live: 'amber' } }),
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
vi.mock('../../../boards/BoardThumbnail', () => ({
  BoardThumbnail: ({ board }: { board: { uuid: string } }) =>
    createElement('img', { alt: '', 'data-testid': 'thumbnail', 'data-board': board.uuid }),
}));
vi.mock('../../../Card', () => ({
  Card: ({ children, style }: { children?: ReactNode; style?: { height?: number } }) =>
    createElement('div', { 'data-height': style?.height }, children),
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

const { HomeBoardCard: Card } = await import('../HomeBoardCard');
const HomeBoardCard = ({ crewIsAsked = true }: { crewIsAsked?: boolean }) => createElement(Card, { crewIsAsked });

const buttons = () => screen.getAllByRole('button').map((button) => button.getAttribute('data-testid'));
const summary = () => screen.getByTestId('home-board-switch').getAttribute('aria-label');
const tap = (testId: string) => act(async () => void fireEvent.click(screen.getByTestId(testId)));

function on(board: object | null) {
  phone.homeBoard = board;
  phone.activeBoard = board;
}

beforeEach(() => {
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
  it('reads as one line: where you are, the board, its gym and angle', () => {
    render(createElement(HomeBoardCard));
    expect(summary()).toBe('mobile.home.boardCard.youreOn, Kilter 12×12, Blochaus · 40°');
    expect(buttons()).toEqual(['home-board-switch', 'home-board-climb', 'home-board-start-session']);
  });

  it('says the size on a wall with no gym', () => {
    on(HOME_WALL);
    render(createElement(HomeBoardCard));
    expect(summary()).toContain("Marco's wall, 7x10 · 35°");
  });

  it('Climb opens the climb list of the board on the card, without picking it again', async () => {
    render(createElement(HomeBoardCard));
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
    render(createElement(HomeBoardCard));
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
    render(createElement(HomeBoardCard));
    await tap('home-board-climb');
    expect(taps.toast.mock.calls).toEqual([['mobile.boardSwitchError', 'error']]);
    expect(taps.navigate).not.toHaveBeenCalled();
    expect(taps.track).not.toHaveBeenCalled();
    // The next tap can try again.
    phone.bind = 'saves';
    await tap('home-board-climb');
    expect(taps.navigate).toHaveBeenCalledOnce();
  });

  it('buzzes for the board name alone, as buttons buzz by themselves', async () => {
    render(createElement(HomeBoardCard));
    await tap('home-board-climb');
    await tap('home-board-start-session');
    expect(taps.haptic).not.toHaveBeenCalled();
    await tap('home-board-switch');
    expect(taps.haptic).toHaveBeenCalledOnce();
  });

  it('takes the name and gym from the climber’s boards when the stored board has neither', () => {
    on({ ...KILTER, name: '', gymName: undefined, angle: 25 });
    phone.myBoards = [HOME_WALL, KILTER];
    render(createElement(HomeBoardCard));
    expect(summary()).toContain('Kilter 12×12, Blochaus · 25°');
    cleanup();
    phone.myBoards = [];
    render(createElement(HomeBoardCard));
    expect(summary()).toMatch(/youreOn, Kilter[^,]*, 12 x 12 with kickboard · 25°$/);
  });

  it('the board name opens the picker, and a new pick comes back to Home and changes the card', async () => {
    const { rerender } = render(createElement(HomeBoardCard, { key: 'card' }));
    await tap('home-board-switch');
    expect(taps.push.mock.calls).toEqual([[{ pathname: '/boards', params: { returnTo: '/(tabs)/home' } }]]);
    on(HOME_WALL);
    rerender(createElement(HomeBoardCard, { key: 'picked' }));
    expect(screen.getByTestId('thumbnail').getAttribute('data-board')).toBe('board-2');
    expect(summary()).toContain("Marco's wall");
  });

  it('starts a session on the Session tab', async () => {
    render(createElement(HomeBoardCard));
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
  const line = () => screen.queryByTestId('home-board-climbing-here');

  it('counts them over its sessions, asks for nothing itself, and joins the biggest one', async () => {
    phone.liveSessions = [
      here('small', 1),
      here('big', 3),
      here('quiet', 0),
      here('other', 5, { boardUuid: 'board-2' }),
    ];
    render(createElement(HomeBoardCard));
    expect(line()?.textContent).toBe('mobile.home.boardCard.climbingHere:4');
    expect(phone.asksLive.mock.calls.every(([enabled]) => enabled === false)).toBe(true);
    await tap('home-board-climbing-here');
    expect(taps.push.mock.calls).toEqual([
      [{ pathname: '/join/[sessionId]', params: { sessionId: 'big', source: 'home_rail' } }],
    ]);
    expect(taps.track.mock.calls).toEqual([
      [
        'Live Session Card Tapped',
        {
          surface: 'home_board_card',
          climbing_count: 4,
          reason: 'FOLLOWED_BOARD',
          viewerIsMember: false,
          participantCount: 3,
        },
      ],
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
    render(createElement(HomeBoardCard));
    expect(line()).toBeNull();
  });

  it('says nothing while the crew rings are off, as nobody keeps the answer fresh', () => {
    phone.liveSessions = [here('big', 3)];
    render(createElement(HomeBoardCard, { crewIsAsked: false }));
    expect(line()).toBeNull();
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
    render(createElement(HomeBoardCard));
    expect(screen.getByTestId('home-board-live-dot')).toBeTruthy();
    expect(summary()).toBe(
      'mobile.home.sections.session.running · mobile.home.sections.session.lastWorkoutSends:14 · mobile.home.boardCard.withClimber:Alex R, Kilter 12×12, Blochaus · 40°',
    );
  });

  it('falls back to the saved count, never to another session’s, and names nobody in a bigger crew', () => {
    phone.summarySends = 3;
    phone.liveStats = { sessionId: 'session-0', totalSends: 14 };
    phone.sessionUsers = ['me', 'alex', 'priya'].map((userId) => ({ id: userId, userId, username: userId }));
    render(createElement(HomeBoardCard));
    expect(summary()).toContain('lastWorkoutSends:3, Kilter');
  });

  it('never names the climber themselves', () => {
    phone.sessionUsers = [{ id: 'my-seat', userId: null, username: 'Marco' }];
    render(createElement(HomeBoardCard));
    expect(summary()).not.toContain('withClimber');
  });

  it('Open session goes to the running session', async () => {
    render(createElement(HomeBoardCard));
    expect(screen.getByTestId('home-board-open-session').textContent).toBe('mobile.home.sections.session.open');
    await tap('home-board-open-session');
    expect(taps.navigate.mock.calls).toEqual([['/(tabs)/record']]);
    expect(taps.track.mock.calls).toEqual([['Home Section Tapped', { section: 'jumpBackIn', target: 'open' }]]);
  });

  it('Keep climbing goes back to the climbs, and Start is gone', async () => {
    render(createElement(HomeBoardCard));
    expect(screen.getByTestId('home-board-climb').textContent).toBe('mobile.home.boardCard.keepClimbing');
    expect(buttons()).toEqual(['home-board-switch', 'home-board-climb', 'home-board-open-session']);
    await tap('home-board-climb');
    expect(taps.navigate.mock.calls).toEqual([['/(tabs)/climbs']]);
    expect(taps.track.mock.calls).toEqual([['Home Climb Tapped', { board_name: 'kilter', has_session: true }]]);
  });
});

describe('without a board', () => {
  beforeEach(() => on(null));

  it('offers Find your board, and the first pick goes on to Climbs', async () => {
    render(createElement(HomeBoardCard));
    expect(buttons()).toEqual(['home-board-find']);
    await tap('home-board-find');
    expect(taps.push.mock.calls).toEqual([[{ pathname: '/boards', params: { returnTo: '/(tabs)/climbs' } }]]);
  });

  it('offers nothing while the board is still being worked out', () => {
    phone.isResolving = true;
    render(createElement(HomeBoardCard));
    expect(screen.getByTestId('home-board-loading')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps the place as tall as the card was last time, without the climbers who were there', () => {
    const placeHeight = () => {
      cleanup();
      phone.homeBoard = null;
      phone.isResolving = true;
      render(createElement(HomeBoardCard));
      return screen.getByTestId('home-board-loading').parentElement?.getAttribute('data-height');
    };
    expect(placeHeight()).toBe('234');
    phone.layOut(999);
    cleanup();
    phone.homeBoard = KILTER;
    render(createElement(HomeBoardCard));
    phone.layOut(261);
    cleanup();
    phone.liveSessions = [liveSession('big', ['kim'], { boardUuid: 'board-1' })];
    render(createElement(HomeBoardCard));
    phone.layOut(305);
    expect(placeHeight()).toBe('261');
  });

  it('says Find your board once to a screen reader', () => {
    const { container } = render(createElement(HomeBoardCard));
    const words = container.querySelector('[aria-label]');
    expect(words?.getAttribute('aria-label')).toBe('mobile.home.boardCard.findBody');
    expect(screen.getByTestId('home-board-find').textContent).toBe('mobile.home.boardCard.findTitle');
  });

  it('offers Retry, not a board Home worked out, when the stored board could not be read', () => {
    phone.isBoardError = true;
    phone.homeBoard = HOME_WALL;
    render(createElement(HomeBoardCard));
    expect(buttons()).toEqual(['home-board-retry']);
  });

  it('offers Retry when the stored board could not be read', async () => {
    phone.isBoardError = true;
    render(createElement(HomeBoardCard));
    expect(buttons()).toEqual(['home-board-retry']);
    await tap('home-board-retry');
    expect(taps.refetch).toHaveBeenCalledOnce();
  });
});
