import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { ReviewCandidate } from '../../../lib/attempts/match-clips';
import type { ReviewClip } from '../../../lib/attempts/review';
import { readClips } from '../../../lib/attempts/review-groups';
import type { AttemptProject } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { LineUp } from '../../../lib/which-climb/board-line-up';
import type { LitHoldTarget } from '../../../lib/which-climb/lit-targets';
import type { BoardResults } from '../../../lib/which-climb/which-climb-list';
import type { HoldSteps } from '../use-hold-search';

const { app } = vi.hoisted(() => ({
  app: {
    targets: [] as LitHoldTarget[],
    authChange: () => {},
    withdraw: (_layoutId: number) => {},
    isOffline: true,
    logbook: null as AscentFeedItem[] | null,
    results: [] as BoardResults[],
    walls: [] as UserBoard[],
    canPlay: true,
    counted: vi.fn(),
  },
}));
export { app };
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('@shopify/flash-list', async () => (await import('../../share-video/__tests__/fake-app')).controls.FlashList);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('posthog-react-native', () => ({ PostHogMaskView: ({ children }: { children: ReactNode }) => children }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => app.isOffline }));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => 'me' }));
vi.mock('../../../hooks/use-display-grade', () => ({ useDisplayGrade: () => ({ resolveGrade: () => null }) }));
vi.mock('../../../hooks/use-board-angle-options', () => ({ useBoardAngleOptions: () => [40, 45] }));
vi.mock('../../../hooks/use-board-angle-state', () => ({
  useBoardAngleState: () => ({ angles: [40, 45], snapAngles: [], ready: true }),
}));
vi.mock('../../../lib/format-relative-time', () => ({ formatRelativeTime: () => '2 hours ago' }));
vi.mock('../../../lib/graphql/hooks', () => ({ useClimb: () => ({ data: null, isLoading: false }) }));
vi.mock('../../../lib/graphql/hooks/use-you-data', () => ({
  useUserAscentsFeed: () => ({
    data: app.logbook && { pages: [{ userAscentsFeed: { items: app.logbook } }] },
    fetchStatus: 'idle',
    status: app.logbook ? 'success' : 'error',
    isError: !app.logbook,
    isLoading: false,
    hasNextPage: false,
    isFetching: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    fetchNextPage: () => {},
    refetch: () => {},
  }),
}));
vi.mock('../../../lib/auth-store', () => ({
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    app.authChange = listener;
    return () => {
      app.authChange = () => {};
    };
  },
}));
vi.mock('../../../lib/spray/spray-wall-registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/spray/spray-wall-registry')>()),
  subscribeToSprayWallWithdrawals: (listener: (id: number) => void) => {
    app.withdraw = listener;
    return () => {
      app.withdraw = () => {};
    };
  },
}));
vi.mock('../use-light-targets', () => ({
  useLightTargets: (enabled: boolean) => (enabled ? app.targets : []),
}));
vi.mock('../LightPicker', () => ({
  default: ({
    source,
    target,
    lineUp,
    atSeconds,
    renderClimb,
  }: {
    source: { id: string };
    target: LitHoldTarget;
    lineUp: LineUp | null;
    atSeconds: number;
    renderClimb: (item: unknown) => ReactNode;
  }) => (
    <div>
      <p>{`${source.id} on ${target.board.name} at ${atSeconds} with ${lineUp?.frame.length} corners`}</p>
      {renderClimb({
        kind: 'climb',
        key: 'lit',
        climb: { uuid: 'lit', name: 'Moonrise', frames: 'p42r42p78r43p188r44' },
        board: { ...target.board, isMirror: target.board.config.boardName === 'tension' || undefined },
      })}
    </div>
  ),
}));
vi.mock('../use-searched-boards', () => ({
  useSearchedBoards: () => ({
    boards: [],
    walls: app.walls,
    knownWalls: app.walls,
    hasNone: false,
    isLoading: false,
    hasFailed: false,
    retry: () => {},
  }),
}));
vi.mock('../use-board-searches', () => ({
  isStuck: ({ isError }: { isError: boolean }) => isError,
  useBoardSearches: () => ({
    results: app.results,
    isSearching: false,
    isOpening: false,
    hasFailed: false,
    retry: () => {},
    showMore: () => {},
  }),
}));
vi.mock('../../../lib/video-compare/can-compare', () => ({
  get canCompareVideos() {
    return app.canPlay;
  },
}));
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: app.counted }));
// The video and the board over it are in find-by-holds.test.tsx.
const corners: LineUp['board'] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
vi.mock('../../attempts/HoldsOfRecording', () => ({
  default: ({
    clip,
    lights,
    boards,
    draft: { board, holds },
    onDraft,
    onBack,
    onShow,
  }: HoldSteps & { clip: ReviewClip }) => (
    <div data-testid="holds" data-pair={lights?.allowPair}>
      <p>{`${clip.id} on ${board.name} of ${boards.length}: ${Object.keys(holds).join(' ') || 'nothing'}`}</p>
      {boards.length > 1 && <button onClick={() => onDraft({ board: boards[0], holds: {} })}>choose first wall</button>}
      <button
        onClick={() => onDraft({ board, holds: { ...holds, [1100 + Object.keys(holds).length]: { ANY: 'include' } } })}
      >
        tap a hold
      </button>
      {lights && (
        <button onClick={() => lights.onScan({ board: corners, frame: corners }, 0.42)}>scan this frame</button>
      )}
      <button onClick={onBack}>back to the list</button>
      <button onClick={() => onShow({ board, holds }, 3)}>show 3 climbs</button>
    </div>
  ),
}));
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ accessibilityLabel, onPress }: { accessibilityLabel: string; onPress: () => void }) => (
    <button onClick={onPress}>{accessibilityLabel}</button>
  ),
}));
vi.mock('../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock('../../ClimbAttributeIcons', () => ({ ClimbAttributeIcons: () => null }));
vi.mock('../../SpokenGlyph', () => ({ SpokenGlyph: ({ label }: { label: string }) => <i aria-label={label} /> }));
vi.mock('../../attempts/AttemptStill', () => ({
  AttemptStill: ({ attempt }: { attempt: { id: string } }) => <i>{`frame of ${attempt.id}`}</i>,
}));
vi.mock('../../play-drawer/AngleSlider', () => ({
  AngleSlider: ({ onChange, angles }: { onChange: (angle: number) => void; angles: number[] }) => (
    <button data-stops={angles.join(',')} onClick={() => onChange(45)}>
      drag to 45°
    </button>
  ),
}));
vi.mock('../../SwitchRow', () => ({
  SwitchRow: ({
    label,
    value,
    onValueChange,
  }: {
    label: string;
    value: boolean;
    onValueChange: (on: boolean) => void;
  }) => (
    <button aria-pressed={value} onClick={() => onValueChange(!value)}>
      {label}
    </button>
  ),
}));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock(
  '../../ActivityIndicator',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.ActivityIndicator,
);
vi.mock('../../Button', async () => (await import('../../share-video/__tests__/fake-app')).controls.Button);
vi.mock('../../EmptyState', async () => (await import('../../share-video/__tests__/fake-app')).controls.EmptyState);
vi.mock('../../Icon', async () => (await import('../../video-post/__tests__/fake-native')).controls.Icon);
vi.mock(
  '../../InsetGroupedActionRow',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedActionRow,
);
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock(
  '../../ReadableColumn',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.ReadableColumn,
);
vi.mock('../../SearchField', async () => (await import('../../share-video/__tests__/fake-app')).controls.SearchField);
vi.mock(
  '../../SectionHeader',
  async () => (await import('../../share-video/__tests__/fake-app')).controls.SectionHeader,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { ClimbOfRecordings } from '../../attempts/ClimbOfRecordings';
import { resetNative } from '../../video-post/__tests__/fake-native';

export const project: AttemptProject = {
  boardName: 'tension',
  layoutId: 9,
  angle: 40,
  isMirror: false,
  climbUuid: 'one',
  climbName: 'Night Shift',
  tickUuid: 'tick1',
  sessionId: 's1',
};
export const filmedMs = Date.UTC(2026, 11, 21, 11, 23);
export const MINUTE = 60_000;
export const clip: ReviewClip = {
  id: 'recording',
  addedAt: 1,
  filmedMs,
  durationMs: 6001,
  width: 540,
  height: 960,
  bytes: 100,
  project: null,
  outcome: null,
};
export const noLog = { ...project, tickUuid: null, sessionId: null };
export const logged = (tickUuid: string, minutes: number): ReviewCandidate => ({
  project: { ...project, tickUuid },
  wallAt: null,
  tickAt: filmedMs + minutes * MINUTE,
});
export const evidence = logged('tick1', 2);
export const recent: ReviewCandidate[] = [
  { project: noLog, wallAt: filmedMs, tickAt: null },
  { project: { ...noLog, climbName: 'Side Pull', climbUuid: 'two' }, wallAt: filmedMs, tickAt: null },
];
export const read = (clips: ReviewClip[]) => readClips(clips, new Map(), new Map());
export const onChoose = vi.fn();
export const onLeave = vi.fn();

export function open(changes: Partial<Parameters<typeof ClimbOfRecordings>[0]> = {}) {
  const props = {
    title: 'Which climb?',
    archive: {} as Archive,
    chosen: read([clip]),
    match: { suggested: evidence, candidates: [evidence] },
    recent,
    previous: null,
    isMatching: false,
    isFocused: true,
    isBusy: false,
    logs: new Map(),
    onChoose,
    onLeave,
    ...changes,
  };
  const view = render(<ClimbOfRecordings {...props} />);
  return (next: ReviewClip) => view.rerender(<ClimbOfRecordings {...props} chosen={read([next])} />);
}
export const rows = () => screen.getAllByTestId('climb-choice');
export const row = (name: string | RegExp) =>
  rows().find(({ textContent }) =>
    typeof name === 'string' ? textContent?.includes(name) : name.test(textContent ?? ''),
  )!;
export const headings = () => screen.getAllByRole('heading').map(({ textContent }) => textContent);
export const leading = () => screen.getByTestId('sheet-top-bar-leading');
export const done = () => screen.getByTestId('sheet-top-bar-trailing');
export const search = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  resetNative();
  Object.assign(app, { isOffline: true, logbook: null, results: [], walls: [], canPlay: true, targets: [] });
});
afterEach(cleanup);
