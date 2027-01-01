// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClimbVideoCount } from '../../../lib/video-post/climb-video-requests';
import type { ProjectBeta } from '../project-beta';

type Pressed = { children?: ReactNode; onPress?: () => void; testID?: string; accessibilityLabel?: string };

const phone = vi.hoisted(() => ({
  isAuthenticated: true,
  isSigningIn: false,
  canWatch: true,
  isOffline: false,
  isFocused: true,
  focusListeners: new Set<() => void>(),
  isHistoryOff: false,
  projects: [] as unknown[],
  asked: [] as unknown[],
  answers: [] as unknown[],
  flush: vi.fn(),
  sent: new Set<(videoIds: readonly string[]) => void>(),
  generation: 1,
  openVideo: vi.fn(),
  openClimb: vi.fn(),
  track: vi.fn(),
}));
const disk = vi.hoisted(() => new Map<string, string>());

vi.mock('react-native', () => ({
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => disk.get(key),
    set: (key: string, saved: string) => void disk.set(key, saved),
    remove: (key: string) => disk.delete(key),
  }),
}));
vi.mock('expo-router', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    phone.focusListeners.add(listener);
    return () => void phone.focusListeners.delete(listener);
  };
  return { useIsFocused: () => useSyncExternalStore(subscribe, () => phone.isFocused) };
});
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      [key.split('.').at(-1), ...Object.values(options ?? {})].join(' '),
  }),
}));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: phone.isAuthenticated, isLoading: phone.isSigningIn }),
}));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => phone.generation }));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: 'alex', isLoading: false }),
}));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => phone.isOffline }));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: () => 'V6', formatGradeByDifficultyId: () => 'V6' }),
}));
vi.mock('../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canWatch: phone.canWatch }),
}));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({
  climbVideoCounts: async (climbs: unknown) => {
    phone.asked.push(climbs);
    return phone.answers;
  },
}));
vi.mock('../../../lib/video-watches/video-watches', () => ({
  onWatchesSent: (listener: (videoIds: readonly string[]) => void) => {
    phone.sent.add(listener);
    return () => phone.sent.delete(listener);
  },
  videoWatches: {
    flush: phone.flush,
    get thinksItIsOff() {
      return phone.isHistoryOff;
    },
  },
}));
vi.mock('../use-shown-projects', () => ({
  NO_PROJECTS: [],
  useLatestProjects: (enabled: boolean) => (enabled ? phone.projects : undefined),
}));
vi.mock('../use-project-climbs', () => ({ projectKey: (board: string, climb: string) => `${board} ${climb}` }));
vi.mock('../../../lib/analytics', () => ({ track: phone.track }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../lib/open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer: phone.openClimb }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => ({}) }));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer: vi.fn() }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../theme/ios-colors', () => ({ iosSystemColors: {} }));
vi.mock('../../../theme/tokens', () => ({ spacing: {}, borderRadius: {} }));
vi.mock('../../video-player/open-video', () => ({ openVideo: phone.openVideo }));
vi.mock('../../climb-videos/HostedVideoCard', () => ({
  HostedVideoCard: ({ video, onOpen }: { video: { id: string }; onOpen: (video: unknown) => void }) =>
    createElement('button', { 'data-testid': 'still', onClick: () => onOpen(video) }, video.id),
}));
vi.mock('../../climb-videos/VideoCardFace', () => ({ VideoCardFace: () => null }));
vi.mock('../../art-slot', () => ({ ART_SLOTS: { regular: { width: 44 } } }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: Pressed) => createElement('p', null, children) }));
vi.mock('../../Card', () => ({ Card: ({ children }: Pressed) => createElement('div', null, children) }));
vi.mock('../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children }: Pressed) => createElement('div', null, children),
}));
vi.mock('../../profile/ProfileGradePill', () => ({
  ProfileGradePill: ({ grade }: { grade: string }) => createElement('b', null, grade),
}));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, title),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress, testID }: Pressed) =>
    createElement('button', { onClick: onPress, 'data-testid': testID }, children),
}));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({ accessibilityLabel, onPress, testID }: Pressed) =>
    createElement('button', { onClick: onPress, 'data-testid': testID }, accessibilityLabel),
}));
vi.mock('../HomeSectionFrame', () => ({
  HomeSectionFrame: ({ children, testID }: Pressed) => createElement('section', { 'data-testid': testID }, children),
}));

import { HomeProjectBetaSection } from '../HomeProjectBetaSection';
import { forgetProjectBetaSeen } from '../../../lib/project-beta-seen';
import { useProjectBeta, useProjectNewBeta } from '../use-project-beta';
import { answer, project, video } from './project-beta-fixture';

const EARLY = '2026-12-11T10:00:00.000Z';
const LATE = '2026-12-20T10:00:00.000Z';
let client: QueryClient;
const inClient = (of: ReactNode) => createElement(QueryClientProvider, { client }, of);
const section = () => inClient(createElement(HomeProjectBetaSection));
const shown = () => screen.queryByTestId('home-section-project-beta');
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const serve = (...answers: ClimbVideoCount[]) => {
  phone.answers = answers;
};

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  forgetProjectBetaSeen();
  Object.assign(phone, {
    isAuthenticated: true,
    isSigningIn: false,
    canWatch: true,
    isOffline: false,
    isFocused: true,
    isHistoryOff: false,
    generation: 1,
    asked: [],
  });
  phone.projects = [project('one'), project('two')];
  serve(answer('one', [video('a', EARLY)]), answer('two', [video('b', LATE), video('c', EARLY)]));
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('new beta for your projects', () => {
  it('puts the newest on the card with its climbers, and the other in a row, from one request', async () => {
    render(section());
    await waitFor(() => expect(shown()).not.toBeNull());
    expect(screen.getByTestId('still').textContent).toBe('b');
    expect(shown()?.textContent).toContain('newVideos 2');
    expect(shown()?.textContent).toContain('Climber b, Climber c');
    expect(screen.getByTestId('home-project-beta-one').textContent).toContain('newVideos 1');
    expect(phone.asked).toHaveLength(1);
  });

  it('shows three projects at most', async () => {
    const names = ['one', 'two', 'three', 'four'];
    phone.projects = names.map((name) => project(name));
    serve(...names.map((name) => answer(name, [video(name, LATE)])));
    render(section());
    await waitFor(() => expect(screen.queryAllByTestId(/^home-project-beta-(?!climb)/)).toHaveLength(2));
  });

  it('draws nothing when nothing is new', async () => {
    serve(answer('one', []), answer('two', [video('b', LATE)], { unwatchedCount: 0 }));
    const { container } = render(section());
    await waitFor(() => expect(phone.asked).toHaveLength(1));
    await settle();
    expect(container.innerHTML).toBe('');
  });

  it.each([
    { isAuthenticated: false },
    { isSigningIn: true },
    { canWatch: false },
    { isOffline: true },
    { projects: [] },
  ])('asks nothing with %o', async (without) => {
    Object.assign(phone, without);
    const { container } = render(section());
    await settle();
    expect([phone.asked, container.innerHTML]).toEqual([[], '']);
  });

  it('asks nothing for a section that is switched off', async () => {
    const seen: (readonly ProjectBeta[])[] = [];
    const Hidden = () => {
      seen.push(useProjectBeta(false));
      return null;
    };
    render(inClient(createElement(Hidden)));
    await settle();
    expect([phone.asked, seen.at(-1)]).toEqual([[], []]);
  });

  it('plays the climb that the video is on, which a merged project is not', async () => {
    serve(answer('one', [video('a', LATE, { climbUuid: 'kept', climbName: 'Kept' })]));
    render(section());
    fireEvent.click(await screen.findByText('watch'));
    expect(phone.openVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        video: expect.objectContaining({ id: 'a' }),
        list: {
          videos: [expect.objectContaining({ id: 'a' })],
          from: { kind: 'climb', boardName: 'kilter', uuid: 'kept', name: 'Kept' },
        },
        source: 'home_project_beta',
      }),
    );
    fireEvent.click(screen.getByTestId('home-project-beta-climb'));
    expect(phone.openClimb).toHaveBeenCalledWith(expect.objectContaining({ climbUuid: 'kept' }), expect.anything());
  });

  it('names, shows and plays what they did not watch when a part was watched', async () => {
    phone.projects = [project('one')];
    const videos = [video('new', EARLY), video('seen', LATE), video('older', EARLY)];
    serve(answer('one', videos, { count: 6, unwatchedCount: 1, newSinceCount: 6 }));
    render(section());
    fireEvent.click(await screen.findByText('watch'));
    expect(screen.getByTestId('still').textContent).toBe('new');
    expect(shown()?.textContent).toContain('newVideos 1Climber new');
    expect(shown()?.textContent).not.toContain('Climber seen');
    expect(phone.openVideo).toHaveBeenCalledWith(
      expect.objectContaining({ video: expect.objectContaining({ id: 'new' }) }),
    );
  });

  it('names three climbers when more than three videos are new', async () => {
    phone.projects = [project('one')];
    const videos = ['a', 'b', 'c'].map((id) => video(id, LATE));
    serve(answer('one', videos, { count: 9, unwatchedCount: 7, newSinceCount: 9 }));
    render(section());
    await waitFor(() => expect(shown()?.textContent).toContain('newVideos 7Climber a, Climber b, Climber c'));
  });

  it('finds the new beta of one project, also a merged one, on its own board', async () => {
    phone.projects = [project('one'), project('two'), project('old')];
    const merged = [video('a', EARLY)];
    serve(answer('one', merged), answer('two', []), answer('old', merged));
    const Tile = ({ board, climb }: { board: string; climb: string }) => {
      const asked = { ...project(climb), latest: { ...project(climb).latest, boardType: board } };
      return createElement('i', null, `${board} ${climb} ${useProjectNewBeta(asked) !== null}`);
    };
    const tiles = ['kilter one', 'kilter two', 'kilter old', 'tension one'].map((key) => {
      const [board, climb] = key.split(' ');
      return createElement(Tile, { key, board, climb });
    });
    render(inClient(createElement('div', null, tiles)));
    expect(await screen.findByText('kilter one true')).toBeTruthy();
    expect(screen.getByText('kilter old true')).toBeTruthy();
    expect(screen.getByText('kilter two false')).toBeTruthy();
    expect(screen.getByText('tension one false')).toBeTruthy();
    expect(phone.asked).toHaveLength(1);
  });
});

describe('after they watched', () => {
  const watchAndComeBack = async () => {
    render(section());
    fireEvent.click(await screen.findByText('watch'));
    phone.flush.mockClear();
    for (const isFocused of [false, true]) {
      act(() => {
        phone.isFocused = isFocused;
        phone.focusListeners.forEach((listener) => listener());
      });
    }
  };

  it('is off at once without a watch history, by a mark on this phone', async () => {
    phone.isHistoryOff = true;
    phone.projects = [project('two')];
    await watchAndComeBack();
    await waitFor(() => expect(shown()).toBeNull());
    expect(phone.flush).not.toHaveBeenCalled();
  });

  it('sends what they watched, and asks again once the server has it', async () => {
    phone.projects = [project('two')];
    await watchAndComeBack();
    await waitFor(() => expect(phone.flush).toHaveBeenCalled());
    expect(shown()).not.toBeNull();
    serve(answer('two', [video('b', LATE), video('c', EARLY)], { unwatchedCount: 1 }));
    act(() => phone.sent.forEach((listener) => listener(['b'])));
    await waitFor(() => expect(shown()?.textContent).toContain('newVideos 1'));
    await settle();
    // No mark either, which would be another question.
    expect([phone.asked.length, disk.size]).toEqual([2, 0]);
  });

  it('is off too when the history was switched off on another phone', async () => {
    phone.projects = [project('two')];
    await watchAndComeBack();
    act(() => phone.sent.forEach((listener) => listener(['b'])));
    await waitFor(() => expect(shown()).toBeNull());
  });

  it('stays when the server took a look at another video only', async () => {
    phone.projects = [project('two')];
    await watchAndComeBack();
    act(() => phone.sent.forEach((listener) => listener(['elsewhere'])));
    await waitFor(() => expect(phone.asked).toHaveLength(2));
    await settle();
    expect(shown()).not.toBeNull();
    // It was not forgotten either: their look at this one can still come.
    act(() => phone.sent.forEach((listener) => listener(['b'])));
    await waitFor(() => expect(shown()).toBeNull());
  });

  it('marks nothing for the account that signs in next', async () => {
    phone.projects = [project('two')];
    await watchAndComeBack();
    act(() => {
      phone.generation = 2;
      phone.isFocused = false;
      phone.focusListeners.forEach((listener) => listener());
    });
    act(() => phone.sent.forEach((listener) => listener(['b'])));
    await settle();
    await settle();
    expect(disk.size).toBe(0);
  });
});
