// @vitest-environment jsdom
//
// The screen with its bar and menus, over a library that is only a list. What a row draws is in the stories.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { moveAttempts } from '../../../lib/attempts/move-attempts';
import type { Attempt, AttemptProject } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { myRow } from '../../../lib/climb-videos/__tests__/fixture';
import { postFates } from '../../../lib/climb-videos/post-fates';
import type { AppMenuAction } from '../../AppMenu.types';
import { keyOfOwn, type OwnVideoList } from '../../video-player/own-videos';
import type { VideoRowProps } from '../VideoRow';
import { YourVideos } from '../YourVideos';

type Container = { children?: ReactNode };
type Action = { label: string; onPress: () => void };
type Bar = {
  title: string;
  subtitle?: string;
  leading: { onPress: () => void };
  trailing?: Action;
  trailingAccessory?: ReactNode;
};
type Menu = { actions: AppMenuAction[]; onSelectIndex: (index: number) => void };
type List = {
  data: unknown[];
  renderItem: (row: { item: unknown }) => ReactNode;
  keyExtractor: (item: unknown) => string;
  ListHeaderComponent: ReactNode;
  ListEmptyComponent: ReactNode;
};
type Choice = {
  chosen: { clip: { id: string }; project: AttemptProject }[];
  isBusy: boolean;
  onChoose: (project: AttemptProject) => void;
  onLeave: () => void;
};
const { phone, move, chooser, back } = vi.hoisted(() => ({
  phone: {
    clips: [] as unknown[],
    focused: true,
    toSort: 0,
    canPost: true,
    player: vi.fn(),
    review: vi.fn(),
    post: vi.fn(),
    pick: vi.fn(),
    query: vi.fn(),
  },
  move: vi.fn(async () => {}),
  chooser: vi.fn(),
  back: new Set<() => boolean>(),
}));
vi.mock('../../../lib/climb-videos/ask-own-post', () => ({ askOwnPost: vi.fn() }));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: { subscribe: () => () => {} },
  postViews: { byId: () => null },
}));
vi.mock('../../video-player/open-video', () => ({ openOwnVideos: phone.player, openVideo: vi.fn() }));
vi.mock('react-native', () => ({
  View: ({ children }: Container) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  BackHandler: {
    addEventListener: (_: string, listener: () => boolean) => {
      back.add(listener);
      return { remove: () => back.delete(listener) };
    },
  },
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({ data, renderItem, keyExtractor, ListHeaderComponent, ListEmptyComponent }: List) => (
    <>
      {ListHeaderComponent}
      {data.length > 0
        ? data.map((item) => <div key={keyExtractor(item)}>{renderItem({ item })}</div>)
        : ListEmptyComponent}
    </>
  ),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('posthog-react-native', () => ({ PostHogMaskView: ({ children }: Container) => <div>{children}</div> }));
vi.mock('expo-router', () => ({ useIsFocused: () => phone.focused }));
vi.mock('react-i18next', () => {
  const words = {
    t: (key: string, args?: object) => [key, ...Object.values(args ?? {})].join(' '),
    i18n: { language: 'en-US' },
  };
  return { useTranslation: () => words };
});
vi.mock('../../../../modules/video-cut/src', () => ({ isVideoCutAvailable: () => true }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/video-edit/exporter', () => ({ canDrawOnVideo: () => false }));
vi.mock('../../../lib/video-post/send-batch', () => ({
  eligibleSend: ({ outcome, postId }: Attempt) => outcome === 'send' && !postId,
}));
vi.mock('../../../lib/board-code-scanner/camera-module', () => ({ isBoardCodeScannerAvailable: () => true }));
vi.mock('../../../lib/attempts/move-attempts', () => ({ moveAttempts: move }));
vi.mock('../../../lib/attempts/use-review-matches', () => ({
  useReviewMatches: () => ({ matches: new Map(), logs: new Map(), recent: [], loading: false }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ brandColors: {}, systemColors: {}, surfaces: { grouped: {} } }),
  AlwaysDark: ({ children }: Container) => <>{children}</>,
}));
vi.mock('../../ReadableColumn', () => ({ ReadableColumn: ({ children }: Container) => <div>{children}</div> }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../InsetGroupedCell', () => ({ InsetGroupedCell: ({ children }: Container) => <>{children}</> }));
vi.mock('../../SectionHeader', () => ({ SectionHeader: ({ title }: { title: string }) => <h2>{title}</h2> }));
vi.mock('../../EmptyState', () => ({
  EmptyState: ({ title, actions }: { title: string; actions?: ReactNode }) => (
    <>
      <p>{title}</p>
      {actions}
    </>
  ),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <p>{children}</p> }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));
vi.mock('../../AppMenu', () => ({
  AppMenu: ({ actions, onSelectIndex }: Menu) =>
    actions.map(({ label, disabled }, index) => (
      <button key={label} disabled={disabled} onClick={() => onSelectIndex(index)}>
        {label}
      </button>
    )),
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ title, subtitle, leading, trailing, trailingAccessory }: Bar) => (
    <header>
      <h1>{title}</h1>
      {subtitle ? <h3>{subtitle}</h3> : null}
      <button onClick={leading.onPress}>leading</button>
      {trailingAccessory}
      {trailing ? <button onClick={trailing.onPress}>{trailing.label}</button> : null}
    </header>
  ),
}));
// How it asks, and the angle after that, is in which-climb-screen.test.tsx.
vi.mock('../../attempts/ClimbOfRecordings', () => ({
  ClimbOfRecordings: (props: Choice) => {
    chooser(props);
    return <p>chooser</p>;
  },
}));
vi.mock('../../attempts/AttemptStill', () => ({ AttemptStill: () => null }));
vi.mock('../../attempts/RecordAttempts', () => ({ RecordAttempts: () => <p>camera</p> }));
vi.mock('../../attempts/use-attempt-import', () => ({
  useAttemptImport: () => ({ gate: { step: null }, pick: phone.pick }),
}));
vi.mock('../../attempts/use-film-save', () => ({
  useFilmSave: () => ({ isAsking: false, answer: async () => {} }),
}));
vi.mock('../../attempts/FilmGate', () => ({ FilmGate: () => null }));
vi.mock('../../attempts/ImportGate', () => ({ ImportGate: () => null }));
vi.mock('../../attempts/use-attempt-log', () => ({ useAttemptLog: () => ({ open: () => {}, sheet: null }) }));
vi.mock('../../attempts/use-copies', () => ({ useCopies: () => ({}) }));
vi.mock('../../attempts/use-personal-copies', () => ({ usePersonalCopies: () => ({}) }));
vi.mock('../../attempts/use-removal', () => ({ useRemoval: () => () => {} }));
vi.mock('../../attempts/FromCloud', () => ({ FromCloud: () => null }));
vi.mock('../../attempts/use-find-videos', () => ({
  useFindVideos: () => ({ count: 0, action: null, notice: null, busy: false }),
}));
vi.mock('../../attempts/open-review', () => ({
  openReview: phone.review,
  useReviewSummary: (archive: unknown) => ({ count: archive ? phone.toSort : 0 }),
}));
vi.mock('../../video-post/open-post-video', () => ({ openPostSends: phone.post }));
vi.mock('../../video-post/use-share-clip', () => ({ shareClip: vi.fn() }));
vi.mock('../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canWatch: true, canPost: phone.canPost }),
}));
vi.mock('../../video-compare/use-compare-tries-on', () => ({ useCompareTriesOn: () => false }));
vi.mock('../use-compare-selected', () => ({
  useCompareSelected: () => ({ tries: vi.fn(), beta: vi.fn(), getting: null, sheet: null }),
}));
vi.mock('../use-posted-elsewhere', () => {
  const nothing: never[] = [];
  return { usePostedElsewhere: () => nothing };
});
vi.mock('../PostedElsewhereRow', () => ({ PostedElsewhereRow: () => null }));
vi.mock('../AttemptGrade', () => ({ AttemptGrade: () => null }));
vi.mock('../ToSortRow', () => ({
  ToSortRow: ({ count, onOpen }: { count: number; onOpen: (() => void) | null }) => (
    <button disabled={!onOpen} onClick={onOpen ?? undefined}>{`${count} to sort`}</button>
  ),
}));
vi.mock('../VideoRow', () => ({
  VideoRow: ({ video: { id }, isSelected, onOpen, onSelect }: VideoRowProps) => (
    <>
      <button onClick={() => onSelect(id)}>{id}</button>
      <button onClick={() => onOpen(id)}>{`watch ${id}`}</button>
      {isSelected ? <p>{`ticked ${id}`}</p> : null}
    </>
  ),
}));
vi.mock('../use-library', () => ({
  useLibrary: (_archive: unknown, project: unknown, filter: unknown) => {
    phone.query(project, filter);
    return {
      clips: phone.clips,
      hasMore: false,
      isLoading: false,
      hasFailed: false,
      extent: { count: phone.clips.length, angles: [40, 45] },
      reload: vi.fn(),
      next: vi.fn(),
    };
  },
}));

const project: AttemptProject = {
  boardName: 'kilter',
  climbName: 'The ridge',
  climbUuid: 'climb',
  angle: 40,
  isMirror: false,
  layoutId: 1,
  tickUuid: null,
  sessionId: null,
};
const other = { ...project, climbUuid: 'other', climbName: 'Next door' };
const film = (id: string, recordedAt: number, postId: string | null = null): Attempt => ({
  ...project,
  id,
  recordedAt,
  attemptNumber: 1,
  outcome: 'try',
  durationMs: 5000,
  width: 720,
  height: 1280,
  bytes: 1,
  startMs: 0,
  endMs: 5000,
  coverMs: 0,
  local: true,
  cloud: false,
  postId,
});
const archive = {
  owner: 'me',
  current: () => true,
  change: async (ids: string[], work: (id: string) => Promise<void>) => void (await Promise.all(ids.map(work))),
  edit: vi.fn(async () => {}),
} as unknown as Archive;
const choice = () => chooser.mock.lastCall?.[0] as Choice;
const press = (name: string) => fireEvent.click(screen.getByText(name));
const has = (name: string) => screen.queryByText(name) !== null;
function open(...ids: string[]) {
  render(<YourVideos archive={archive} project={project} onClose={vi.fn()} />);
  ids.forEach(press);
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(phone, { focused: true, toSort: 0, canPost: true });
  phone.clips = [film('late', 9), film('early', 2), film('posted', 5, 'post')];
});
afterEach(() => {
  cleanup();
  postFates.clear();
});

it('moves the chosen videos in the order they were filmed and says where they went', async () => {
  open('late', 'early');
  press('attempts.move');
  expect(choice().chosen.map(({ clip }) => clip.id)).toEqual(['early', 'late']);
  // Only a climb, so choosing it again cannot carry one video's details over to another.
  expect(choice().chosen[0].project).toEqual(project);
  act(() => choice().onChoose(other));
  await waitFor(() => expect(screen.getByText('attempts.moved 2 Next door')).toBeTruthy());
  expect(move).toHaveBeenCalledWith(archive, ['early', 'late'], other, expect.any(Function));
  expect(screen.queryByText('attempts.move')).toBeNull();
});

it('moves nothing when they go back', () => {
  open('early');
  press('attempts.move');
  act(() => choice().onLeave());
  expect(move).not.toHaveBeenCalled();
  expect(screen.queryByText('chooser')).toBeNull();
  expect(screen.getByText('attempts.move')).toBeTruthy();
});

it('writes nothing for the climb it is under already, and keeps the selection', () => {
  open('early');
  press('attempts.move');
  act(() => choice().onChoose(project));
  expect(move).not.toHaveBeenCalled();
  expect(screen.getByText('attempts.move')).toBeTruthy();
});

it('says so when nothing moved', async () => {
  move.mockRejectedValueOnce(new Error('rolled back'));
  open('early');
  press('attempts.move');
  act(() => choice().onChoose(other));
  expect(await screen.findByText('attempts.changeFailed')).toBeTruthy();
  expect(screen.getByText('attempts.move')).toBeTruthy();
});

it('leaves a video with a public copy on its climb', () => {
  open('early', 'posted');
  expect(screen.queryByText('attempts.move')).toBeNull();
});

it('lets it go once that copy is deleted, on this phone or another one', () => {
  open('early', 'posted');
  act(() => postFates.hear([myRow({ id: 'post', state: 'REMOVED' })]));
  expect(screen.queryByText('attempts.move')).not.toBeNull();
});

it('checks each one again for a public copy while it moves them', async () => {
  open('early');
  press('attempts.move');
  act(() => choice().onChoose(other));
  await waitFor(() => expect(move).toHaveBeenCalled());
  const [, , , isPostGone] = move.mock.lastCall as unknown as Parameters<typeof moveAttempts>;
  act(() => postFates.hear([myRow({ id: 'post', state: 'REMOVED' }), myRow({ id: 'there', logUuid: 'log-1' })]));
  expect(['post', 'there', 'nobody knows'].map((id) => isPostGone?.(id))).toEqual([true, false, false]);
});

describe('a tap on a row', () => {
  const kept = new Map<string, Attempt>();
  const library = {
    ...archive,
    run: (work: () => unknown) => work(),
    catalog: { byIds: async (ids: string[]) => ids.flatMap((id) => kept.get(id) ?? []) },
  } as unknown as Archive;
  const show = () => <YourVideos archive={library} project={project} onClose={vi.fn()} />;
  beforeEach(() => {
    phone.focused = true;
    kept.clear();
  });

  it('plays that one in the player, and then the others. Its ⋯ has only this list to go back to', () => {
    render(show());
    press('watch early');
    expect(phone.player).toHaveBeenCalledTimes(1);
    const [toWatch] = phone.player.mock.calls[0];
    const { owner, start, now } = toWatch.own as OwnVideoList;
    expect([owner, start, now().rest]).toEqual(['me', 0, 'all']);
    expect(now().pages.map((page) => [keyOfOwn(page), page.seeAttempts])).toEqual([
      ['attempt-early', null],
      ['attempt-posted', null],
      ['attempt-late', null],
    ]);
    expect(screen.queryByText('ticked early')).toBeNull();
  });

  it('opens one player for two quick taps', () => {
    const page = render(show());
    press('watch early');
    phone.focused = false;
    page.rerender(show());
    press('watch late');
    expect(phone.player).toHaveBeenCalledTimes(1);
  });

  it('has what is ticked the way it is once they are back: marked a send, or gone', async () => {
    const page = render(show());
    press('early');
    press('late');
    phone.focused = false;
    page.rerender(show());
    kept.set('early', { ...film('early', 2), outcome: 'send' });
    phone.focused = true;
    await act(async () => page.rerender(show()));
    expect(screen.queryByText('ticked late')).toBeNull();
    expect(screen.getByText('ticked early')).toBeTruthy();
    expect(screen.getByText('yours.markAttempt')).toBeTruthy();
  });
});

describe('selecting', () => {
  const send = (id: string, over: Partial<Attempt> = {}): Attempt => ({ ...film(id, 5), outcome: 'send', ...over });

  it('starts with a long press or Select, and ends with the ✕ or the back button', () => {
    open('late');
    expect(has('attempts.selected 1')).toBe(true);
    press('leading');
    expect(has('yours.title')).toBe(true);
    press('yours.select');
    expect(has('yours.selectVideos')).toBe(true);
    act(() => void [...back].map((listener) => listener()));
    expect(has('yours.title')).toBe(true);
  });

  it('has Post with a number only for sends that can be posted', () => {
    phone.clips = [send('a'), send('b', { climbUuid: 'other' }), film('c', 1), send('up', { postId: 'post' })];
    open('c');
    expect(screen.queryByText(/^yours.post/)).toBeNull();
    press('a');
    press('b');
    press('up');
    expect(has('yours.staysPrivate 1 · yours.isPosted 1')).toBe(true);
    press('yours.post 2');
    expect(phone.post).toHaveBeenCalledWith(archive, ['a', 'b']);
  });

  it('never has Post for somebody who may not post', () => {
    phone.canPost = false;
    phone.clips = [send('a')];
    open('a');
    expect(screen.queryByText(/^yours.post/)).toBeNull();
  });

  it('marks all of them at once, and is done then', async () => {
    open('late', 'early');
    press('yours.markSend');
    await waitFor(() => expect(has('yours.title')).toBe(true));
    expect(vi.mocked(archive.edit).mock.calls).toEqual([
      ['late', { outcome: 'send' }],
      ['early', { outcome: 'send' }],
    ]);
  });

  it('empties with another filter, which shows other videos', () => {
    open('late');
    press('yours.sends');
    expect(has('ticked late')).toBe(false);
    expect(phone.query).toHaveBeenLastCalledWith(project, { show: 'sends', angle: null, isThisLog: false });
  });

  it('ends once they posted what they selected', async () => {
    phone.clips = [send('a')];
    const library = {
      ...archive,
      run: (work: () => unknown) => work(),
      catalog: { byIds: async () => [send('a', { postId: 'new' })] },
    } as unknown as Archive;
    const show = () => <YourVideos archive={library} project={null} onClose={vi.fn()} />;
    const page = render(show());
    press('a');
    phone.focused = false;
    page.rerender(show());
    phone.focused = true;
    await act(async () => page.rerender(show()));
    expect(has('yours.title')).toBe(true);
  });
});

describe('where they came from', () => {
  const everything = () => render(<YourVideos archive={archive} project={null} onClose={vi.fn()} />);

  it('has the videos to sort with all climbs, and never on the page of one', () => {
    phone.toSort = 3;
    open();
    expect(has('3 to sort')).toBe(false);
    cleanup();
    everything();
    press('3 to sort');
    expect(phone.review).toHaveBeenCalledWith(archive, 'resume');
  });

  it('puts an import on the climb, or lets them sort it when there is none', () => {
    open();
    press('attempts.import');
    expect(phone.pick).toHaveBeenCalledOnce();
    expect(phone.review).not.toHaveBeenCalled();
    cleanup();
    everything();
    press('attempts.import');
    expect(phone.review).toHaveBeenCalledWith(archive, 'add');
  });

  it('films only on a climb', () => {
    everything();
    expect(has('attempts.record')).toBe(false);
    cleanup();
    open();
    press('attempts.record');
    expect(has('camera')).toBe(true);
  });
});
