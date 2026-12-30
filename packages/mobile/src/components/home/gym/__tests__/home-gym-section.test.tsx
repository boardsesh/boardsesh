// @vitest-environment jsdom
import { createElement, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { UserBoard } from '@boardsesh/shared-schema';

const world = vi.hoisted(() => ({
  board: null as unknown,
  boards: [] as unknown[],
  switchTo: (_board: unknown) => {},
  isAuthenticated: true,
  offline: false,
  compsOn: true,
  picksOn: true,
  isSure: true,
  /** What the server answers, by operation. An `Error` is a refusal. */
  answers: {} as Record<string, unknown>,
  asked: [] as { operation: string; variables: Record<string, unknown> }[],
  push: vi.fn(),
  track: vi.fn(),
  openPick: vi.fn(),
  toast: vi.fn(),
}));

/** A function, so that the mocks above everything can use it. */
function element(tag: string) {
  return ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement(tag, { 'data-testid': testID }, children);
}

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: { ios?: unknown }) => options.ios },
  DynamicColorIOS: ({ light }: { light: string }) => light,
  PlatformColor: (name: string) => name,
  View: element('div'),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ fontScale: 1, width: 390, height: 844 }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${Object.values(options).join(' ')}` : key,
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: world.push }) }));
vi.mock('../../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => ({ push: world.push }) }));
vi.mock('../../../../lib/graphql/hooks/use-home-board', () => ({
  useHomeBoard: () => {
    const [board, setBoard] = useState(world.board);
    world.switchTo = setBoard;
    return { board, boards: world.boards, isResolving: false };
  },
}));
vi.mock('../../../../lib/graphql/client', () => ({
  getHttpClient: () => ({
    request: async (document: unknown, variables: Record<string, unknown>) => {
      const operation = /query (\w+)|mutation (\w+)/.exec(String(document))?.slice(1).find(Boolean) ?? '';
      world.asked.push({ operation, variables });
      const answer = world.answers[operation];
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    },
  }),
}));
vi.mock('../../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: world.isAuthenticated, isLoading: false }),
}));
vi.mock('../../../../hooks/use-viewer-user-id', () => ({
  useViewerUserId: () => (world.isAuthenticated ? 'me' : null),
}));
vi.mock('../../../../hooks/use-board-visibility', () => ({ useIsBoardConfigVisible: () => () => true }));
vi.mock('../../../../hooks/use-is-offline', () => ({ useIsOffline: () => world.offline }));
vi.mock('../../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../../lib/comps/use-gym-comps-enabled', () => ({ useGymCompsEnabled: () => world.compsOn }));
vi.mock('../../../../lib/comps/comp-time-zone', () => ({ useCompTimeZone: () => 'UTC' }));
vi.mock('../../../../lib/gym-picks/gym-picks-flags', () => ({ useGymPicksEnabled: () => world.picksOn }));
// They hid "New here?" on Climbs.
vi.mock('../../../../lib/gym-picks/gym-picks-dismissed', () => ({
  useGymPicksDismissed: () => ({ dismissed: true, dismiss: vi.fn(), restore: vi.fn() }),
}));
vi.mock('../../../../lib/gym-picks/use-open-gym-pick', () => ({
  useOpenGymPick: (options: unknown) => (pick: unknown, position: number) => world.openPick(options, pick, position),
}));
vi.mock('../../../../lib/analytics', () => ({ track: world.track }));
vi.mock('../../../../lib/haptics', () => ({ hapticLight: vi.fn(), hapticSelection: vi.fn() }));
vi.mock('../../../../lib/clock', () => ({ nowMs: () => Date.parse('2026-12-30T12:00:00.000Z') }));
vi.mock('../../../../lib/error-reporting', () => ({ reportHandledError: vi.fn() }));
vi.mock('../../../../lib/user-reports/report-climber', () => ({ climberReportTrouble: () => 'failed' }));
vi.mock('../../../../lib/user-blocks/blocked-users', () => ({ block: vi.fn() }));
vi.mock('../../../../hooks/use-tell', () => ({ useTell: () => vi.fn() }));
vi.mock('../../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: world.toast }) }));
vi.mock('../../../../providers/dialog-provider', () => ({ useConfirm: () => async () => world.isSure }));
vi.mock('../../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../Text', () => ({ Text: element('p') }));
vi.mock('../../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../Avatar', () => ({
  Avatar: ({ name }: { name: string }) => createElement('i', { 'data-testid': 'face' }, name),
}));
vi.mock('../../../Card', () => ({
  Card: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) =>
    onPress
      ? createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel }, children)
      : createElement('div', null, children),
}));
vi.mock('../../../CardActionRow', () => ({
  CardActionRow: ({ primary }: { primary: { title: string; onPress: () => void } }) =>
    createElement('button', { onClick: primary.onPress }, primary.title),
}));
vi.mock('../../../ShelfHeader', () => ({
  SHELF_HEADER_CONTENT_GAP: 8,
  ShelfHeader: ({ title, action }: { title: string; action: { label: string; onPress: () => void } }) =>
    createElement(
      'header',
      null,
      createElement('h2', null, title),
      createElement('button', { onClick: action.onPress }, action.label),
    ),
}));
vi.mock('../../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, label),
}));
vi.mock('../../../AppMenu', () => ({
  AppMenu: ({ actions, onSelectIndex }: { actions: { label: string }[]; onSelectIndex: (index: number) => void }) =>
    actions.map(({ label }, index) =>
      createElement('button', { key: label, onClick: () => onSelectIndex(index) }, label),
    ),
}));
vi.mock('../../../gym-picks/GymPicksShelf', () => ({
  GymPicksShelf: ({
    picks,
    title,
    headerAction,
    onOpenPick,
  }: {
    picks: { playlist: { uuid: string; name: string } }[];
    title: string;
    headerAction?: ReactNode;
    onOpenPick: (pick: unknown, position: number) => void;
  }) =>
    createElement(
      'section',
      { 'data-testid': 'picks' },
      createElement('h2', null, title),
      headerAction,
      picks.map((pick, index) =>
        createElement(
          'button',
          { key: pick.playlist.uuid, onClick: () => onOpenPick(pick, index) },
          pick.playlist.name,
        ),
      ),
    ),
}));
vi.mock('../../../gym-notice/ReportGymNoticeSheet', () => ({
  default: ({ onSend }: { onSend: (report: unknown) => void }) =>
    createElement(
      'button',
      { 'data-testid': 'send-report', onClick: () => onSend({ reason: 'SPAM', note: null, alsoBlock: false }) },
      'send',
    ),
}));

import { HomeGymSection } from '../HomeGymSection';

const TITLE = 'mobile.home.sections.gym.title';
const wall = (id: string, gym: string | null) =>
  ({
    uuid: id,
    name: id,
    boardType: 'kilter',
    gymUuid: gym && `gym-${gym}`,
    gymName: gym,
    angle: 40,
  }) as unknown as UserBoard;
const NOTICE = {
  uuid: 'notice-1',
  gymUuid: 'gym-Blochaus',
  body: 'New set on the 12x12, V2 to V8.',
  createdAt: '2026-12-30T09:00:00.000Z',
  expiresAt: '2027-01-13T09:00:00.000Z',
  postedByStaff: true,
  viewerCanRemove: false,
};
const TODAY = {
  climberCount: 8,
  sendCount: 30,
  windowHours: 24,
  climbers: [
    { id: 'c1', displayName: 'Jun K', avatarUrl: null },
    { id: 'c2', displayName: 'Hana W', avatarUrl: null },
    { id: 'c3', displayName: null, avatarUrl: 'https://example.com/face.jpg' },
  ],
};
const PICK = {
  position: 0,
  isVisibleToClimbers: true,
  shownToViewer: true,
  board: { uuid: 'wall-1' },
  playlist: { uuid: 'list-1', name: 'House classics' },
};
const COMP = {
  uuid: 'comp-1',
  gymUuid: 'gym-Blochaus',
  boardUuid: 'wall-1',
  name: 'Winter knockout',
  startsAt: '2027-01-02T18:00:00.000Z',
  status: 'scheduled',
};
const EMPTY = {
  GymNotice: { gymNotice: null },
  GetGymToday: { gymToday: { climberCount: 0, sendCount: 0, windowHours: 24, climbers: [] } },
  GetGymPicksForHome: { gymPicks: [] },
  GetBoardUpcomingComp: { boardUpcomingComp: null },
};
const FULL = {
  GymNotice: { gymNotice: NOTICE },
  GetGymToday: { gymToday: TODAY },
  GetGymPicksForHome: { gymPicks: [PICK] },
  GetBoardUpcomingComp: { boardUpcomingComp: COMP },
};

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  render(createElement(QueryClientProvider, { client }, createElement(HomeGymSection)));
}
const operations = () => world.asked.map(({ operation }) => operation);
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

beforeEach(() => {
  Object.assign(world, {
    board: wall('wall-1', 'Blochaus'),
    boards: [],
    isAuthenticated: true,
    offline: false,
    compsOn: true,
    picksOn: true,
    isSure: true,
    answers: { ...FULL },
    asked: [],
  });
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('At {gym} on Home', () => {
  it('draws the notice, the picks, who climbed and the comp, each asked for once', async () => {
    show();
    await screen.findByText(`${TITLE} Blochaus`);
    expect(screen.getByText(NOTICE.body)).toBeTruthy();
    expect(screen.getByText('House classics')).toBeTruthy();
    expect(screen.getByText('Winter knockout')).toBeTruthy();
    expect(screen.getByText('mobile.home.sections.gym.today.twoAndOthers Jun K Hana W 6')).toBeTruthy();
    expect(operations().toSorted()).toEqual(['GetBoardUpcomingComp', 'GetGymPicksForHome', 'GetGymToday', 'GymNotice']);
  });

  it.each<[string, Partial<typeof EMPTY>, string]>([
    ['the notice', { GymNotice: FULL.GymNotice as never }, NOTICE.body],
    ['the picks', { GetGymPicksForHome: FULL.GetGymPicksForHome as never }, 'House classics'],
    ['who climbed', { GetGymToday: FULL.GetGymToday as never }, 'mobile.home.sections.gym.today.title'],
    ['the comp', { GetBoardUpcomingComp: FULL.GetBoardUpcomingComp as never }, 'Winter knockout'],
  ])('draws %s alone, under one title', async (_part, only, words) => {
    world.answers = { ...EMPTY, ...only };
    show();
    await screen.findByText(words);
    expect(screen.getAllByRole('heading').map(({ textContent }) => textContent)).toEqual([`${TITLE} Blochaus`]);
    const others = [NOTICE.body, 'House classics', 'mobile.home.sections.gym.today.title', 'Winter knockout'];
    expect(others.filter((other) => screen.queryByText(other))).toEqual([words]);
  });

  it('draws nothing when the gym has nothing', async () => {
    world.answers = EMPTY;
    show();
    await settle();
    expect(document.body.textContent).toBe('');
  });

  it('leaves out only the notice on a server without notices, or with its flag off', async () => {
    world.answers = { ...FULL, GymNotice: new Error('Cannot query field "gymNotice" on type "Query".') };
    show();
    await screen.findByText('Winter knockout');
    expect(screen.queryByText(NOTICE.body)).toBeNull();
    expect(screen.getByText('House classics')).toBeTruthy();
    cleanup();
    world.answers = { ...FULL, GymNotice: EMPTY.GymNotice };
    show();
    await screen.findByText('Winter knockout');
    expect(screen.queryByText(NOTICE.body)).toBeNull();
  });

  it('comes in at once, not part by part', async () => {
    let answerToday: (answer: unknown) => void = () => {};
    world.answers = {
      ...FULL,
      GetGymToday: new Promise((resolve) => {
        answerToday = resolve;
      }),
    };
    show();
    await settle();
    expect(document.body.textContent).toBe('');
    await act(async () => answerToday(FULL.GetGymToday));
    expect(await screen.findByText(NOTICE.body)).toBeTruthy();
  });

  it('never draws a climber without a name, and counts them', async () => {
    show();
    await screen.findByText('Winter knockout');
    expect(screen.getAllByTestId('face').map(({ textContent }) => textContent)).toEqual(['Jun K', 'Hana W']);
    cleanup();
    world.answers = { ...FULL, GetGymToday: { gymToday: { ...TODAY, climbers: [] } } };
    show();
    expect(await screen.findByText('mobile.home.sections.gym.today.climbers 8')).toBeTruthy();
    expect(screen.queryAllByTestId('face')).toEqual([]);
  });

  it.each<[string, () => void]>([
    ['on a home wall', () => (world.board = wall('garage', null))],
    ['at a gym that is off the map', () => (world.board = { ...wall('wall-1', 'Blochaus'), gymIsListed: false })],
    ['signed out', () => (world.isAuthenticated = false)],
    ['without a signal', () => (world.offline = true)],
  ])('asks for nothing and draws nothing %s', async (_when, set) => {
    set();
    show();
    await settle();
    expect(world.asked).toEqual([]);
    expect(document.body.textContent).toBe('');
  });

  it('asks for no comp and no picks with their switches off', async () => {
    world.compsOn = false;
    world.picksOn = false;
    show();
    await screen.findByText(NOTICE.body);
    expect(operations().toSorted()).toEqual(['GetGymToday', 'GymNotice']);
  });

  it("takes the gym from the climber's own copy of the board when the stored one lacks it", async () => {
    world.board = wall('wall-1', null);
    world.boards = [wall('wall-1', 'Blochaus')];
    show();
    expect(await screen.findByText(`${TITLE} Blochaus`)).toBeTruthy();
  });

  it('is about another gym when the board card is', async () => {
    show();
    await screen.findByText(`${TITLE} Blochaus`);
    world.asked = [];
    act(() => world.switchTo(wall('wall-2', 'Rock Cellar')));
    expect(await screen.findByText(`${TITLE} Rock Cellar`)).toBeTruthy();
    expect(screen.queryByText(`${TITLE} Blochaus`)).toBeNull();
    expect(world.asked.map(({ variables }) => variables.gymUuid ?? variables.boardUuid).toSorted()).toEqual([
      'gym-Rock Cellar',
      'gym-Rock Cellar',
      'gym-Rock Cellar',
      'wall-2',
    ]);
  });

  it('opens the gym, a pick and the comp, and says which part was tapped', async () => {
    show();
    fireEvent.click(await screen.findByText('mobile.gyms.seeGym'));
    fireEvent.click(screen.getByText('mobile.home.sections.gym.today.title'));
    fireEvent.click(screen.getByText('mobile.home.sections.gym.seeComp'));
    fireEvent.click(screen.getByText('House classics'));
    const gymPage = { pathname: '/gyms/[gym]', params: { gym: 'gym-Blochaus', returnTo: '/(tabs)/home' } };
    expect(world.push.mock.calls.map(([href]) => href)).toEqual([
      gymPage,
      gymPage,
      { pathname: '/gyms/comps/watch', params: { compUuid: 'comp-1', boardUuid: 'wall-1' } },
    ]);
    expect(world.openPick).toHaveBeenCalledWith(
      { surface: 'home', stack: 'root' },
      { board: PICK.board, playlistUuid: 'list-1' },
      0,
    );
    expect(world.track.mock.calls).toEqual(
      ['gym', 'today', 'comp', 'pick'].map((target) => ['Home Section Tapped', { section: 'gym', target }]),
    );
  });
});

describe("the notice's menu", () => {
  it('reports for a climber: gone at once, and the sheet stays', async () => {
    world.answers = { ...EMPTY, GymNotice: FULL.GymNotice, ReportGymNotice: { reportGymNotice: true } };
    show();
    fireEvent.click(await screen.findByText('mobile.gymNotice.report.title'));
    expect(screen.queryByText('mobile.gymNotice.remove.action')).toBeNull();
    const send = await screen.findByTestId('send-report');
    world.answers.GymNotice = EMPTY.GymNotice;
    fireEvent.click(send);
    await waitFor(() => expect(screen.queryByText(NOTICE.body)).toBeNull());
    expect(screen.getByTestId('send-report')).toBeTruthy();
    await settle();
    expect(world.asked.find(({ operation }) => operation === 'ReportGymNotice')?.variables).toEqual({
      noticeUuid: 'notice-1',
      reason: 'SPAM',
      note: null,
    });
    expect(screen.queryByText(NOTICE.body)).toBeNull();
  });

  it('puts the notice back when the report did not go through', async () => {
    world.answers = { ...EMPTY, GymNotice: FULL.GymNotice, ReportGymNotice: new Error('down') };
    show();
    fireEvent.click(await screen.findByText('mobile.gymNotice.report.title'));
    fireEvent.click(await screen.findByTestId('send-report'));
    await settle();
    expect(screen.getByText(NOTICE.body)).toBeTruthy();
  });

  it('removes for whoever may, once they said so', async () => {
    const mine = { gymNotice: { ...NOTICE, viewerCanRemove: true } };
    world.answers = { ...EMPTY, GymNotice: mine, RemoveGymNotice: { removeGymNotice: true } };
    world.isSure = false;
    show();
    const remove = await screen.findByText('mobile.gymNotice.remove.action');
    expect(within(document.body).queryByText('mobile.gymNotice.report.title')).toBeNull();
    fireEvent.click(remove);
    await settle();
    expect(operations()).not.toContain('RemoveGymNotice');
    world.isSure = true;
    fireEvent.click(remove);
    world.answers.GymNotice = EMPTY.GymNotice;
    await settle();
    expect(world.asked.find(({ operation }) => operation === 'RemoveGymNotice')?.variables).toEqual({
      gymUuid: 'gym-Blochaus',
    });
    expect(screen.queryByText(NOTICE.body)).toBeNull();
  });

  it('says so and keeps the notice when removing it failed', async () => {
    const mine = { gymNotice: { ...NOTICE, viewerCanRemove: true } };
    world.answers = { ...EMPTY, GymNotice: mine, RemoveGymNotice: new Error('down') };
    show();
    fireEvent.click(await screen.findByText('mobile.gymNotice.remove.action'));
    await settle();
    expect(world.toast).toHaveBeenCalledWith('mobile.gymNotice.remove.failed', 'error');
    expect(screen.getByText(NOTICE.body)).toBeTruthy();
  });
});
