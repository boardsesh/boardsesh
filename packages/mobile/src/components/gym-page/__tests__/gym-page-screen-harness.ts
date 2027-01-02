// The gym page screen under test: one set of stand-ins for its blocks and I/O,
// shared by the screen's test files. Import it before `../GymPageScreen`.
//
// The blocks themselves are stubs that expose their props, so the tests pin
// which blocks the page draws, in what order, and where their actions lead.
// The decisions behind the order are covered by gym-page-view-model.test.ts.
import { beforeEach, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { createElement, type ReactElement, type ReactNode } from 'react';
import type { Gym, UserBoard } from '@boardsesh/shared-schema';
import { makeBoard, makeGym } from './gym-page-screen-fixtures';

type Children = { children?: ReactNode };
type ButtonProps = { title: string; onPress: () => void };
type ListItem = { kind: string; key: string };
type StaffToolsProps = { shareTools: string[]; tools: string[]; actions: Actions };
type Actions = {
  onClaim: () => void;
  onSignIn: () => void;
  onStaffTool: (tool: string) => void;
  onStartRow: (row: string) => void;
  onSetUpBoard: () => void;
};

export const routerMock = {
  push: vi.fn(),
  back: vi.fn(),
  replace: vi.fn(),
  canGoBack: vi.fn(() => true),
  setParams: vi.fn(),
  dismissTo: vi.fn(),
};
export const trackMock = vi.fn();
export const openUrlMock = vi.fn().mockResolvedValue(true);
export const scrollToIndex = vi.fn();
export const shareGymMock = vi.fn();
export const headerCapture = { accessory: null as ReactElement | null };
export const screenOptions = { title: undefined as string | undefined };

export const state = {
  params: { gym: 'gym-uuid-1' } as Record<string, string | undefined>,
  segments: ['gyms', '[gym]'] as string[],
  isAuthenticated: true,
  authLoading: false,
  profileId: 'climber-1' as string | undefined,
  gymQuery: {
    data: undefined as Gym | null | undefined,
    status: 'success' as 'pending' | 'error' | 'success',
    fetchStatus: 'idle' as 'fetching' | 'paused' | 'idle',
    error: null as unknown,
    isPending: false,
    refetch: vi.fn(),
  },
  boards: {
    data: [] as UserBoard[] | undefined,
    isPending: false,
    isError: false,
    refetch: vi.fn().mockResolvedValue(undefined),
  },
  offline: { isOffline: false, isBlocked: false, reason: null as string | null },
  reportAction: null as { open: () => void; sheet: ReactNode } | null,
  boardSheets: null as ReactNode,
  wizard: false,
  notice: { up: null as { body: string } | null, canPost: false },
  noticeRead: vi.fn(),
  wifi: { ssid: null as string | null, canShare: false },
  wifiRead: vi.fn(),
};

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children, testID }: Children & { testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
}));

vi.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options: { title?: string } }) => {
      screenOptions.title = options.title;
      return null;
    },
  },
  useRouter: () => routerMock,
  useLocalSearchParams: () => state.params,
  useSegments: () => state.segments,
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));
vi.mock('../../../hooks/use-gym-share-action', () => ({ useGymShareAction: () => shareGymMock }));
const picksFlagsOn = { useGymPicksEditorOpen: () => true };
vi.mock('../../../lib/gym-picks/gym-picks-flags', () => picksFlagsOn);
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));

vi.mock('@shopify/flash-list', () => ({
  FlashList: (props: {
    data: ListItem[];
    renderItem: (info: { item: ListItem }) => ReactNode;
    ref?: { current: unknown };
  }) => {
    if (props.ref) {
      props.ref.current = { scrollToIndex };
    }
    return createElement(
      'div',
      { 'data-testid': 'list' },
      props.data.map((item) => createElement('div', { key: item.key }, props.renderItem({ item }))),
    );
  },
}));

vi.mock('../../../hooks/use-stack-screen-options', () => ({ useStackScreenOptions: () => ({}) }));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../hooks/use-header-actions', () => ({
  useHeaderActions: ({ trailingAccessory }: { trailingAccessory?: ReactElement | null }) => {
    headerCapture.accessory = trailingAccessory ?? null;
  },
}));
vi.mock('../../../hooks/use-offline-query-state', () => ({ useOfflineQueryState: () => state.offline }));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: undefined, isLoading: false }),
}));
vi.mock('../../../lib/analytics', () => ({ track: trackMock }));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivityField: () => false,
  selectEffectiveOffline: () => false,
}));
vi.mock('../../../lib/env', () => ({ WEB_BASE_URL: 'https://www.boardsesh.com' }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useProfile: () => ({ data: state.profileId ? { id: state.profileId } : undefined }),
}));
vi.mock('../../../lib/graphql/hooks/use-gym-boards', () => ({ useGymBoards: () => state.boards }));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: null }) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/open-external-link', () => ({ openValidatedUrl: openUrlMock }));
vi.mock('../../../lib/spray/use-spray-label-options', () => ({ useSprayLabelOptions: () => ({}) }));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: state.isAuthenticated, isLoading: state.authLoading }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { background: '#fff', secondaryLabel: '#666' } }),
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 8: 32 } }));
vi.mock('../GymPageNotice', () => ({
  GymPageNoticeSection: ({ notice }: { notice: { body: string } }) =>
    createElement('div', { 'data-testid': 'block-notice' }, notice.body),
  useGymPageNoticeSection: (_gym: unknown, viewer: unknown) => {
    state.noticeRead(viewer);
    return { notice: state.notice.up, canPost: state.notice.canPost, actions: {}, sheets: null, refetch: vi.fn() };
  },
}));
vi.mock('../GymPageWifi', () => ({
  GymPageWifiSection: ({ wifi, onEdit }: { wifi: { ssid: string }; onEdit: () => void }) =>
    createElement('button', { 'data-testid': 'block-wifi', onClick: onEdit, type: 'button' }, wifi.ssid),
  useGymPageWifi: (_gymUuid: string, viewerId: unknown) => {
    state.wifiRead(viewerId);
    const { ssid, canShare } = state.wifi;
    return { wifi: ssid === null ? null : { ssid }, canShare, refetch: vi.fn() };
  },
}));
vi.mock('../GymPagePicks', () => ({ GymPagePicksSection: () => null, useGymPagePicks: () => ({ section: null }) }));
vi.mock('../../ActivityIndicator', () => ({
  ActivityIndicator: () => createElement('div', { 'data-testid': 'spinner' }),
}));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: ButtonProps) => createElement('button', { onClick: onPress, type: 'button' }, title),
}));
vi.mock('../../Icon', () => ({ Icon: () => createElement('i') }));
vi.mock('../../OfflineState', () => ({
  OfflineState: ({ reason }: { reason: string }) => createElement('div', { 'data-testid': `offline-${reason}` }),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));
vi.mock('../../gym-directory/ClaimGymSheet', () => ({
  ClaimGymSheet: () => createElement('div', { 'data-testid': 'claim-sheet' }),
}));

vi.mock('../GymBoardRow', () => ({
  GymBoardRow: ({ item, position }: { item: { key: string; title: string }; position: string }) =>
    createElement('div', { 'data-testid': `board-${item.key}`, 'data-position': position }, item.title),
}));
vi.mock('../GymPageHeaderActions', () => ({ GymPageHeaderActions: () => null }));
vi.mock('../GymCompsSection', () => ({ GymCompsSection: () => null }));
vi.mock('../GymPageSections', () => {
  const block = (name: string) => () => createElement('div', { 'data-testid': `block-${name}` });
  return {
    GymPageTopBlock: ({ actions }: { actions: Actions }) =>
      createElement('div', { 'data-testid': 'block-top' }, [
        createElement('button', { key: 'claim', onClick: actions.onClaim, type: 'button' }, 'claim-inline'),
        createElement('button', { key: 'signin', onClick: actions.onSignIn, type: 'button' }, 'sign-in'),
      ]),
    GymStartHereSection: ({ rows, actions }: { rows: string[]; actions: Actions }) =>
      createElement(
        'div',
        { 'data-testid': 'block-start' },
        rows.map((row) =>
          createElement('button', { key: row, onClick: () => actions.onStartRow(row), type: 'button' }, `start-${row}`),
        ),
      ),
    GymStaffToolsSection: ({ shareTools, tools, actions }: StaffToolsProps) =>
      createElement(
        'div',
        { 'data-testid': 'block-staff' },
        [...shareTools, ...tools].map((tool) =>
          createElement(
            'button',
            { key: tool, onClick: () => actions.onStaffTool(tool), type: 'button' },
            `tool-${tool}`,
          ),
        ),
      ),
    GymBoardsHeader: ({ count }: { count: number | null }) =>
      createElement('div', { 'data-testid': 'block-boards-header' }, String(count)),
    GymBoardsLoading: block('boards-loading'),
    GymBoardsError: block('boards-error'),
    GymBoardsEmpty: ({ actions }: { actions: Actions }) =>
      createElement(
        'div',
        { 'data-testid': 'block-boards-empty' },
        createElement('button', { onClick: actions.onSetUpBoard, type: 'button' }, 'set-up-board'),
      ),
    GymInfoSection: block('info'),
    GymClaimCardBlock: ({ card }: { card: string }) => createElement('div', { 'data-testid': `block-claim-${card}` }),
    GymReportSection: block('report'),
  };
});
vi.mock('../../../providers/feature-flags-provider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../providers/feature-flags-provider')>()),
  useAddBoardWizardEnabled: () => state.wizard,
}));
vi.mock('../use-gym-page-data', () => ({
  useGymPageGym: () => state.gymQuery,
  useGymPendingClaim: () => ({ data: null, refetch: vi.fn().mockResolvedValue(undefined) }),
  gymPendingClaimQueryKey: (slug: string | null) => ['gymPendingClaim', slug],
}));
vi.mock('../use-gym-board-menu', () => ({
  useGymBoardMenu: () => ({ menu: {}, onPressBoard: vi.fn(), sheets: state.boardSheets }),
}));
vi.mock('../use-gym-report-action', () => ({ useGymReportAction: () => state.reportAction }));

export function kinds(): string[] {
  return Array.from(screen.getByTestId('list').querySelectorAll('[data-testid]')).map(
    (node) => node.getAttribute('data-testid') ?? '',
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  state.params = { gym: 'gym-uuid-1' };
  state.segments = ['gyms', '[gym]'];
  state.isAuthenticated = true;
  state.authLoading = false;
  state.profileId = 'climber-1';
  state.gymQuery = { ...state.gymQuery, data: makeGym(), status: 'success', isPending: false };
  state.boards = { ...state.boards, data: [makeBoard('b1', 'Crux - Kilter'), makeBoard('b2', 'Crux - Tension')] };
  state.offline = { isOffline: false, isBlocked: false, reason: null };
  state.reportAction = null;
  state.boardSheets = null;
  state.wizard = false;
  state.notice = { up: null, canPost: false };
  state.wifi = { ssid: null, canShare: false };
  headerCapture.accessory = null;
});
