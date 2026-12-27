// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Fragment, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Attempt, AttemptProject } from '../../../lib/attempts/types';
import type { SendBook } from '../../../lib/attempts/saved-piles';
import type { Archive } from '../../../lib/attempts/use-archive';
import { ReviewSaved } from '../ReviewSaved';

type Container = { children: ReactNode };
type List = {
  data: unknown[];
  renderItem: (row: { item: unknown; index: number }) => ReactNode;
  keyExtractor: (item: unknown) => string;
  ListHeaderComponent: ReactNode;
};
type Sheet = {
  at: number;
  sessionId: string | null;
  onSaving: (isSaving: boolean) => void;
  onLogged: (tickUuid: string | null) => void;
  onClosed: () => void;
};
const { openAttempts, sheet, shown, session, heading } = vi.hoisted(() => ({
  heading: vi.fn(),
  openAttempts: vi.fn(),
  sheet: vi.fn(),
  shown: { revision: 0 },
  session: vi.fn(async () => 'its session'),
}));
vi.mock('../../video-post/PostSaved', () => ({ PostSaved: () => null }));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('react-native', () => ({
  View: ({ children }: Container) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  FlatList: ({ data, renderItem, ListHeaderComponent, keyExtractor }: List) => (
    <>
      {ListHeaderComponent}
      {data.map((item, index) => (
        <Fragment key={keyExtractor(item)}>{renderItem({ item, index })}</Fragment>
      ))}
    </>
  ),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('react-i18next', () => {
  const words = {
    i18n: { language: 'en-US' },
    t: (key: string, args?: object) => [key, ...Object.values(args ?? {})].join(' '),
  };
  return { useTranslation: () => words };
});
vi.mock('../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../lib/attempts/attachment-session', () => ({ attachmentSession: session }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => shown.revision }));
vi.mock('../open-attempts', () => ({ openAttempts }));
vi.mock('../LogSend', () => ({
  LogSend: (props: Sheet) => {
    sheet(props);
    return null;
  },
}));
vi.mock('../AttemptStill', () => ({ AttemptStill: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../NavigationChevron', () => ({ NavigationChevron: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <p>{children}</p> }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) => (
    <button onClick={onPress} disabled={disabled}>
      {title}
    </button>
  ),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress }: Container & { onPress: () => void }) => (
    <button data-testid="climb" onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('../ClimbHeading', () => ({
  ClimbHeading: ({ project: { climbName }, detail }: { project: { climbName: string }; detail: string }) => {
    heading(climbName);
    return <span>{[climbName, detail].join(', ')}</span>;
  },
}));

const at = new Date(2026, 11, 21, 18).getTime();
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
const film = (minutes: number, patch: Partial<Attempt> = {}): Attempt => ({
  ...project,
  id: `at ${minutes}`,
  recordedAt: at + minutes * 60_000,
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
  postId: null,
  ...patch,
});
const logged = film(0, { climbUuid: 'done', climbName: 'Done', tickUuid: 'log', outcome: 'send' });
const attempt = film(10);
const send = film(14, { outcome: 'send' });

const book: SendBook = { sends: [], since: -Infinity };
function phone(rows: Attempt[], sync?: { status: string }) {
  const byIds = vi.fn(async () => rows);
  const attach = vi.fn(async () => {});
  const archive = {
    owner: 'me',
    sync,
    attach,
    current: () => true,
    run: (work: () => unknown) => work(),
    catalog: { byIds },
  } as unknown as Archive;
  const saved = { ids: rows.map(({ id }) => id), covers: [], linked: 0, undated: new Set<string>(), book };
  return { archive, byIds, attach, saved, onLogged: vi.fn() };
}
const climbs = () => screen.getAllByTestId('climb').map(({ textContent }) => textContent);
const lastSheet = () => sheet.mock.lastCall?.[0] as Sheet;

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it('puts a send nobody logged first and leads every climb to all its videos', async () => {
  render(<ReviewSaved {...phone([logged, attempt, send])} />);
  await waitFor(() => expect(climbs()).toHaveLength(2));
  expect(climbs()[0]).toContain('The ridge');
  expect(climbs()[0]).toContain('bulk.videos 2');
  expect(screen.getByText('bulk.saved 3')).toBeTruthy();
  expect(screen.getByText('bulk.unlogged 1')).toBeTruthy();
  expect(screen.getAllByText('bulk.logSend')).toHaveLength(1);
  fireEvent.click(screen.getAllByTestId('climb')[1]);
  const { climbUuid, climbName } = logged;
  expect(openAttempts).toHaveBeenCalledWith({ ...project, climbUuid, climbName }, 'me');
});

it('links the videos to the log the climber made, and offers that send once', async () => {
  const { attach, ...props } = phone([attempt, send]);
  const visit = { id: 's1', startedAt: at, endedAt: at + 60 * 60_000 };
  render(<ReviewSaved {...props} session={visit} />);
  fireEvent.click(await screen.findByText('bulk.logSend'));
  expect(attach).not.toHaveBeenCalled();
  expect(lastSheet().sessionId).toBe('s1');
  act(() => lastSheet().onLogged('tick'));
  await waitFor(() => expect(attach).toHaveBeenCalledWith([attempt.id, send.id], 'tick', 'its session'));
  expect(screen.queryByText('bulk.logSend')).toBeNull();
  expect(screen.getByText('attempts.linked')).toBeTruthy();
  // So that the next save of this review does not offer it either.
  expect(props.onLogged).toHaveBeenCalledWith({ project, at: send.recordedAt });
});

const moveTo = async (saved: ReturnType<typeof phone>, view: ReturnType<typeof render>, climbUuid: string) => {
  saved.byIds.mockResolvedValue([{ ...send, climbUuid }]);
  shown.revision += 1;
  view.rerender(<ReviewSaved {...saved} />);
  await waitFor(() => expect(saved.byIds).toHaveBeenCalledTimes(2));
};

it('stops asking once the video is on a climb whose send is logged', async () => {
  const saved = phone([send]);
  saved.saved.book = { sends: [{ project: { ...project, climbUuid: 'other' }, at: at + 60 * 60_000 }], since: 0 };
  const view = render(<ReviewSaved {...saved} />);
  await screen.findByText('bulk.logSend');
  await moveTo(saved, view, 'other');
  await waitFor(() => expect(screen.queryByText('bulk.logSend')).toBeNull());
});

it('asks for the new climb after a logged send was moved there', async () => {
  const saved = phone([send]);
  const view = render(<ReviewSaved {...saved} />);
  fireEvent.click(await screen.findByText('bulk.logSend'));
  await act(async () => lastSheet().onLogged('temp-1'));
  act(() => lastSheet().onClosed());
  await moveTo(saved, view, 'other');
  await screen.findByText('bulk.logSend');
  expect(screen.queryByText('attempts.linked')).toBeNull();
});

it('does not save a send twice when its sheet is closed before the save answers', async () => {
  render(<ReviewSaved {...phone([send])} />);
  fireEvent.click(await screen.findByText('bulk.logSend'));
  const { onSaving, onClosed } = lastSheet();
  const isOff = () => screen.getByText<HTMLButtonElement>('bulk.logSend').disabled;
  act(() => onSaving(true));
  act(onClosed);
  expect(isOff()).toBe(true);
  act(() => onSaving(false));
  expect(isOff()).toBe(false);
});

it('does not offer the same climb at another angle right after one of them was logged', async () => {
  const steeper = film(30, { angle: 50, outcome: 'send' });
  const other = film(40, { climbUuid: 'other', climbName: 'Other', outcome: 'send' });
  render(<ReviewSaved {...phone([send, steeper, other])} />);
  await waitFor(() => expect(screen.getAllByText('bulk.logSend')).toHaveLength(3));
  fireEvent.click(screen.getAllByText('bulk.logSend')[0]);
  await act(async () => lastSheet().onLogged('temp-1'));
  act(() => lastSheet().onClosed());
  expect(screen.getAllByText('bulk.logSend')).toHaveLength(1);
  expect(screen.getByText('bulk.unlogged 1')).toBeTruthy();
  // Only the one that was really logged says so.
  expect(screen.getAllByText('attempts.linked')).toHaveLength(1);
});

it('draws only the climb whose log opens and closes', async () => {
  render(<ReviewSaved {...phone([send, film(40, { climbUuid: 'other', climbName: 'Other', outcome: 'send' })])} />);
  await waitFor(() => expect(screen.getAllByText('bulk.logSend')).toHaveLength(2));
  heading.mockClear();
  fireEvent.click(screen.getAllByText('bulk.logSend')[0]);
  act(() => lastSheet().onClosed());
  expect(heading.mock.calls.flat()).toEqual(['The ridge', 'The ridge']);
});

it('asks for no send without a film date', async () => {
  const saved = phone([send]);
  render(<ReviewSaved {...saved} saved={{ ...saved.saved, undated: new Set([send.id]) }} />);
  await waitFor(() => expect(climbs()).toHaveLength(1));
  expect(screen.queryByText('bulk.logSend')).toBeNull();
});

it('never links to a log that has no lasting id, and still does not ask again', async () => {
  const { attach, ...props } = phone([send]);
  render(<ReviewSaved {...props} />);
  fireEvent.click(await screen.findByText('bulk.logSend'));
  expect(lastSheet().sessionId).toBeNull();
  await act(async () => lastSheet().onLogged('temp-1'));
  expect(attach).not.toHaveBeenCalled();
  expect(screen.queryByText('bulk.logSend')).toBeNull();
});

it('asks again after the sheet was closed without a log', async () => {
  render(<ReviewSaved {...phone([send])} />);
  fireEvent.click(await screen.findByText('bulk.logSend'));
  act(() => lastSheet().onClosed());
  expect(screen.getByText('bulk.logSend')).toBeTruthy();
});

it('tells to keep the originals unless personal storage has a copy', async () => {
  render(<ReviewSaved {...phone([logged])} />);
  await screen.findByText('bulk.keepOriginals');
  cleanup();
  render(<ReviewSaved {...phone([logged], { status: 'current' })} />);
  await screen.findByText('bulk.saved 1');
  expect(screen.queryByText('bulk.keepOriginals')).toBeNull();
});

it('gives a climb with two logs one row, and says what is left to label', async () => {
  const again = film(20, { climbUuid: 'done', climbName: 'Done', tickUuid: 'another log' });
  const { rerender } = render(<ReviewSaved {...phone([logged, again])} left={4} />);
  await waitFor(() => expect(climbs()).toEqual([expect.stringMatching(/^Done, .*bulk.videos 2$/)]));
  expect(screen.getByText('bulk.left 4')).toBeTruthy();
  rerender(<ReviewSaved {...phone([logged])} />);
  expect(screen.queryByText(/bulk.left/)).toBeNull();
});

it('says where linked videos are, and warns about copies only when there are some', async () => {
  const some = phone([logged, attempt]);
  const { rerender } = render(<ReviewSaved {...some} saved={{ ...some.saved, linked: 2 }} />);
  await screen.findByText('linking.saved 2');
  expect(screen.getByText('linking.stayingAndroid')).toBeTruthy();
  expect(screen.queryByText('bulk.keepOriginals')).toBeNull();
  rerender(<ReviewSaved {...some} saved={{ ...some.saved, linked: 1 }} />);
  expect(screen.getByText('linking.stayingAndroid')).toBeTruthy();
  expect(screen.getByText('bulk.keepOriginals')).toBeTruthy();
});
