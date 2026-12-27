// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Attempt, AttemptProject } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { LogSend } from '../LogSend';

const { sheet, book, climb, sessions } = vi.hoisted(() => ({
  sheet: vi.fn(),
  book: { logbook: [] as { climb_uuid: string }[], fetchedUuids: new Set<string>(), boards: [] as unknown[] },
  climb: { isLoading: false },
  sessions: {} as Record<string, { startedAt: string }>,
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useSessionSummary: (id: string | null) => ({ data: id === null ? undefined : sessions[id] }),
}));
vi.mock('../../LogAscentSheet', () => ({
  LogAscentSheet: (props: object) => {
    sheet(props);
    return null;
  },
}));
vi.mock('@boardsesh/board-react', () => ({
  useLogbook: (board: unknown) => {
    book.boards.push(board);
    return book;
  },
}));
vi.mock('../use-project-climb', () => ({
  useProjectClimb: () => ({ climb: null, config: null, isLoading: climb.isLoading }),
}));

const at = Date.UTC(2026, 11, 21, 18);
const project: AttemptProject = {
  boardName: 'tension',
  climbName: 'The ridge',
  climbUuid: 'climb',
  angle: 40,
  isMirror: false,
  layoutId: 1,
  tickUuid: null,
  sessionId: null,
};
const go = (minutesBefore: number) =>
  ({ ...project, recordedAt: at - minutesBefore * 60_000, outcome: 'try' }) as unknown as Attempt;
type Shown = {
  visible: boolean;
  tries?: number;
  isTried: boolean;
  climbedOn?: Date;
  isDayOnly?: boolean;
  sessionId: string | null;
};
const last = () => sheet.mock.lastCall?.[0] as Shown;
function open(list: () => Promise<Attempt[]>, when: { at?: number | null; sessionId?: string | null } = {}) {
  const archive = { run: (work: () => unknown) => work(), catalog: { list: vi.fn(list) } } as unknown as Archive;
  const props = {
    archive,
    project,
    at,
    sessionId: null,
    onSaving: vi.fn(),
    onLogged: vi.fn(),
    onClosed: vi.fn(),
    ...when,
  };
  return { archive, props, ...render(<LogSend {...props} />) };
}

beforeEach(() => {
  sheet.mockClear();
  climb.isLoading = false;
  delete sessions.evening;
  Object.assign(book, { logbook: [], fetchedUuids: new Set(['climb']), boards: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('opens on the film with the goes the archive has, also from before this import', async () => {
  const { archive } = open(async () => [go(20), go(5)]);
  expect(last().visible).toBe(false);
  await waitFor(() =>
    expect(last()).toMatchObject({ visible: true, tries: 3, isTried: true, climbedOn: new Date(at) }),
  );
  expect(archive.catalog.list).toHaveBeenCalledWith({
    boardName: 'tension',
    climbUuid: 'climb',
    until: at,
    limit: 250,
  });
});

it('may only be a flash when the logbook of the climb’s own board has nothing', async () => {
  const { rerender, props } = open(async () => []);
  await waitFor(() => expect(last()).toMatchObject({ visible: true, tries: 1, isTried: false }));
  expect(new Set(book.boards)).toEqual(new Set(['tension']));
  Object.assign(book, { logbook: [{ climb_uuid: 'climb' }] });
  rerender(<LogSend {...props} />);
  expect(last().isTried).toBe(true);
  Object.assign(book, { logbook: [], fetchedUuids: new Set() });
  rerender(<LogSend {...props} />);
  expect(last().isTried).toBe(true);
});

it('opens without a day for a video that nobody knows the time of', async () => {
  const { archive } = open(async () => [go(5)], { at: null });
  await waitFor(() => expect(last()).toMatchObject({ visible: true, tries: 1, isTried: false, sessionId: null }));
  expect(last().climbedOn).toBeUndefined();
  expect(archive.catalog.list).toHaveBeenCalledWith({ boardName: 'tension', climbUuid: 'climb', limit: 250 });
});

it('opens on the day of the session it was imported for, and claims no time', async () => {
  vi.useFakeTimers();
  const { rerender, props } = open(async () => [], { at: null, sessionId: 'evening' });
  await act(async () => {});
  // The sheet keeps the day it opens with, so it waits for it.
  expect(last().visible).toBe(false);
  sessions.evening = { startedAt: new Date(at).toISOString() };
  rerender(<LogSend {...props} />);
  expect(last()).toMatchObject({ visible: true, climbedOn: new Date(at), isDayOnly: true, sessionId: 'evening' });
});

it('leaves the session out when nobody says which day that was', async () => {
  vi.useFakeTimers();
  open(async () => [], { at: null, sessionId: 'evening' });
  await act(async () => {});
  await act(async () => void vi.advanceTimersByTime(2_000));
  expect(last()).toMatchObject({ visible: true, sessionId: null });
  expect(last().climbedOn).toBeUndefined();
});

it('opens without the flash when the archive does not answer', async () => {
  open(() => Promise.reject(new Error('closed')));
  await waitFor(() => expect(last()).toMatchObject({ visible: true, tries: 1, isTried: true }));
});

it('waits for the climb, and not for ever', async () => {
  vi.useFakeTimers();
  climb.isLoading = true;
  const onShown = vi.fn();
  const { props, rerender } = open(async () => []);
  rerender(<LogSend {...props} onShown={onShown} />);
  await act(async () => {});
  expect([last().visible, onShown.mock.calls.length]).toEqual([false, 0]);
  await act(async () => void vi.advanceTimersByTime(2_000));
  expect([last().visible, onShown.mock.calls.length]).toEqual([true, 1]);
});
