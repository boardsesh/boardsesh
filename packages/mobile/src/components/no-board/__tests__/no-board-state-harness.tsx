import { vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import climbsCatalog from '@boardsesh/i18n/locales/en-US/climbs.json';
import type { PopularBoardConfig } from '@boardsesh/shared-schema';
import type { NoBoardPreviewConfig } from '../../../lib/boards/no-board-preview';

type Children = { children?: ReactNode };
type QueryResult<TData> = { data: TData | undefined; isError: boolean; isPending: boolean; isFetching: boolean };
type PreviewProps = {
  configs: readonly NoBoardPreviewConfig[];
  onFindBoard: () => void;
  onClimbPress: (config: NoBoardPreviewConfig, rowIndex: number) => void;
  onHeroPress: (config: NoBoardPreviewConfig) => void;
  searchName?: string;
  inlineSearch: boolean;
  onSearchSettled: (outcome: 'ready' | 'error' | 'empty') => void;
  active?: boolean;
};

const trackMock = vi.hoisted(() => vi.fn());
const pushMock = vi.hoisted(() => vi.fn());
const previewProps = vi.hoisted(() => ({ current: null as PreviewProps | null }));
const hookOptions = vi.hoisted(() => ({
  boards: vi.fn(),
  profile: vi.fn(),
  popular: vi.fn(),
}));
const world = vi.hoisted(() => ({
  auth: { isAuthenticated: true, isLoading: false },
  isOffline: false,
  isFocused: true,
  flagsResolved: true,
  previewEnabled: true,
  boards: { data: undefined, isError: false, isPending: true, isFetching: true } as QueryResult<{ boards: unknown[] }>,
  profile: { data: undefined, isError: false, isPending: true, isFetching: true } as QueryResult<{
    createdAt?: string;
  }>,
  popular: { data: undefined, isError: false, isPending: true, isFetching: true } as QueryResult<{
    configs: PopularBoardConfig[];
  }>,
  previewConfigs: [] as NoBoardPreviewConfig[],
}));

vi.mock('react-native', () => ({
  View: ({ children, testID }: Children & { testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: pushMock }),
  useIsFocused: () => world.isFocused,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => {
      const found = key
        .split('.')
        .reduce<unknown>(
          (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
          climbsCatalog,
        );
      return typeof found === 'string' ? found : key;
    },
  }),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { type: 'button', onClick: onPress }, title),
}));
// The list itself has its own suite. Here it only has to say it mounted and
// hand its callbacks back.
vi.mock('../NoBoardClimbsPreview', () => ({
  NoBoardClimbsPreview: (props: PreviewProps) => {
    previewProps.current = props;
    return createElement(
      'div',
      { 'data-testid': 'preview' },
      props.configs.map((config) => config.boardName).join(','),
    );
  },
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => world.auth }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlagsResolved: () => world.flagsResolved,
  useNoBoardPreviewEnabled: () => world.previewEnabled,
}));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => world.isOffline }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useMyBoards: (input: unknown, options: unknown) => {
    hookOptions.boards(input, options);
    return world.boards;
  },
  useProfile: (options: unknown) => {
    hookOptions.profile(options);
    return world.profile;
  },
  usePopularBoardConfigs: (input: unknown, options: unknown) => {
    hookOptions.popular(input, options);
    return world.popular;
  },
}));
vi.mock('../../../lib/analytics', () => ({ track: trackMock }));
// 50 hours after the account below was created.
vi.mock('../../../lib/clock', () => ({ nowMs: () => Date.parse('2026-10-03T02:00:00Z') }));
// The catalogue-backed resolution has its own suite; the real decision runs.
vi.mock('../../../lib/boards/no-board-preview', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/boards/no-board-preview')>()),
  resolvePreviewConfigs: (popularConfigs: readonly PopularBoardConfig[] | null | undefined) =>
    popularConfigs ? world.previewConfigs : [],
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: { tertiaryLabel: '#777' } }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 4: 16 } }));

const { NoBoardState } = await import('../NoBoardState');

const KILTER: NoBoardPreviewConfig = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };
const TENSION: NoBoardPreviewConfig = { boardName: 'tension', layoutId: 9, sizeId: 1, setIds: '8,9', angle: 40 };

function ready<TData>(data: TData): QueryResult<TData> {
  return { data, isError: false, isPending: false, isFetching: false };
}
function failed<TData>(): QueryResult<TData> {
  return { data: undefined, isError: true, isPending: false, isFetching: false };
}
function loading<TData>(): QueryResult<TData> {
  return { data: undefined, isError: false, isPending: true, isFetching: true };
}

/** A signed-in, online account with no boards and two previewable setups. */
function zeroBoardNewcomer() {
  world.auth = { isAuthenticated: true, isLoading: false };
  world.isOffline = false;
  world.isFocused = true;
  world.flagsResolved = true;
  world.previewEnabled = true;
  world.boards = ready({ boards: [] });
  world.profile = ready({ createdAt: '2026-09-30T23:30:00Z' });
  world.popular = ready({ configs: [] });
  world.previewConfigs = [KILTER, TENSION];
}

function viewedEvents() {
  return trackMock.mock.calls.filter(([eventName]) => eventName === 'Climbs No Board State Viewed');
}

export {
  NoBoardState,
  world,
  previewProps,
  trackMock,
  pushMock,
  hookOptions,
  zeroBoardNewcomer,
  viewedEvents,
  KILTER,
  TENSION,
  ready,
  failed,
  loading,
};
