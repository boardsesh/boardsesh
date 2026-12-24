// @vitest-environment jsdom
import { act, render, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const analytics = vi.hoisted(() => ({ track: vi.fn() }));

const queue = vi.hoisted(() => ({
  sessionId: null as string | null,
  joinSession: vi.fn(async () => true),
  clearSession: vi.fn(async () => {}),
}));
const authGeneration = vi.hoisted(() => ({ value: 0 }));

const router = vi.hoisted(() => ({ replace: vi.fn(), back: vi.fn() }));
// The route's search params. `source` is set by a live-session card.
const searchParams = vi.hoisted(() => ({
  current: { sessionId: 'session-42' } as { sessionId: string; source?: string | string[] },
}));

// A loaded, active session preview so the screen renders the confirmation card.
const preview = vi.hoisted(() => ({
  data: {
    id: 'session-42',
    boardPath: '/kilter/1/10/1,2/40',
    endedAt: null as string | null,
    users: [{ id: 'u1', username: 'host', avatarUrl: null, isLeader: true }],
  } as { id: string; boardPath: string; endedAt: string | null; users: unknown[] },
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
}));

// Reconfigurable board-config + resolver mocks so each test can drive a tuple or
// named-board (`/b/{slug}`) path.
const restoreTarget = vi.hoisted(() => vi.fn());
vi.mock('../../../src/lib/boards/session-restore-board', () => ({ readSessionRestoreBoard: restoreTarget }));
const boardConfig = vi.hoisted(() => ({
  parseBoardPath: vi.fn((_path: string) => ({ boardName: 'kilter', layoutId: 1, angle: 40 }) as unknown),
  parseNamedBoardPath: vi.fn((_path: string) => null as unknown),
  formatBoardDisplayName: vi.fn(() => 'Kilter'),
}));
const boardResolver = vi.hoisted(() => ({
  resolveBoardForSession: vi.fn(),
}));
const slugBoardQuery = vi.hoisted(() => ({ data: null as unknown }));

// Capture the confirmation card's Join button so the test can press it.
const buttons = vi.hoisted(() => ({ joinPress: null as (() => void) | null }));

vi.mock('../../../src/components/privacy/RequestResourceAccess', () => ({ RequestResourceAccess: () => null }));
vi.mock('../../../src/lib/analytics', () => ({ track: analytics.track }));

// The launch hold is covered by its own suite; here the screen renders as is.
vi.mock('../../../src/components/launch-update/hold-until-launch-ready', () => ({
  holdUntilLaunchReady: <Screen,>(Screen: Screen) => Screen,
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
  Alert: { alert: vi.fn() },
}));

vi.mock('expo-router', () => ({
  useLocalSearchParams: () => searchParams.current,
  useRouter: () => router,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));

vi.mock('@boardsesh/board-config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/board-config')>()),
  parseBoardPath: boardConfig.parseBoardPath,
  parseNamedBoardPath: boardConfig.parseNamedBoardPath,
  formatBoardDisplayName: boardConfig.formatBoardDisplayName,
}));

// Join is the top bar's trailing action; the close is its leading one.
vi.mock('../../../src/components/SheetTopBar', () => ({
  SheetTopBar: ({
    leading,
    trailing,
  }: {
    leading?: { kind: string; onPress: () => void };
    trailing?: { label: string; onPress: () => void; prominent?: boolean };
  }) => {
    if (trailing?.label === 'mobileJoin.join') {
      buttons.joinPress = trailing.onPress;
    }
    return createElement(
      'header',
      null,
      leading ? createElement('button', { 'data-slot': 'leading' }, leading.kind) : null,
      trailing
        ? createElement(
            'button',
            { 'data-slot': 'trailing', 'data-prominent': String(Boolean(trailing.prominent)) },
            trailing.label,
          )
        : null,
    );
  },
}));
vi.mock('../../../src/components/Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../../src/components/Card', () => ({
  Card: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../../src/components/Avatar', () => ({ Avatar: () => null }));
vi.mock('../../../src/components/ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../../src/components/Icon', () => ({ Icon: () => null }));
vi.mock('../../../src/providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));
vi.mock('../../../src/providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../src/lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => authGeneration.value,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === authGeneration.value,
}));
vi.mock('../../../src/providers/queue-provider', () => ({
  useQueueSessionId: () => ({ sessionId: queue.sessionId }),
  useQueueActions: () => ({
    joinSession: queue.joinSession,
    clearSession: queue.clearSession,
  }),
}));
vi.mock('../../../src/providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../src/lib/graphql/hooks', () => ({
  useSessionPreview: () => preview,
  useCreateBoard: () => ({ mutateAsync: vi.fn(async () => ({})) }),
  useBoardBySlug: () => slugBoardQuery,
  fetchAllMyOwnedBoards: vi.fn(async () => ({ viewerId: 'viewer-1', boards: [] })),
  fetchBoardBySlug: vi.fn(async () => null),
  fetchBoardByUuid: vi.fn(async () => null),
}));
vi.mock('../../../src/lib/graphql/hooks/fetch-all-my-owned-boards', () => ({
  fetchAllMyOwnedBoards: vi.fn(async () => ({ viewerId: 'viewer-1', boards: [] })),
}));
vi.mock('../../../src/lib/board-path-to-user-board', () => ({
  resolveBoardForSession: boardResolver.resolveBoardForSession,
}));
vi.mock('../../../src/theme/tokens', () => ({ spacing: {}, cardCorners: {} }));

import JoinSessionScreen from '../[sessionId]';

beforeEach(() => {
  analytics.track.mockClear();
  authGeneration.value = 0;
  queue.sessionId = null;
  queue.joinSession.mockClear();
  router.replace.mockClear();
  buttons.joinPress = null;
  searchParams.current = { sessionId: 'session-42' };
  preview.data.boardPath = '/kilter/1/10/1,2/40';
  preview.data.endedAt = null;
  boardConfig.parseBoardPath.mockReturnValue({
    boardName: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,2',
    angle: 40,
  });
  restoreTarget.mockReset().mockResolvedValue({
    status: 'active',
    geometryPath: '/kilter/1/10/1,2/40',
    board: { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 },
  });
  boardResolver.resolveBoardForSession.mockReset().mockResolvedValue({
    uuid: 'board-1',
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,2',
    angle: 40,
  });
  boardConfig.parseNamedBoardPath.mockReturnValue(null);
  slugBoardQuery.data = null;
});

describe('JoinSessionScreen analytics', () => {
  it('fires "Session Joined" with session_id + board props after a successful join', async () => {
    render(createElement(JoinSessionScreen));
    expect(buttons.joinPress).not.toBeNull();

    await act(async () => {
      buttons.joinPress?.();
    });

    // performJoin awaits resolveBoardForSession → joinSession before tracking;
    // poll until those promises settle rather than flushing a fixed number of
    // microtasks.
    await waitFor(() =>
      expect(analytics.track).toHaveBeenCalledWith('Session Joined', {
        session_id: 'session-42',
        sessionId: 'session-42',
        board_name: 'kilter',
        layout_id: 1,
      }),
    );

    expect(queue.joinSession).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith('/(tabs)/record');
  });

  it('fires "Session Joined" for a named-board (/b/{slug}) session, derived from the resolved board', async () => {
    // The path can't be tuple-parsed; the resolved board supplies the props.
    preview.data.boardPath = '/b/my-gym-moonboard/40/list';
    boardConfig.parseBoardPath.mockReturnValue(null);
    boardConfig.parseNamedBoardPath.mockReturnValue({ slug: 'my-gym-moonboard', angle: 40 });
    slugBoardQuery.data = { boardType: 'moonboard', layoutId: 3, angle: 40 };
    restoreTarget.mockResolvedValue({
      status: 'active',
      geometryPath: '/moonboard/3/10/1/40',
      board: { boardName: 'moonboard', layoutId: 3, sizeId: 10, setIds: '1', angle: 40 },
    });
    boardResolver.resolveBoardForSession.mockResolvedValue({
      uuid: 'named-1',
      boardType: 'moonboard',
      layoutId: 3,
      sizeId: 10,
      setIds: '1',
      angle: 40,
    });

    render(createElement(JoinSessionScreen));
    expect(buttons.joinPress).not.toBeNull();

    await act(async () => {
      buttons.joinPress?.();
    });

    await waitFor(() =>
      expect(analytics.track).toHaveBeenCalledWith('Session Joined', {
        session_id: 'session-42',
        sessionId: 'session-42',
        board_name: 'moonboard',
        layout_id: 3,
      }),
    );

    expect(queue.joinSession).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith('/(tabs)/record');
  });
});

describe('JoinSessionScreen live-session funnel', () => {
  async function pressJoin() {
    render(createElement(JoinSessionScreen));
    expect(buttons.joinPress).not.toBeNull();
    await act(async () => {
      buttons.joinPress?.();
    });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)/record'));
  }

  it('fires "Live Session Joined" with the source a live-session card sent, alongside "Session Joined"', async () => {
    searchParams.current = { sessionId: 'session-42', source: 'home_rail' };

    await pressJoin();

    expect(analytics.track).toHaveBeenCalledWith('Live Session Joined', { source: 'home_rail' });
    expect(analytics.track).toHaveBeenCalledWith('Session Joined', expect.anything());
  });

  it('reads the first value when the source param repeats', async () => {
    searchParams.current = { sessionId: 'session-42', source: ['board_sheet', 'home_rail'] };

    await pressJoin();

    expect(analytics.track).toHaveBeenCalledWith('Live Session Joined', { source: 'board_sheet' });
  });

  it('stays quiet for an invite link with no source', async () => {
    await pressJoin();

    expect(analytics.track).toHaveBeenCalledWith('Session Joined', expect.anything());
    expect(analytics.track).not.toHaveBeenCalledWith('Live Session Joined', expect.anything());
  });

  it('stays quiet for a source no live-session card sends', async () => {
    searchParams.current = { sessionId: 'session-42', source: 'somewhere-else' };

    await pressJoin();

    expect(analytics.track).not.toHaveBeenCalledWith('Live Session Joined', expect.anything());
  });

  it('does not count a join into the session you are already in', async () => {
    // joinSession returns early for the active session, so nothing was joined.
    queue.sessionId = 'session-42';
    searchParams.current = { sessionId: 'session-42', source: 'board_sheet' };

    await pressJoin();

    expect(analytics.track).not.toHaveBeenCalledWith('Live Session Joined', expect.anything());
  });

  it('does not fire when the join fails', async () => {
    searchParams.current = { sessionId: 'session-42', source: 'home_rail' };
    queue.joinSession.mockRejectedValueOnce(new Error('join failed'));

    render(createElement(JoinSessionScreen));
    await act(async () => {
      buttons.joinPress?.();
    });
    await waitFor(() => expect(queue.joinSession).toHaveBeenCalledTimes(1));

    expect(analytics.track).not.toHaveBeenCalledWith('Live Session Joined', expect.anything());
  });
});

// HIG Modality: every state has an obvious way out in the top bar, and a dead
// end offers nothing else: no body button, no Cancel for a task that is gone.
describe('JoinSessionScreen ended session', () => {
  it('offers only the top-bar close', () => {
    preview.data.endedAt = '2026-10-01T10:00:00Z';
    const { container } = render(createElement(JoinSessionScreen));

    const buttonsShown = [...container.querySelectorAll('button')];
    expect(buttonsShown.map((button) => button.getAttribute('data-slot'))).toEqual(['leading']);
    expect(buttonsShown[0].textContent).toBe('close');
    expect(container.textContent).not.toContain('mobileJoin.cancel');
  });
});

describe('JoinSessionScreen confirmation', () => {
  it('puts a prominent Join in the top bar, across from the close', () => {
    const { container } = render(createElement(JoinSessionScreen));

    const trailing = container.querySelector('[data-slot="trailing"]');
    expect(trailing?.textContent).toBe('mobileJoin.join');
    expect(trailing?.getAttribute('data-prominent')).toBe('true');
    expect(container.querySelector('[data-slot="leading"]')?.textContent).toBe('close');
  });
});
