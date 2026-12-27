// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { moveAttempts } from '../../../lib/attempts/move-attempts';
import type { Attempt, AttemptProject } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { myRow } from '../../../lib/climb-videos/__tests__/fixture';
import { postFates } from '../../../lib/climb-videos/post-fates';
import type { AttemptRow } from '../AttemptRow';
import { keyOfOwn, type OwnVideoList } from '../../video-player/own-videos';
import { MyAttempts } from '../MyAttempts';

type Container = { children: ReactNode };
type Action = { label: string; onPress: () => void };
type Bar = { title: string; leading: { onPress: () => void }; trailing?: Action };
type Choice = {
  chosen: { clip: { id: string }; project: AttemptProject }[];
  isBusy: boolean;
  onChoose: (project: AttemptProject) => void;
  onLeave: () => void;
};
const { phone, move, chooser, back } = vi.hoisted(() => ({
  phone: { clips: [] as unknown[], focused: true, player: vi.fn() },
  move: vi.fn(async () => {}),
  chooser: vi.fn(),
  back: new Set<() => boolean>(),
}));
vi.mock('../../../lib/climb-videos/ask-own-post', () => ({ askOwnPost: vi.fn() }));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: { subscribe: () => () => {} },
  postViews: { byId: () => null },
}));
vi.mock('../../video-player/open-video', () => ({ openOwnVideos: phone.player }));
vi.mock('../PostedRows', () => import('../../../../test/log-videos-stub'));
vi.mock('react-native', () => ({
  View: ({ children }: Container) => <div>{children}</div>,
  ScrollView: ({ children }: Container) => <div>{children}</div>,
  ActivityIndicator: () => null,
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
  FlashList: ({ data, renderItem }: { data: unknown[]; renderItem: (row: { item: unknown }) => ReactNode }) => (
    <>{data.map((item) => renderItem({ item }))}</>
  ),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('posthog-react-native', () => ({ PostHogMaskView: ({ children }: Container) => <div>{children}</div> }));
vi.mock('expo-router', () => ({ useIsFocused: () => phone.focused }));
vi.mock('react-i18next', () => {
  const words = { t: (key: string, args?: object) => [key, ...Object.values(args ?? {})].join(' ') };
  return { useTranslation: () => words };
});
vi.mock('../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../lib/board-code-scanner/camera-module', () => ({ isBoardCodeScannerAvailable: () => false }));
vi.mock('../../../lib/attempts/move-attempts', () => ({ moveAttempts: move }));
vi.mock('../../../lib/attempts/use-review-matches', () => ({
  useReviewMatches: () => ({ matches: new Map(), logs: new Map(), recent: [], loading: false }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ brandColors: {}, systemColors: {} }),
  AlwaysDark: ({ children }: Container) => <>{children}</>,
}));
vi.mock('../../ReadableColumn', () => ({ ReadableColumn: ({ children }: Container) => <div>{children}</div> }));
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <p>{children}</p> }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ title, leading, trailing }: Bar) => (
    <header>
      <h1>{title}</h1>
      <button onClick={leading.onPress}>leading</button>
      {trailing ? <button onClick={trailing.onPress}>{trailing.label}</button> : null}
    </header>
  ),
}));
// How it asks, and the angle after that, is in which-climb-screen.test.tsx.
vi.mock('../ClimbOfRecordings', () => ({
  ClimbOfRecordings: (props: Choice) => {
    chooser(props);
    return <p>chooser</p>;
  },
}));
vi.mock('../../video-post/AttemptToInstagram', () => ({ AttemptToInstagram: () => null }));
vi.mock('../../video-post/AttemptPublish', () => ({ AttemptPublish: () => null }));
vi.mock('../../video-compare/AttemptCompare', () => ({ AttemptCompare: () => null }));
vi.mock('../RecordAttempts', () => ({ RecordAttempts: () => null }));
vi.mock('../use-attempt-import', () => ({ useAttemptImport: () => ({ gate: { step: null }, pick: vi.fn() }) }));
vi.mock('../use-film-save', () => ({ useFilmSave: () => ({ isAsking: false, answer: async () => {} }) }));
vi.mock('../FilmGate', () => ({ FilmGate: () => null }));
vi.mock('../ImportGate', () => ({ ImportGate: () => null }));
vi.mock('../use-attempt-log', () => ({ useAttemptLog: () => ({ open: () => {}, sheet: null }) }));
vi.mock('../ManageAttempts', () => ({ ManageAttempts: () => null }));
vi.mock('../AttemptFilters', () => ({ Filters: () => null }));
vi.mock('../FindVideos', () => ({ FindVideos: () => <p>find videos</p> }));
vi.mock('../AttemptRow', () => ({
  AttemptRow: ({ attempt, checked, onToggle, onWatch }: ComponentProps<typeof AttemptRow>) => (
    <>
      <button onClick={() => onToggle(attempt)}>{attempt.id}</button>
      <button onClick={() => onWatch(attempt)}>{`watch ${attempt.id}`}</button>
      {checked ? <p>{`ticked ${attempt.id}`}</p> : null}
    </>
  ),
}));
vi.mock('../use-attempts', () => ({
  useAttempts: () => ({
    clips: phone.clips,
    angles: [],
    loading: false,
    failed: false,
    reload: vi.fn(),
    next: vi.fn(),
  }),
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
} as unknown as Archive;
const choice = () => chooser.mock.lastCall?.[0] as Choice;
const press = (name: string) => fireEvent.click(screen.getByText(name));
function open(...ids: string[]) {
  render(<MyAttempts archive={archive} project={project} onClose={vi.fn()} />);
  ids.forEach(press);
}

beforeEach(() => {
  vi.clearAllMocks();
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
  const show = () => <MyAttempts archive={library} project={project} onClose={vi.fn()} />;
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
    expect(screen.getByText('attempts.markTry')).toBeTruthy();
  });
});
