// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { ReviewCandidate } from '../../../lib/attempts/match-clips';
import type { ReviewClip } from '../../../lib/attempts/review';
import { readClips } from '../../../lib/attempts/review-groups';
import type { AttemptProject } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { BoardResults } from '../../../lib/which-climb/which-climb-list';
import type { HoldSteps } from '../use-hold-search';

const { app } = vi.hoisted(() => ({
  app: {
    isOffline: true,
    logbook: null as AscentFeedItem[] | null,
    results: [] as BoardResults[],
    walls: [] as UserBoard[],
    canPlay: true,
    counted: vi.fn(),
  },
}));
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
vi.mock('../use-searched-boards', () => ({
  useSearchedBoards: () => ({
    boards: [],
    walls: app.walls,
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
vi.mock('../../attempts/HoldsOfRecording', () => ({
  default: ({ clip, boards, draft: { board, holds }, onDraft, onBack, onShow }: HoldSteps & { clip: ReviewClip }) => (
    <div data-testid="holds">
      <p>{`${clip.id} on ${board.name} of ${boards.length}: ${Object.keys(holds).join(' ') || 'nothing'}`}</p>
      <button
        onClick={() => onDraft({ board, holds: { ...holds, [1100 + Object.keys(holds).length]: { ANY: 'include' } } })}
      >
        tap a hold
      </button>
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
import { native, pressBack, resetNative } from '../../video-post/__tests__/fake-native';
import { CAVE, GARAGE, sent } from './logs-and-boards';

const project: AttemptProject = {
  boardName: 'tension',
  layoutId: 9,
  angle: 40,
  isMirror: false,
  climbUuid: 'one',
  climbName: 'Night Shift',
  tickUuid: 'tick1',
  sessionId: 's1',
};
const filmedMs = Date.UTC(2026, 11, 21, 11, 23);
const MINUTE = 60_000;
const clip: ReviewClip = {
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
const noLog = { ...project, tickUuid: null, sessionId: null };
const logged = (tickUuid: string, minutes: number): ReviewCandidate => ({
  project: { ...project, tickUuid },
  wallAt: null,
  tickAt: filmedMs + minutes * MINUTE,
});
const evidence = logged('tick1', 2);
const recent: ReviewCandidate[] = [
  { project: noLog, wallAt: filmedMs, tickAt: null },
  { project: { ...noLog, climbName: 'Side Pull', climbUuid: 'two' }, wallAt: filmedMs, tickAt: null },
];
const read = (clips: ReviewClip[]) => readClips(clips, new Map(), new Map());
const onChoose = vi.fn();
const onLeave = vi.fn();

function open(changes: Partial<Parameters<typeof ClimbOfRecordings>[0]> = {}) {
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
  return render(<ClimbOfRecordings {...props} />);
}
const rows = () => screen.getAllByTestId('climb-choice');
const row = (name: string | RegExp) =>
  rows().find(({ textContent }) =>
    typeof name === 'string' ? textContent?.includes(name) : name.test(textContent ?? ''),
  )!;
const headings = () => screen.getAllByRole('heading').map(({ textContent }) => textContent);
const leading = () => screen.getByTestId('sheet-top-bar-leading');
const done = () => screen.getByTestId('sheet-top-bar-trailing');
const search = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  resetNative();
  Object.assign(app, { isOffline: true, logbook: null, results: [], walls: [], canPlay: true });
});
afterEach(cleanup);

describe('which climb a recording is of', () => {
  it('shows the recording, and tells a suggestion from the climb it is on', () => {
    open();
    expect(screen.getByText('frame of recording')).toBeTruthy();
    expect(screen.getByText('0:06')).toBeTruthy();
    expect([row('Night Shift').textContent, row('Night Shift').getAttribute('aria-selected')]).toEqual([
      expect.stringContaining('Suggested'),
      'false',
    ]);
    fireEvent.click(row('Night Shift'));
    expect(onChoose).toHaveBeenCalledExactlyOnceWith(project);
    cleanup();
    open({ chosen: read([{ ...clip, project: { ...noLog, climbName: 'Side Pull', climbUuid: 'two' } }]) });
    expect(document.body.textContent).not.toContain('Suggested');
    expect(row('Side Pull').getAttribute('aria-selected')).toBe('true');
    expect(row('Night Shift').getAttribute('aria-selected')).toBe('false');
  });

  it('says how many videos get the climb', () => {
    open({ chosen: read([clip, { ...clip, id: 'b', filmedMs: filmedMs + MINUTE }]) });
    expect(screen.getByText('2 videos')).toBeTruthy();
  });

  it('has each log of the climb, with how it went, and does not repeat the climb further down', () => {
    const second = logged('tick2', 3);
    const logs = new Map([
      ['tick1', { at: evidence.tickAt!, status: 'attempt' as const }],
      ['tick2', { at: second.tickAt!, status: 'flash' as const }],
    ]);
    open({ match: { suggested: null, candidates: [evidence, second] }, logs });
    const logsOfClimb = rows().filter(({ textContent }) => textContent?.includes('Night Shift'));
    expect(logsOfClimb.map(({ textContent }) => /Attempt|Send/.exec(textContent ?? '')?.[0])).toEqual([
      'Attempt',
      'Send',
    ]);
    expect(headings()).toEqual(['Closest to when it was filmed', 'Recent climbs']);
    fireEvent.click(logsOfClimb[1]);
    expect(onChoose).toHaveBeenCalledExactlyOnceWith(second.project);
  });

  it('puts the next log, the climb before it and the session under titles of their own', () => {
    const before = { ...noLog, climbName: 'Warm Up', climbUuid: 'warm' };
    open({
      match: { suggested: null, candidates: [], next: evidence, session: [evidence, logged('tick2', 120)] },
      previous: before,
      recent: [],
    });
    expect(headings()).toEqual([expect.stringMatching(/^Next log/), 'Use the previous climb', 'This session']);
    fireEvent.click(row('Warm Up'));
    expect(onChoose).toHaveBeenCalledExactlyOnceWith(before);
  });
});

describe('without a signal', () => {
  it('still has what the phone knows, asks the angle, and finds an offer by its name', async () => {
    open({ chosen: read([{ ...clip, filmedMs: null }]), match: undefined });
    expect(headings()).toEqual(['Recent climbs']);
    search('side');
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.click(row('Side Pull'));
    expect(onChoose).not.toHaveBeenCalled();
    fireEvent.click(done());
    expect(onChoose).toHaveBeenCalledExactlyOnceWith(recent[1].project);
  });
});

describe('the angle and the direction', () => {
  it('are asked for a climb of the logbook, because the video can be from another day', () => {
    app.isOffline = false;
    const log = sent('log', 0, { climbName: 'Old Project', boardType: 'tension', layoutId: 9, angle: 37 });
    app.logbook = [log];
    open({ match: undefined, recent: [] });
    fireEvent.click(row('Old Project'));
    // An angle that the board has no stop for stays there to go back to.
    expect(screen.getByText('drag to 45°').dataset.stops).toBe('37,40,45');
    fireEvent.click(screen.getByText('drag to 45°'));
    fireEvent.click(screen.getByText('Mirrored'));
    fireEvent.click(done());
    // The log is of that day, not of this video.
    expect(onChoose.mock.calls).toEqual([
      [expect.objectContaining({ climbUuid: log.climbUuid, angle: 45, isMirror: true, tickUuid: null })],
    ]);
  });

  it('take one step back, with the bar and with Android’s Back, before the screen goes', () => {
    native.os = 'android';
    open({ match: undefined });
    fireEvent.click(row('Side Pull'));
    fireEvent.click(leading());
    fireEvent.click(row('Side Pull'));
    pressBack();
    expect([rows().length, onLeave.mock.calls.length]).toEqual([2, 0]);
    pressBack();
    expect(onLeave).toHaveBeenCalledOnce();
  });

  it('are left alone while it is being saved, and so is Back', () => {
    native.os = 'android';
    open({ isBusy: true });
    pressBack();
    expect(onLeave).not.toHaveBeenCalled();
    expect(leading()).toHaveProperty('disabled', true);
    expect(row('Night Shift')).toHaveProperty('disabled', true);
  });
});

describe('by the holds in the video', () => {
  const magnifier = () => screen.queryByText('Find it by its holds');
  const press = (words: string) => fireEvent.click(screen.getByText(words));
  /** The holds, once that part of the app has loaded. */
  const marking = async () => (await screen.findByTestId('holds')).querySelector('p')?.textContent;
  const slab = { uuid: 'slab', name: 'Slab' } as BoardResults['climbs'][number];
  /** With two holds marked, back at the list with one climb. */
  const findSlab = async () => {
    press('Find it by its holds');
    await marking();
    press('tap a hold');
    press('tap a hold');
    act(() => {
      const { boardType: boardName, layoutId, sizeId, setIds, angle } = CAVE;
      const config = { boardName: 'tension' as const, layoutId, sizeId, setIds, angle };
      app.results = [
        { board: { key: boardName, name: 'Cave', config }, climbs: [slab], hasMore: false, isLoadingMore: false },
      ];
    });
    press('show 3 climbs');
  };
  beforeEach(() => {
    app.isOffline = false;
    app.logbook = [];
    app.walls = [GARAGE, CAVE];
  });

  it('starts on the board that the video is most likely of, and lists the climbs with them', async () => {
    open();
    press('Find it by its holds');
    // The evidence is a climb of the Tension board, which isn't the first of theirs.
    expect(await marking()).toBe('recording on Cave of 2: nothing');
    press('back to the list');
    await findSlab();
    expect(screen.getByText('2 holds marked')).toBeTruthy();
    expect(rows().map(({ textContent }) => textContent)).toEqual([expect.stringContaining('Slab')]);
    fireEvent.click(row('Slab'));
    // A climb of the board can have been up at any angle.
    fireEvent.click(done());
    expect(onChoose).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ climbUuid: 'slab', tickUuid: null }));
    expect(app.counted).toHaveBeenCalledExactlyOnceWith({
      name: 'Video Hold Search Used',
      properties: { hold_bucket: expect.any(String), result_bucket: expect.any(String), climb_picked: true },
    });
  });

  it('keeps the marks to change them, and has the old list again without them', async () => {
    open();
    await findSlab();
    press('Edit');
    expect(await marking()).toBe('recording on Cave of 2: 1100 1101');
    press('back to the list');
    expect(screen.getByText('2 holds marked')).toBeTruthy();
    app.results = [];
    press('Clear');
    expect(screen.queryByText('2 holds marked')).toBeNull();
    expect(row('Night Shift')).toBeTruthy();
    expect(app.counted.mock.calls).toEqual([[expect.objectContaining({ name: 'Video Hold Search Used' })]]);
    press('Find it by its holds');
    expect(await marking()).toBe('recording on Cave of 2: nothing');
  });

  it('forgets a name that found nothing, and counts each search', async () => {
    open();
    search('half a name');
    await findSlab();
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('');
    press('Edit');
    await marking();
    press('show 3 climbs');
    press('Clear');
    expect(app.counted).toHaveBeenCalledTimes(2);
  });

  it('goes back to the list first with Android’s Back', async () => {
    native.os = 'android';
    open();
    press('Find it by its holds');
    await marking();
    press('tap a hold');
    pressBack();
    expect([screen.queryByTestId('holds'), onLeave.mock.calls.length]).toEqual([null, 0]);
    press('Find it by its holds');
    expect(await marking()).toBe('recording on Cave of 2: 1100');
    pressBack();
    pressBack();
    expect(onLeave).toHaveBeenCalledOnce();
    // Nothing was looked up.
    expect(app.counted).not.toHaveBeenCalled();
  });

  it('isn’t there without a board, or when the video is gone or can’t be played', () => {
    app.walls = [];
    open();
    expect(magnifier()).toBeNull();
    cleanup();
    app.walls = [GARAGE];
    app.canPlay = false;
    open();
    expect(magnifier()).toBeNull();
    cleanup();
    app.canPlay = true;
    open({ chosen: read([{ ...clip, missing: true }]) });
    expect(magnifier()).toBeNull();
  });
});
