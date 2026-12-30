// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CardActionRowProps } from '../../../CardActionRow';

const KILTER = {
  uuid: 'board-1',
  name: 'Kilter 12×12',
  boardType: 'kilter',
  gymName: 'Blochaus',
  sizeName: '12 x 12',
  angle: 40,
};
const HOME_WALL = { ...KILTER, uuid: 'board-2', name: "Marco's wall", gymName: null, sizeName: '12 x 10', angle: 35 };

const phone = vi.hoisted(() => ({
  homeBoard: null as object | null,
  isResolving: false,
  activeBoard: null as object | null,
  isBoardError: false,
  sessionId: null as string | null,
  liveStats: null as { sessionId: string; totalSends: number } | null,
  sessionUsers: [] as { id: string; userId: string; username: string }[],
  summarySends: undefined as number | undefined,
}));
const taps = vi.hoisted(() => ({
  navigate: vi.fn(),
  push: vi.fn(),
  activate: vi.fn(),
  track: vi.fn(),
  refetch: vi.fn(),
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
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { live: 'amber' } }),
}));
vi.mock('../../../../providers/queue-provider', () => ({
  useQueueSessionId: () => ({ sessionId: phone.sessionId }),
  useQueueLiveStats: () => ({ liveStats: phone.liveStats, sessionUsers: phone.sessionUsers }),
}));
vi.mock('../../../../lib/graphql/hooks', () => ({
  useSessionSummary: (sessionId: string | null) => ({
    data: sessionId && phone.summarySends !== undefined ? { totalSends: phone.summarySends } : undefined,
  }),
}));
vi.mock('../../../../lib/graphql/hooks/use-home-board', () => ({
  useHomeBoard: () => ({ board: phone.homeBoard, boards: [], isResolving: phone.isResolving }),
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
  useActivateBoard: (options: { navigate: () => void }) => (board: unknown) => {
    taps.activate(board);
    options.navigate();
  },
}));
vi.mock('../../../../lib/analytics', () => ({ track: taps.track }));
vi.mock('../../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../boards/BoardThumbnail', () => ({
  BoardThumbnail: ({ board }: { board: { uuid: string } }) =>
    createElement('img', { alt: '', 'data-testid': 'thumbnail', 'data-board': board.uuid }),
}));
vi.mock('../../../Card', () => ({
  Card: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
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

const { HomeBoardCard } = await import('../HomeBoardCard');

const buttons = () => screen.getAllByRole('button').map((button) => button.getAttribute('data-testid'));
const summary = () => screen.getByTestId('home-board-switch').getAttribute('aria-label');
const tap = (testId: string) => fireEvent.click(screen.getByTestId(testId));

function on(board: object | null) {
  phone.homeBoard = board;
  phone.activeBoard = board;
}

beforeEach(() => {
  on(KILTER);
  phone.isResolving = false;
  phone.isBoardError = false;
  phone.sessionId = null;
  phone.liveStats = null;
  phone.sessionUsers = [];
  phone.summarySends = undefined;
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
    expect(summary()).toContain("Marco's wall, 12 x 10 · 35°");
  });

  it('Climb opens the climb list of the board on the card, without picking it again', () => {
    render(createElement(HomeBoardCard));
    tap('home-board-climb');
    expect(taps.navigate.mock.calls).toEqual([['/(tabs)/climbs']]);
    expect(taps.activate).not.toHaveBeenCalled();
    expect(taps.track.mock.calls).toEqual([['Home Climb Tapped', { board_name: 'kilter', has_session: false }]]);
  });

  it('Climb picks a board Home worked out by itself first, so Climbs opens on it', () => {
    phone.activeBoard = null;
    render(createElement(HomeBoardCard));
    tap('home-board-climb');
    expect(taps.activate.mock.calls).toEqual([[KILTER]]);
    expect(taps.navigate.mock.calls).toEqual([['/(tabs)/climbs']]);
  });

  it('the board name opens the picker, and a new pick comes back to Home and changes the card', () => {
    const { rerender } = render(createElement(HomeBoardCard, { key: 'card' }));
    tap('home-board-switch');
    expect(taps.push.mock.calls).toEqual([[{ pathname: '/boards', params: { returnTo: '/(tabs)/home' } }]]);
    on(HOME_WALL);
    rerender(createElement(HomeBoardCard, { key: 'picked' }));
    expect(screen.getByTestId('thumbnail').getAttribute('data-board')).toBe('board-2');
    expect(summary()).toContain("Marco's wall");
  });

  it('starts a session on the Session tab', () => {
    render(createElement(HomeBoardCard));
    tap('home-board-start-session');
    expect(taps.navigate.mock.calls).toEqual([['/(tabs)/record']]);
    expect(taps.track.mock.calls).toEqual([
      ['Start Session Prompt Tapped', { surface: 'home_board_card', variant: 'home_board_card' }],
      ['Home Section Tapped', { section: 'jumpBackIn', target: 'start' }],
    ]);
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
      { id: 'a', userId: 'me', username: 'Marco' },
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

  it('Keep climbing goes back to the climbs, and Start is gone', () => {
    render(createElement(HomeBoardCard));
    expect(screen.getByTestId('home-board-climb').textContent).toBe('mobile.home.boardCard.keepClimbing');
    expect(buttons()).toEqual(['home-board-switch', 'home-board-climb']);
    tap('home-board-climb');
    expect(taps.navigate.mock.calls).toEqual([['/(tabs)/climbs']]);
    expect(taps.track.mock.calls).toEqual([['Home Climb Tapped', { board_name: 'kilter', has_session: true }]]);
  });
});

describe('without a board', () => {
  beforeEach(() => on(null));

  it('offers Find your board, and the first pick goes on to Climbs', () => {
    render(createElement(HomeBoardCard));
    expect(buttons()).toEqual(['home-board-find']);
    tap('home-board-find');
    expect(taps.push.mock.calls).toEqual([[{ pathname: '/boards', params: { returnTo: '/(tabs)/climbs' } }]]);
  });

  it('offers nothing while the board is still being worked out', () => {
    phone.isResolving = true;
    render(createElement(HomeBoardCard));
    expect(screen.getByTestId('home-board-loading')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers Retry when the stored board could not be read', () => {
    phone.isBoardError = true;
    render(createElement(HomeBoardCard));
    expect(buttons()).toEqual(['home-board-retry']);
    tap('home-board-retry');
    expect(taps.refetch).toHaveBeenCalledOnce();
  });
});
