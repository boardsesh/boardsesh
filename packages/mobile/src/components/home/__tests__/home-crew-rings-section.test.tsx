// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CrewVideoRing } from '../../../lib/video-post/climb-video-requests';
import type { LiveCardModel } from '../../live-sessions/live-session-model';

const { app } = vi.hoisted(() => ({
  app: {
    isAuthenticated: true,
    isFocused: true,
    isReadingAccount: false,
    isOffline: false,
    canWatch: true,
    isHistoryOff: false,
    followingCount: 3 as number | undefined,
    queueSessionId: null as string | null,
    sessions: undefined as LiveCardModel[] | undefined,
    /** How the question about live sessions stands when it has no answer. */
    liveFailures: { failureCount: 0, errorUpdateCount: 0 },
    /** What the server says about the watch history, for a phone that doesn't know. */
    learnHistory: vi.fn(),
    history: new Set<() => void>(),
    appState: new Set<(next: string) => void>(),
    serverRings: [] as CrewVideoRing[],
    /** Whether each question was let out, by its last draw. */
    asksLive: false,
    asksFollows: false,
    askVideos: vi.fn(),
    openVideo: vi.fn(),
    push: vi.fn(),
    navigate: vi.fn(),
    track: vi.fn(),
    flush: vi.fn(),
    sent: new Set<() => void>(),
    focusListeners: new Set<() => void>(),
  },
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: {
    addEventListener: (_name: string, listener: (next: string) => void) => {
      app.appState.add(listener);
      return { remove: () => app.appState.delete(listener) };
    },
  },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ fontScale: 1 }),
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  FlatList: ({
    data,
    renderItem,
    keyExtractor,
  }: {
    data: unknown[];
    renderItem: (entry: { item: unknown }) => ReactNode;
    keyExtractor: (item: unknown) => string;
  }) =>
    createElement(
      'ul',
      null,
      ...data.map((item) => createElement('li', { key: keyExtractor(item) }, renderItem({ item }))),
    ),
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('react-native-mmkv', () => ({ createMMKV: () => null }));
vi.mock('expo-router', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    app.focusListeners.add(listener);
    return () => app.focusListeners.delete(listener);
  };
  return { useIsFocused: () => useSyncExternalStore(subscribe, () => app.isFocused) };
});
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: app.isAuthenticated }) }));
vi.mock('../../../providers/queue-provider', () => ({ useQueueSessionId: () => ({ sessionId: app.queueSessionId }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: (enabled: boolean) => ({
    userId: enabled && !app.isReadingAccount ? 'me' : undefined,
    isLoading: app.isReadingAccount,
  }),
}));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => app.isOffline }));
vi.mock('../../../lib/graphql/hooks/use-live-sessions', () => ({
  useFollowedLiveSessions: (enabled: boolean) => {
    app.asksLive = enabled;
    return { data: app.sessions, ...app.liveFailures, isSuccess: app.sessions !== undefined };
  },
}));
vi.mock('../../../lib/graphql/hooks/use-social', () => ({
  usePublicProfile: (userId: string | undefined, enabled: boolean) => {
    app.asksFollows = enabled && userId !== undefined;
    const isSuccess = app.followingCount !== undefined;
    return { data: isSuccess ? { followingCount: app.followingCount } : undefined, isSuccess, isError: false };
  },
}));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({ crewVideoRings: app.askVideos }));
vi.mock('../../../lib/video-watches/video-watches', () => ({
  onWatchesSent: (listener: () => void) => {
    app.sent.add(listener);
    return () => app.sent.delete(listener);
  },
  learnWatchHistoryOnce: app.learnHistory,
  videoWatches: {
    subscribe: (listener: () => void) => {
      app.history.add(listener);
      return () => app.history.delete(listener);
    },
    get thinksItIsOff() {
      return app.isHistoryOff;
    },
    flush: app.flush,
  },
}));
vi.mock('../../../lib/routing/scoped-navigation', () => ({
  useScopedRouter: () => ({ push: app.push, navigate: app.navigate }),
}));
vi.mock('../../../lib/analytics', () => ({ track: app.track }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => {} }));
vi.mock('../../video-player/open-video', () => ({ openVideo: app.openVideo }));
vi.mock('../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canWatch: app.canWatch, isAsking: false }),
}));
vi.mock('../../live-sessions/use-live-session-colors', () => ({ useLiveSessionColors: () => ({}) }));
vi.mock('../../Avatar', () => ({
  Avatar: ({ uri }: { uri: string | null }) => createElement('i', { 'data-uri': uri }),
}));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: (props: {
    children?: ReactNode;
    onPress: () => void;
    accessibilityLabel: string;
    accessibilityRole: string;
  }) =>
    createElement(
      'div',
      { role: props.accessibilityRole, 'aria-label': props.accessibilityLabel, onClick: props.onPress },
      props.children,
    ),
}));

import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { readCrewRingsMemory, rememberHadRings, resetCrewRingsMemoryForTests } from '../../../lib/crew-rings-memory';
import { CrewRing } from '../CrewRing';
import { HomeCrewRingsSection } from '../HomeCrewRingsSection';
import { RINGS_MAY_APPEAR_MS, ringsWerePulled } from '../use-rings-room';
import { liveSession, videoRing } from './crew-rings-fixture';

let client: QueryClient;
const open = () => render(createElement(QueryClientProvider, { client }, createElement(HomeCrewRingsSection)));
/** Goes to the player, or comes back from it. */
const focus = (isFocused: boolean) =>
  act(() => {
    app.isFocused = isFocused;
    app.focusListeners.forEach((listener) => listener());
  });
const serverTookLooks = () => act(() => app.sent.forEach((listener) => listener()));
const labels = () => screen.queryAllByRole('button').map((ring) => ring.getAttribute('aria-label'));
const press = (label: string) => fireEvent.click(screen.getByLabelText(label));

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  resetCrewRingsMemoryForTests(null);
  goneVideos.clear();
  Object.assign(app, {
    isAuthenticated: true,
    isFocused: true,
    isReadingAccount: false,
    isOffline: false,
    canWatch: true,
    isHistoryOff: false,
    followingCount: 3,
    queueSessionId: null,
    sessions: [],
    liveFailures: { failureCount: 0, errorUpdateCount: 0 },
    serverRings: [],
    asksLive: false,
    asksFollows: false,
  });
  for (const mock of [app.askVideos, app.openVideo, app.push, app.navigate, app.track, app.flush, app.learnHistory]) {
    mock.mockReset();
  }
  app.askVideos.mockImplementation(async () => app.serverRings);
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe('the crew rings on Home', () => {
  it('says who is on a wall and who posted videos, once each and with one request', async () => {
    app.sessions = [liveSession('s1', ['maya'])];
    app.serverRings = [videoRing('maya', [22]), videoRing('kim', [21, 20]), videoRing('jo', [9], { watched: [9] })];
    open();
    await waitFor(() =>
      expect(labels()).toEqual([
        'maya Surname, climbing now, join',
        'kim Surname, 2 new videos, play',
        'jo Surname, nothing new, play their videos again',
      ]),
    );
    expect(app.askVideos).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Live')).toBeTruthy();
    expect(screen.getByText('kim S.')).toBeTruthy();
    expect(document.querySelectorAll('[data-icon="play.fill"]')).toHaveLength(1);
    expect(readCrewRingsMemory('me').hadRings).toBe(true);
  });

  it.each([
    ['signed out', () => (app.isAuthenticated = false)],
    ['following nobody', () => (app.followingCount = 0)],
    ['waiting for the number they follow', () => (app.followingCount = undefined)],
  ])('asks for nothing and draws nothing while %s', async (_who, change) => {
    change();
    open();
    await act(async () => {});
    expect(app.asksLive).toBe(false);
    expect(app.askVideos).not.toHaveBeenCalled();
    expect(document.body.textContent).toBe('');
    expect(app.asksFollows).toBe(app.isAuthenticated);
  });

  it('asks for no videos for who may not watch them, and still shows who is on a wall', async () => {
    app.canWatch = false;
    app.sessions = [liveSession('s1', ['maya'])];
    open();
    await waitFor(() => expect(labels()).toHaveLength(1));
    expect(app.askVideos).not.toHaveBeenCalled();
  });

  it('asks for nothing while Home is not in front', async () => {
    app.isFocused = false;
    open();
    await act(async () => {});
    expect(app.askVideos).not.toHaveBeenCalled();
  });

  it('holds its place while it waits, and skips the count when there were rings last time', async () => {
    app.sessions = undefined;
    open();
    expect(screen.getByTestId('home-crew-rings-loading')).toBeTruthy();
    cleanup();
    rememberHadRings('me', true);
    open();
    expect(screen.getByTestId('home-crew-rings-loading')).toBeTruthy();
    expect(app.asksFollows).toBe(false);
  });

  it('holds no place when there was nobody last time, also with the account still being read', async () => {
    rememberHadRings('me', false);
    app.isReadingAccount = true;
    app.sessions = undefined;
    open();
    expect(screen.queryByTestId('home-crew-rings-loading')).toBeNull();
  });

  it('draws nobody as live without a signal', async () => {
    app.sessions = [liveSession('s1', ['maya'])];
    app.serverRings = [videoRing('kim', [21])];
    app.isOffline = true;
    open();
    await waitFor(() => expect(app.askVideos).toHaveBeenCalled());
    await act(async () => {});
    [false, true].forEach((isFocused) => focus(isFocused));
    await waitFor(() => expect(labels()).toEqual(['kim Surname, 1 new video, play']));
  });

  it('loses a climber the moment they are blocked', async () => {
    app.serverRings = [videoRing('kim', [21]), videoRing('jo', [9])];
    open();
    await waitFor(() => expect(labels()).toHaveLength(2));
    act(() => goneVideos.hideClimber('kim'));
    expect(labels()).toEqual(['jo Surname, 1 new video, play']);
  });
});

describe('a request that fails', () => {
  it('for live sessions keeps the video rings while it is tried again', async () => {
    app.sessions = undefined;
    app.liveFailures = { failureCount: 1, errorUpdateCount: 0 };
    app.serverRings = [videoRing('kim', [21])];
    open();
    await waitFor(() => expect(labels()).toHaveLength(1));
    // The poll starts a new try, and React Query counts its failures from 0 again.
    app.liveFailures = { failureCount: 0, errorUpdateCount: 1 };
    act(() => goneVideos.hideClimber('somebody'));
    expect(labels()).toEqual(['kim Surname, 1 new video, play']);
    expect(screen.queryByTestId('home-crew-rings-loading')).toBeNull();
  });

  it('for videos keeps the live rings while it is tried again', async () => {
    app.sessions = [liveSession('s1', ['maya'])];
    app.askVideos.mockRejectedValue(new Error('No signal'));
    open();
    await waitFor(() => expect(labels()).toHaveLength(1));
    let answer = (_rings: CrewVideoRing[]) => {};
    app.askVideos.mockReturnValue(new Promise<CrewVideoRing[]>((resolve) => (answer = resolve)));
    act(() => void client.refetchQueries());
    await waitFor(() => expect(app.askVideos).toHaveBeenCalledTimes(2));
    expect(labels()).toEqual(['maya Surname, climbing now, join']);
    await act(async () => answer([videoRing('kim', [21])]));
    await waitFor(() => expect(labels()).toHaveLength(2));
  });
});

describe('a watch history that is off without this phone knowing', () => {
  it('is asked about, and clears what was already opened here when the answer comes', async () => {
    app.serverRings = [videoRing('kim', [22])];
    open();
    await waitFor(() => expect(labels()).toHaveLength(1));
    press('kim Surname, 1 new video, play');
    expect(labels()).toEqual(['kim Surname, 1 new video, play']);
    await waitFor(() => expect(app.learnHistory).toHaveBeenCalled());
    act(() => {
      app.isHistoryOff = true;
      app.history.forEach((listener) => listener());
    });
    expect(labels()).toEqual(['kim Surname, nothing new, play their videos again']);
  });

  it('is not asked about for who may not watch videos', async () => {
    app.canWatch = false;
    open();
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
    expect(app.learnHistory).not.toHaveBeenCalled();
  });
});

describe('a row that comes late', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const pollFinds = (sessions: LiveCardModel[]) => {
    app.sessions = sessions;
    // A mark that changes nothing on screen draws the section again, as a poll would.
    act(() => goneVideos.hideClimber(`somebody-${app.track.mock.calls.length}-${sessions.length}`));
  };
  const appTurns = (next: string) => act(() => app.appState.forEach((listener) => listener(next)));
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  it.each([
    ['the next visit', () => (focus(false), focus(true))],
    ['the app coming back', () => ['background', 'active'].forEach(appTurns)],
    ['a pull', () => act(() => ringsWerePulled())],
  ])('waits for %s, so Climb stays where the thumb is', async (_moment, comes) => {
    open();
    await wait(RINGS_MAY_APPEAR_MS + 1);
    pollFinds([liveSession('s1', ['maya'])]);
    expect(labels()).toEqual([]);
    comes();
    expect(labels()).toEqual(['maya Surname, climbing now, join']);
  });

  it('still lets climbers join a row that is there', async () => {
    app.sessions = [liveSession('s1', ['maya'])];
    open();
    await wait(RINGS_MAY_APPEAR_MS + 1);
    expect(labels()).toHaveLength(1);
    pollFinds([liveSession('s1', ['maya', 'tom'])]);
    expect(labels()).toHaveLength(2);
  });
});

describe('what is counted', () => {
  const views = () => app.track.mock.calls.filter(([name]) => name === 'Live Sessions Shelf Viewed');
  const none = { live_count: 0, new_count: 0, seen_count: 0 };

  it('each ring by its colour, once a visit, and on a tap', async () => {
    app.sessions = [liveSession('s1', ['maya'])];
    app.serverRings = [videoRing('kim', [21]), videoRing('jo', [9], { watched: [9] })];
    open();
    await waitFor(() => expect(labels()).toHaveLength(3));
    const counts = { live_count: 1, new_count: 1, seen_count: 1 };
    expect(views()).toEqual([[expect.anything(), { surface: 'home_rings', count: 3, state: 'loaded', ...counts }]]);
    press('maya Surname, climbing now, join');
    expect(app.track).toHaveBeenLastCalledWith(
      'Live Session Card Tapped',
      expect.objectContaining({ surface: 'home_rings', ...counts }),
    );
    press('kim Surname, 1 new video, play');
    expect(app.track).toHaveBeenLastCalledWith('Home Section Tapped', {
      section: 'rings',
      target: 'video',
      surface: 'home_rings',
      ...counts,
    });
    focus(false);
    focus(true);
    expect(views()).toHaveLength(2);
  });

  it.each([
    ['following_nobody', () => (app.followingCount = 0)],
    ['offline', () => (app.isOffline = true)],
    [
      'error',
      () => Object.assign(app, { sessions: undefined, liveFailures: { failureCount: 0, errorUpdateCount: 1 } }),
    ],
    ['empty', () => {}],
  ])('a visit without a ring too: %s', async (state, change) => {
    change();
    open();
    await waitFor(() => expect(views()).toHaveLength(1));
    expect(views()[0]?.[1]).toEqual({ surface: 'home_rings', count: 0, state, ...none });
  });
});

describe('a tap', () => {
  it('joins the session of somebody on a wall, and opens the one this phone is in', async () => {
    app.sessions = [liveSession('s1', ['maya']), liveSession('mine', ['tom'], { viewerIsMember: true })];
    app.queueSessionId = 'mine';
    open();
    await waitFor(() => expect(labels()).toHaveLength(2));
    press('maya Surname, climbing now, join');
    expect(app.push).toHaveBeenCalledWith({
      pathname: '/join/[sessionId]',
      params: { sessionId: 's1', source: 'home_rail' },
    });
    press('tom Surname, climbing with you now, open session');
    expect(app.navigate).toHaveBeenCalledWith('/(tabs)/record');
    expect(app.openVideo).not.toHaveBeenCalled();
  });

  it('plays what is new from the first, and goes on with that climber', async () => {
    app.serverRings = [videoRing('kim', [22, 21, 20], { watched: [22] })];
    open();
    await waitFor(() => expect(labels()).toHaveLength(1));
    press('kim Surname, 2 new videos, play');
    expect(app.openVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        video: expect.objectContaining({ id: 'kim-21' }),
        list: {
          videos: [expect.objectContaining({ id: 'kim-21' }), expect.objectContaining({ id: 'kim-20' })],
          from: { kind: 'climber', userId: 'kim' },
        },
        source: 'crew_ring',
      }),
    );
  });

  it('clears the ring with the history on, as soon as the server has what was watched', async () => {
    app.serverRings = [videoRing('kim', [22])];
    open();
    await waitFor(() => expect(labels()).toHaveLength(1));
    press('kim Surname, 1 new video, play');
    // Nothing on this phone decides while the server keeps count.
    expect(labels()).toEqual(['kim Surname, 1 new video, play']);
    focus(false);
    expect(app.flush).not.toHaveBeenCalled();
    focus(true);
    await waitFor(() => expect(app.flush).toHaveBeenCalledTimes(1));
    app.serverRings = [videoRing('kim', [22], { watched: [22] })];
    serverTookLooks();
    await waitFor(() => expect(labels()).toEqual(['kim Surname, nothing new, play their videos again']));
  });

  it('clears the ring with the history off, until they post again', async () => {
    app.isHistoryOff = true;
    app.serverRings = [videoRing('kim', [22])];
    open();
    await waitFor(() => expect(labels()).toHaveLength(1));
    press('kim Surname, 1 new video, play');
    expect(labels()).toEqual(['kim Surname, nothing new, play their videos again']);
    app.serverRings = [videoRing('kim', [23, 22])];
    serverTookLooks();
    await waitFor(() => expect(labels()).toEqual(['kim Surname, 1 new video, play']));
  });
});

it('a ring that gets another climber shows that one, with nothing left of the one before', () => {
  const ring = (props: Partial<Parameters<typeof CrewRing>[0]>) =>
    createElement(CrewRing, {
      userId: 'kim',
      name: 'Kim Lee',
      avatarUrl: 'https://photos/kim.jpg',
      state: 'live',
      newCount: 0,
      isOwnSession: false,
      width: 68,
      onPress: app.push,
      ...props,
    });
  const { rerender } = render(ring({}));
  rerender(ring({ userId: 'jo', name: null, avatarUrl: null, state: 'new', newCount: 3 }));
  expect(labels()).toEqual(['A climber, 3 new videos, play']);
  expect(screen.queryByText('Live')).toBeNull();
  expect(document.querySelector('[data-uri]')).toBeNull();
  press('A climber, 3 new videos, play');
  expect(app.push).toHaveBeenCalledWith('jo');
});
