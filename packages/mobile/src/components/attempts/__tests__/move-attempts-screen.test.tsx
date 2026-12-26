// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VideoLibraryError } from '../../../../modules/video-intake/src/library-contract';
import type { moveAttempts } from '../../../lib/attempts/move-attempts';
import type { Attempt, AttemptProject } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { myRow } from '../../../lib/climb-videos/__tests__/fixture';
import { postFates } from '../../../lib/climb-videos/post-fates';
import { MyAttempts } from '../MyAttempts';

type Container = { children: ReactNode };
type Action = { label: string; onPress: () => void };
type Bar = { title: string; leading: { onPress: () => void }; trailing?: Action };
type Choice = {
  chosen: { clip: { id: string }; project: AttemptProject }[];
  onChoose: (project: AttemptProject) => void;
  onAskAngle: (project: AttemptProject) => void;
};
const { phone, move, chooser, back } = vi.hoisted(() => ({
  phone: { clips: [] as unknown[], plan: vi.fn(), remove: vi.fn() },
  move: vi.fn(async () => {}),
  chooser: vi.fn(),
  back: new Set<() => boolean>(),
}));
vi.mock('../../../lib/climb-videos/ask-own-post', () => ({ askOwnPost: vi.fn() }));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: { subscribe: () => () => {} },
  postViews: { byId: () => null },
}));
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
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('react-i18next', () => {
  const words = { t: (key: string, args?: object) => [key, ...Object.values(args ?? {})].join(' ') };
  return { useTranslation: () => words };
});
vi.mock('../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../lib/board-code-scanner/camera-module', () => ({ isBoardCodeScannerAvailable: () => false }));
vi.mock('../../../lib/attempts/move-attempts', () => ({ moveAttempts: move }));
vi.mock('../../../lib/attempts/use-review-matches', () => ({
  useReviewMatches: () => ({ matches: new Map(), recent: [] }),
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
vi.mock('../ReviewChoice', () => ({
  ReviewChoice: (props: Choice) => {
    chooser(props);
    return <p>chooser</p>;
  },
}));
vi.mock('../ReviewAngle', () => ({ ReviewAngle: () => <p>angle</p> }));
vi.mock('../../video-post/AttemptPublish', () => ({ AttemptPublish: () => null }));
vi.mock('../../video-compare/AttemptCompare', () => ({ AttemptCompare: () => null }));
vi.mock('../RecordAttempts', () => ({ RecordAttempts: () => null }));
vi.mock('../use-attempt-import', () => ({ useAttemptImport: () => ({ gate: { step: null }, pick: vi.fn() }) }));
vi.mock('../use-film-save', () => ({ useFilmSave: () => ({ isAsking: false, answer: async () => {} }) }));
vi.mock('../FilmGate', () => ({ FilmGate: () => null }));
vi.mock('../ImportGate', () => ({ ImportGate: () => null }));
vi.mock('../AttachAttempts', () => ({ AttachAttempts: () => null }));
vi.mock('../ManageAttempts', () => ({ ManageAttempts: () => null }));
vi.mock('../AttemptFilters', () => ({ Filters: () => null }));
vi.mock('../WatchAttempt', () => ({
  WatchAttempt: ({ attempt, onClose }: { attempt: Attempt; onClose: () => void }) => (
    <button onClick={onClose}>{`plays ${attempt.id}`}</button>
  ),
}));
vi.mock('../FindVideos', () => ({ FindVideos: () => <p>find videos</p> }));
vi.mock('../use-may-fetch', () => {
  const mayFetch = async () => true;
  return { useMayFetch: () => mayFetch };
});
vi.mock('../../../lib/attempts/cleanup', () => ({ planRemoval: phone.plan, removeConfirmed: phone.remove }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => async () => true }));
vi.mock('../OutOfReach', () => ({
  OutOfReach: ({
    attempt,
    code,
    again,
    onRemove,
    onClose,
  }: Record<'again' | 'onRemove' | 'onClose', () => void> & {
    attempt: Attempt;
    code: string;
  }) => (
    <>
      <p>{[attempt.id, attempt.link, code].join(' ')}</p>
      <button onClick={again}>again</button>
      <button onClick={onRemove}>remove</button>
      <button onClick={onClose}>back</button>
    </>
  ),
}));
vi.mock('../AttemptRow', () => ({
  AttemptRow: ({ attempt, onToggle }: { attempt: Attempt; onToggle: (attempt: Attempt) => void }) => (
    <button onClick={() => onToggle(attempt)}>{attempt.id}</button>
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
const openVideo = (id: string) => ({
  opened: Promise.resolve({ uri: `file:///${id}` }),
  onProgress: () => {},
  release: () => {},
});
const archive = {
  owner: 'me',
  current: () => true,
  openVideo,
  links: { latest: async () => undefined },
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

it('asks the angle first when no log says it', async () => {
  open('early');
  press('attempts.move');
  act(() => choice().onAskAngle({ ...other, angle: 45 }));
  expect(move).not.toHaveBeenCalled();
  expect(screen.getByText('angle')).toBeTruthy();
  // One step back at a time.
  act(() => void [...back].at(-1)?.());
  expect(screen.getByText('chooser')).toBeTruthy();
  act(() => choice().onAskAngle({ ...other, angle: 45 }));
  press('actions.done');
  await waitFor(() =>
    expect(move).toHaveBeenCalledWith(archive, ['early'], { ...other, angle: 45 }, expect.any(Function)),
  );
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

it('starts with the video that was tapped on its log, and goes back to the list', async () => {
  render(<MyAttempts archive={archive} project={project} play={film('late', 9)} onClose={vi.fn()} />);
  fireEvent.click(await screen.findByText('plays late'));
  expect(await screen.findByText('early')).toBeTruthy();
  expect(screen.queryByText('plays late')).toBeNull();
});

describe('a linked video that is out of reach', () => {
  const gone = { ...film('far', 3), link: 'gone' as const, local: false };
  const opens = vi.fn();
  const watch = async () => {
    phone.clips = [gone];
    const links = { latest: async () => gone };
    opens.mockImplementation(() => ({
      opened: Promise.reject(new VideoLibraryError('gone')),
      onProgress: () => {},
      release: () => {},
    }));
    const lost = { ...archive, openVideo: opens, links } as unknown as Archive;
    render(<MyAttempts archive={lost} project={project} play={gone} onClose={vi.fn()} />);
    await screen.findByText('far gone gone');
  };

  it('has a screen of its own that tries again, and goes back to the list', async () => {
    await watch();
    await act(async () => press('again'));
    expect(opens).toHaveBeenCalledTimes(2);
    expect(screen.getByText('far gone gone')).toBeTruthy();
    act(() => void [...back].at(-1)?.());
    expect(screen.queryByText('far gone gone')).toBeNull();
    expect(screen.getByText('far')).toBeTruthy();
  });

  it('can be removed from there', async () => {
    const plan = [{ id: 'far', revision: 1, bytes: 1, isElsewhere: true, isLastCopy: false }];
    phone.plan.mockResolvedValue(plan);
    await watch();
    await act(async () => press('remove'));
    expect(phone.plan.mock.calls[0].slice(1)).toEqual([[gone], false, undefined]);
    expect(phone.remove).toHaveBeenCalledWith(expect.anything(), plan);
    expect(screen.queryByText('far gone gone')).toBeNull();
  });
});
