// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Fragment, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Attempt, AttemptProject } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { ReviewSaved } from '../ReviewSaved';

type Container = { children: ReactNode };
type List = {
  data: unknown[];
  renderItem: (row: { item: unknown; index: number }) => ReactNode;
  keyExtractor: (item: unknown) => string;
  ListHeaderComponent: ReactNode;
};
type Sheet = { sessionId: string | null; onLogged: (tickUuid: string | null) => void; onClosed: () => void };
const { openAttempts, sheet, shown, session } = vi.hoisted(() => ({
  openAttempts: vi.fn(),
  sheet: vi.fn(),
  shown: { revision: 0 },
  session: vi.fn(async () => 'its session'),
}));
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
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <p>{children}</p> }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress }: Container & { onPress: () => void }) => (
    <button data-testid="climb" onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('../ClimbHeading', () => ({
  ClimbHeading: ({ project: { climbName }, detail }: { project: { climbName: string }; detail: string }) => (
    <span>{[climbName, detail].join(', ')}</span>
  ),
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

function phone(rows: Attempt[], sync?: { enabled: boolean }) {
  const attach = vi.fn(async () => {});
  const archive = {
    owner: 'me',
    sync,
    attach,
    current: () => true,
    run: (work: () => unknown) => work(),
    catalog: { byIds: vi.fn(async () => rows) },
  } as unknown as Archive;
  const saved = { ids: rows.map(({ id }) => id), covers: [], settled: new Set<string>() };
  return { archive, attach, saved };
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
  const { archive, attach, saved } = phone([attempt, send]);
  const visit = { id: 's1', startedAt: at, endedAt: at + 60 * 60_000 };
  render(<ReviewSaved archive={archive} saved={saved} session={visit} />);
  fireEvent.click(await screen.findByText('bulk.logSend'));
  expect(attach).not.toHaveBeenCalled();
  expect(lastSheet().sessionId).toBe('s1');
  act(() => lastSheet().onLogged('tick'));
  await waitFor(() => expect(attach).toHaveBeenCalledWith([attempt.id, send.id], 'tick', 'its session'));
  expect(screen.queryByText('bulk.logSend')).toBeNull();
  expect(screen.getByText('attempts.linked')).toBeTruthy();
});

it('never links to a log that has no lasting id, and still does not ask again', async () => {
  const { archive, attach, saved } = phone([send]);
  render(<ReviewSaved archive={archive} saved={saved} />);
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
  render(<ReviewSaved {...phone([logged], { enabled: true })} />);
  await screen.findByText('bulk.saved 1');
  expect(screen.queryByText('bulk.keepOriginals')).toBeNull();
});
