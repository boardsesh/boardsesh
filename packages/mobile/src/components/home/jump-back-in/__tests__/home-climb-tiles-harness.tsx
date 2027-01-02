// The tiles over everything they read and call, by hand. Import this before anything
// from the app: the mocks are set as it loads.

import { createElement, type ReactNode } from 'react';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { CardActionRowProps } from '../../../CardActionRow';
import type { LiveCardModel } from '../../../live-sessions/live-session-model';

export const KILTER = {
  uuid: 'board-1',
  name: 'Kilter 12×12',
  boardType: 'kilter',
  gymName: 'Blochaus',
  sizeId: 10,
  // The server sends none: the app has the sizes itself.
  sizeName: null,
  angle: 40,
};
export const HOME_WALL = { ...KILTER, uuid: 'board-2', name: "Marco's wall", gymName: null, sizeId: 17, angle: 35 };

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
  hasArrivalCard: false,
  /** What gym arrival does with the tap. Null: nothing to act on. */
  arriving: null as Promise<object> | null,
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
  arrive: vi.fn(),
  isPick: undefined as boolean | undefined,
}));

vi.mock('../../../gym-arrival/use-home-arrival', () => ({
  useHomeArrival: () => (phone.hasArrivalCard ? {} : null),
}));
vi.mock('../../../../lib/gym-arrival/arrival-actions', () => ({
  actOnArrival: (host: string) => {
    taps.arrive(host);
    return phone.arriving;
  },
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
  useActivateBoard: (options: { navigate: () => void; onBound: () => Promise<void>; isPick: boolean }) => {
    taps.isPick = options.isPick;
    return async (board: unknown) => {
      taps.activate(board);
      if (phone.bind === 'throws') {
        throw new Error('disk full');
      }
      if (phone.bind === 'saves') {
        await options.onBound();
        options.navigate();
      }
    };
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
    style: [unknown, { backgroundColor: string }];
  }) =>
    createElement(
      'button',
      {
        'data-fill': props.style[1].backgroundColor,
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
export const HomeClimbTiles = ({ crewIsAsked = true }: { crewIsAsked?: boolean }) =>
  createElement(Tiles, { crewIsAsked });

export const buttons = () => screen.getAllByRole('button').map((button) => button.getAttribute('data-testid'));
export const label = (testId: string) => screen.getByTestId(testId).getAttribute('aria-label');
export const tap = (testId: string) => act(async () => void fireEvent.click(screen.getByTestId(testId)));

export function on(board: object | null) {
  phone.homeBoard = board;
  phone.activeBoard = board;
}

/** Call once at the top of a test file. */
export function setUpHomeClimbTiles(): void {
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
    phone.arriving = null;
    phone.hasArrivalCard = false;
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
}

export { phone, taps };
