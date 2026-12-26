// @vitest-environment jsdom
//
// Home's Climb later (#6002) over the real saves store, the real SQLite read and
// the real list hook, with real climbs on real boards.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import type { GetSmartPlaylistInput } from '@boardsesh/graphql/operations/playlists';
import { markUserDataComplete, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { PlaylistsAdapterProvider, type PlaylistsAdapter } from '@boardsesh/playlists-react';
import type { Climb } from '@boardsesh/queue';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn() },
  openPlayDrawer: vi.fn(),
  openClimb: vi.fn(),
  track: vi.fn(),
  request: vi.fn(),
  getDatabase: vi.fn(),
  ticks: undefined as unknown[] | undefined,
  tickReads: [] as boolean[],
  isFocused: true,
  activeBoard: null as Record<string, unknown> | null,
}));

vi.mock('expo-router', () => ({ useIsFocused: () => mocks.isFocused, useRouter: () => mocks.router }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { angle?: number; count?: number }) => {
      const told = options?.angle ?? options?.count;
      return told === undefined ? key : `${key.split('.').at(-1)}(${told})`;
    },
  }),
}));
vi.mock('../../../db', () => ({ getDatabaseHandle: mocks.getDatabase }));
vi.mock('../use-activity-ticks', () => ({
  useActivityTicksRead: (enabled: boolean) => {
    mocks.tickReads.push(enabled);
    return { ticks: enabled ? mocks.ticks : undefined, isLoading: false };
  },
}));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: (enabled: boolean) => ({ userId: enabled ? 'viewer' : undefined, isLoading: false }),
}));
vi.mock('../../../hooks/use-display-grade', () => ({
  useDisplayGrade: () => ({ resolveGrade: (climb: Climb) => ({ label: climb.difficulty }) }),
}));
vi.mock('../../../lib/app-visibility', () => ({ useIsAppBackgrounded: () => false }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useOfflineDownloadsEnabled: () => true }));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: mocks.activeBoard, isPending: false }),
}));
vi.mock('../../../lib/analytics', () => ({ track: mocks.track }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../lib/open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer: mocks.openClimb }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => mocks.router }));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ openPlayDrawer: mocks.openPlayDrawer }),
}));
vi.mock('../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../HomeSectionFrame', () => ({
  HomeSectionFrame: ({ title, testID, children }: { title: string; testID: string; children?: ReactNode }) =>
    createElement('section', { 'data-testid': testID, 'aria-label': title }, children),
}));
vi.mock('../HomeSeeAllRow', () => ({
  HomeSeeAllRow: ({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) =>
    createElement('button', { onClick: onPress, 'data-testid': testID }, label),
}));
vi.mock('../../ClimbListThumbnail', () => ({
  ClimbListThumbnail: ({ boardName, sizeId, mirrored }: { boardName: string; sizeId: number; mirrored?: boolean }) =>
    createElement('i', { 'data-testid': 'art' }, `${boardName} ${sizeId}${mirrored ? ' mirrored' : ''}`),
}));
vi.mock('../../ArtRow', () => ({
  ArtRow: (row: {
    art: ReactNode;
    title: string;
    subtitle: string;
    accessibilityLabel: string;
    onPress: () => void;
    testID: string;
  }) =>
    createElement(
      'button',
      { onClick: row.onPress, 'data-testid': row.testID, title: row.title, 'aria-label': row.accessibilityLabel },
      row.art,
      createElement('span', null, row.subtitle),
    ),
}));

import { STORY_BOARDS } from '../../../dev/fixtures/boards';
import { toQueueClimbs } from '../../../lib/climb-types';
import { HomeClimbLaterSection } from '../HomeClimbLaterSection';

const HOMEWALL = STORY_BOARDS['kilter-homewall-7x10'];
const TENSION = STORY_BOARDS['tension-2-mirror'];
const MOONBOARD = STORY_BOARDS['moonboard-2024'];
const climbOf = (fixture: typeof HOMEWALL, index = 0): Climb => ({
  ...toQueueClimbs(fixture.climbs)[index],
  boardType: fixture.board.boardName,
  layoutId: fixture.board.layoutId,
});
const homewallClimb = climbOf(HOMEWALL);
const otherHomewallClimb = climbOf(HOMEWALL, 1);
const tensionClimb = climbOf(TENSION);
const moonboardClimb = climbOf(MOONBOARD);

const savedAt = (hour: number) => `2026-12-01T${String(hour).padStart(2, '0')}:00:00.000Z`;
const saveOf = (climb: Climb, hour: number, angle: number | null = 40, isSent = false): ClimbLaterSave => ({
  boardType: climb.boardType ?? '',
  climbUuid: climb.uuid,
  angle,
  isMirror: false,
  savedAt: savedAt(hour),
  isSent,
});
const hold = (...saves: ClimbLaterSave[]) =>
  act(() => climbLaterStore.replaceAll(saves, climbLaterStore.getWriteStamp()));

let db: TestSqliteDb;
async function onPhone(climb: Climb, angle = 40) {
  await db.runAsync(
    `INSERT INTO board_climbs (uuid, board_type, layout_id, name, setter_username, user_id, is_draft, is_listed, is_hidden,
       retired_by_reset, frames, frames_count, compatible_size_ids)
     VALUES (?, ?, ?, ?, 'setter', 'setter', 0, 1, 0, 0, ?, 1, NULL)`,
    [climb.uuid, climb.boardType ?? '', climb.layoutId ?? 0, climb.name, climb.frames],
  );
  await db.runAsync(
    `INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty, difficulty_average, ascensionist_count, quality_average)
     VALUES (?, ?, ?, 18, 18, 10, 3)`,
    [climb.boardType ?? '', climb.uuid, angle],
  );
}

let client: QueryClient;
const adapter = { executeGraphQL: mocks.request, recents: {} } as unknown as PlaylistsAdapter;
const show = (projectsShow = true) => {
  const tree = (isProjectsOn: boolean) =>
    createElement(
      QueryClientProvider,
      { client },
      createElement(
        PlaylistsAdapterProvider,
        { value: adapter, children: null },
        createElement(HomeClimbLaterSection, { projectsShow: isProjectsOn }),
      ),
    );
  const { rerender } = render(tree(projectsShow));
  // The section is memoised, and a changed mock tells it nothing. A changed prop does.
  return { withProjects: (isProjectsOn: boolean) => rerender(tree(isProjectsOn)) };
};
const serverLists = (climbs: Climb[], notOnPhoneCount?: number) =>
  mocks.request.mockResolvedValue({
    smartPlaylist: { meta: {}, climbs, totalCount: climbs.length, hasMore: false, notOnPhoneCount },
  });

const rowId = (climb: Climb) => `home-climb-later-${climb.uuid}`;
const rows = () =>
  screen
    .queryAllByTestId(/^home-climb-later-(?!all)/)
    .map((element) => element.getAttribute('data-testid')?.replace('home-climb-later-', ''));
const section = () => screen.queryByTestId('home-section-climb-later');
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));

beforeEach(async () => {
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'viewer');
  await markUserDataComplete(db);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  climbLaterStore.reset();
  vi.clearAllMocks();
  mocks.getDatabase.mockImplementation(() => db);
  mocks.request.mockReset().mockRejectedValue(new Error('no signal'));
  mocks.ticks = [];
  mocks.tickReads = [];
  mocks.isFocused = true;
  mocks.activeBoard = { boardType: HOMEWALL.board.boardName, ...HOMEWALL.board };
});
afterEach(() => {
  cleanup();
  client.clear();
  climbLaterStore.reset();
  db.close();
});

describe('draws nothing and asks for nothing', () => {
  const expectNoWork = async () => {
    show();
    await settle();
    expect(section()).toBeNull();
    expect(mocks.getDatabase).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(mocks.tickReads).not.toContain(true);
  };

  it('with nothing saved', async () => {
    hold();
    await expectNoWork();
  });

  it('with every climb on the list sent', async () => {
    hold(saveOf(homewallClimb, 2, 40, true), saveOf(tensionClimb, 1, 30, true));
    await expectNoWork();
  });

  it('signed out, and before the saves are read', async () => {
    await expectNoWork();
  });

  it('on a server without Climb later, whatever this phone still holds', async () => {
    hold(saveOf(homewallClimb, 1));
    act(() => climbLaterStore.markUnsupported());
    await expectNoWork();
  });
});

describe('the rows', () => {
  it('are the last three saves, each on its board with its angle, with no request', async () => {
    await Promise.all([homewallClimb, otherHomewallClimb, tensionClimb, moonboardClimb].map((climb) => onPhone(climb)));
    hold(
      saveOf(otherHomewallClimb, 1),
      saveOf(moonboardClimb, 2, 25),
      saveOf(tensionClimb, 4, 30),
      saveOf(homewallClimb, 3, 20),
    );
    show();
    await waitFor(() => expect(rows()).toEqual([tensionClimb.uuid, homewallClimb.uuid, moonboardClimb.uuid]));
    const texts = screen.getAllByTestId(/^home-climb-later-(?!all)/).map((row) => row.textContent);
    // Saved at 30, graded at 40: the grade says so. The climber's own board opens at its own 40.
    expect(texts[0]).toMatch(/^tension \d+.+ setAngleMarker\(40\) · [^·]+\nsavedAt\(30\)$/);
    expect(texts[1]).toMatch(new RegExp(`^kilter ${HOMEWALL.board.sizeId}.+ · [^·]+\nsavedAt\\(20\\)$`));
    expect(texts[1]).not.toContain('setAngleMarker');
    expect(texts[2]).toMatch(/^moonboard \d+.+ · [^·]+\nsavedAt\(25\)$/);
    // Spoken as one sentence, with no line break or separator in it.
    expect(screen.getByTestId(rowId(homewallClimb)).getAttribute('aria-label')).toMatch(
      new RegExp(`^${homewallClimb.name}, [^·\\n]+, [^·\\n]+, savedAt\\(20\\)$`),
    );
    expect(screen.getByTestId('home-climb-later-all').textContent).toBe('seeAllCount(4)');
    await settle();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('lose a climb once it is sent, and the next save takes its place, with no request', async () => {
    const climbs = [homewallClimb, otherHomewallClimb, tensionClimb, moonboardClimb];
    await Promise.all(climbs.map((climb) => onPhone(climb)));
    hold(...climbs.map((climb, index) => saveOf(climb, 10 - index)));
    show();
    await waitFor(() => expect(rows()).toHaveLength(3));
    act(() => climbLaterStore.noteTick({ boardType: 'kilter', climbUuid: homewallClimb.uuid }, { status: 'send' }));
    // At once: the climbs were read already.
    expect(rows()).toEqual([otherHomewallClimb.uuid, tensionClimb.uuid, moonboardClimb.uuid]);
    // See all still opens on all four: the sent climb stays on the list.
    expect(screen.getByTestId('home-climb-later-all').textContent).toBe('seeAllCount(4)');
    await settle();
    expect(rows()).toHaveLength(3);
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('are only the climbs not sent yet, however new the sent ones are', async () => {
    const climbs = [homewallClimb, otherHomewallClimb, tensionClimb, moonboardClimb];
    await Promise.all(climbs.map((climb) => onPhone(climb)));
    hold(
      saveOf(homewallClimb, 10, 40, true),
      saveOf(otherHomewallClimb, 9, 40, true),
      saveOf(tensionClimb, 8),
      saveOf(moonboardClimb, 7),
    );
    show();
    await waitFor(() => expect(rows()).toEqual([tensionClimb.uuid, moonboardClimb.uuid]));
    expect(screen.getByTestId('home-climb-later-all').textContent).toBe('seeAllCount(4)');
    await settle();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('leave out what Back to your projects shows, and only while it is on Home', async () => {
    await onPhone(homewallClimb);
    await onPhone(tensionClimb);
    const attempt = (climb: Climb) => ({
      boardType: climb.boardType,
      climbUuid: climb.uuid,
      status: 'attempt',
      climbedAt: savedAt(1),
      attemptCount: 2,
      angle: 40,
    });
    mocks.ticks = [attempt(homewallClimb)];
    hold(saveOf(homewallClimb, 2), saveOf(tensionClimb, 1));
    show();
    await waitFor(() => expect(rows()).toEqual([tensionClimb.uuid]));
    expect(screen.getByTestId('home-climb-later-all').textContent).toBe('seeAllCount(2)');

    cleanup();
    show(false);
    await waitFor(() => expect(rows()).toEqual([homewallClimb.uuid, tensionClimb.uuid]));
    expect(mocks.tickReads.at(-1)).toBe(false);

    // Nothing to add to the projects above it.
    cleanup();
    mocks.ticks = [attempt(homewallClimb), attempt(tensionClimb)];
    show();
    await settle();
    expect(section()).toBeNull();
  });
});

describe('a climb this phone has no copy of', () => {
  it('comes from the list’s own request', async () => {
    await onPhone(homewallClimb);
    serverLists([tensionClimb, homewallClimb]);
    hold(saveOf(tensionClimb, 2, 30), saveOf(homewallClimb, 1));
    show();
    await waitFor(() => expect(rows()).toEqual([tensionClimb.uuid, homewallClimb.uuid]));
    const [, variables] = mocks.request.mock.calls[0] as [string, { input: GetSmartPlaylistInput }];
    expect(variables.input).toMatchObject({
      type: 'CLIMB_LATER',
      userId: 'viewer',
      activeBoardName: 'kilter',
      activeAngle: 40,
    });
    expect(mocks.request).toHaveBeenCalledOnce();
  });

  it('is not asked for while Home is off screen', async () => {
    serverLists([tensionClimb]);
    hold(saveOf(tensionClimb, 1));
    mocks.isFocused = false;
    const { withProjects } = show();
    await settle();
    expect(mocks.request).not.toHaveBeenCalled();
    mocks.isFocused = true;
    withProjects(false);
    await waitFor(() => expect(rows()).toEqual([tensionClimb.uuid]));

    // A session logged on another tab marks the list stale each time. It waits.
    mocks.isFocused = false;
    withProjects(true);
    await act(() => client.invalidateQueries({ queryKey: ['smartPlaylist', 'CLIMB_LATER'] }));
    expect(mocks.request).toHaveBeenCalledOnce();
    expect(rows()).toEqual([tensionClimb.uuid]);
  });

  it('is left out with no signal, and the climbs further down fill the rows', async () => {
    await onPhone(homewallClimb);
    await onPhone(otherHomewallClimb);
    await onPhone(moonboardClimb);
    const further = [homewallClimb, otherHomewallClimb, moonboardClimb];
    hold(saveOf(tensionClimb, 9), ...further.map((climb, index) => saveOf(climb, 8 - index)));
    show();
    await waitFor(() => expect(rows()).toEqual(further.map((climb) => climb.uuid)));
    expect(screen.getByTestId('home-climb-later-all').textContent).toBe('seeAllCount(4)');
  });

  it('leaves See all alone when none of them is here, and says nothing about how many', async () => {
    // As the phone answers the list's request with no signal: nothing, and one it lacks.
    serverLists([], 1);
    hold(saveOf(tensionClimb, 1));
    show();
    await waitFor(() => expect(section()).not.toBeNull());
    expect(rows()).toEqual([]);
    expect(screen.getByTestId('home-climb-later-all').textContent).toBe('mobile.home.sections.climbLater.seeAll');

    // The same when the request failed outright.
    cleanup();
    client.clear();
    mocks.request.mockRejectedValue(new Error('no signal'));
    show();
    await waitFor(() => expect(section()).not.toBeNull());
  });

  it('draws nothing when the server no longer lists it either', async () => {
    serverLists([]);
    hold(saveOf(tensionClimb, 1));
    show();
    await waitFor(() => expect(mocks.request).toHaveBeenCalled());
    await settle();
    expect(section()).toBeNull();
  });
});

describe('a tap', () => {
  it('opens the climb at the angle it was saved at, on its own board, and is counted', async () => {
    await onPhone(tensionClimb);
    hold(saveOf(tensionClimb, 1, 30));
    show();
    fireEvent.click(await screen.findByTestId(rowId(tensionClimb)));
    const [args, deps] = mocks.openClimb.mock.calls[0];
    expect(args).toMatchObject({
      kind: 'climb',
      climb: { uuid: tensionClimb.uuid, angle: 30 },
      boardConfig: { boardName: 'tension', layoutId: tensionClimb.layoutId, angle: 30 },
    });
    expect(deps).toEqual({ openPlayDrawer: mocks.openPlayDrawer, router: mocks.router });
    expect(mocks.track).toHaveBeenCalledExactlyOnceWith(SHARED_EVENTS.HomeSectionTapped, {
      section: 'climbLater',
      target: 'climb',
    });
  });

  it('opens a climb that goes on the climber’s board there, at the angle it is set to', async () => {
    await onPhone(homewallClimb);
    hold(saveOf(homewallClimb, 1, 20));
    show();
    fireEvent.click(await screen.findByTestId(rowId(homewallClimb)));
    expect(mocks.openClimb.mock.calls[0][0].boardConfig).toEqual(HOMEWALL.board);
  });

  it('on See all opens the list, with its anchor, and is counted', async () => {
    await onPhone(homewallClimb);
    hold(saveOf(homewallClimb, 1));
    show();
    fireEvent.click(await screen.findByTestId('home-climb-later-all'));
    expect(mocks.router.push).toHaveBeenCalledExactlyOnceWith(
      { pathname: '/(tabs)/discover/smart/[type]', params: { type: 'CLIMB_LATER', source: 'home' } },
      { withAnchor: true },
    );
    expect(mocks.track).toHaveBeenCalledExactlyOnceWith(SHARED_EVENTS.HomeSectionTapped, {
      section: 'climbLater',
      target: 'all',
    });
  });
});
