// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LoggedSend } from '../../../lib/attempts/match-clips';
import type { ReviewSession } from '../../../lib/attempts/review-session';
import type { SendBook } from '../../../lib/attempts/saved-piles';
import type { Attempt, AttemptProject } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { useLogSaved } from '../use-log-saved';

type Sheet = {
  at: number;
  sessionId: string | null;
  onSaving: (isSaving: boolean) => void;
  onLogged: (tickUuid: string | null) => void;
  onClosed: () => void;
};
const { sheet, session } = vi.hoisted(() => ({ sheet: vi.fn(), session: vi.fn(async () => 'its session') }));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../lib/attempts/attachment-session', () => ({ attachmentSession: session }));
vi.mock('../LogSend', () => ({
  LogSend: (props: Sheet) => {
    sheet(props);
    return null;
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
const attempt = film(10);
const send = film(14, { outcome: 'send' });
const attach = vi.fn(async () => {});
const archive = { owner: 'me', attach, current: () => true } as unknown as Archive;
const onLogged = vi.fn<(logged: LoggedSend) => void>();

type Props = { clips: Attempt[]; book?: SendBook; visit?: ReviewSession; undated?: Set<string> };
const NO_SENDS: SendBook = { sends: [], since: -Infinity };
const NONE = new Set<string>();

/** A button for every send that no log knows about, and a word under each climb that was logged. */
function Saved({ clips, book = NO_SENDS, visit, undated = NONE }: Props) {
  const {
    piles,
    logged,
    waiting,
    log,
    sheet: open,
  } = useLogSaved({
    archive,
    clips,
    undated,
    book,
    session: visit,
    onLogged,
  });
  return (
    <>
      {piles.map((pile) => (
        <div key={pile.key}>
          {pile.unloggedAt === null ? null : (
            <button disabled={waiting.has(pile.key)} onClick={() => log(pile, pile.unloggedAt ?? 0)}>
              log
            </button>
          )}
          {pile.clips.some((clip) =>
            logged.has(JSON.stringify([clip.id, clip.boardName, clip.climbUuid, clip.angle])),
          ) ? (
            <p>linked</p>
          ) : null}
        </div>
      ))}
      {open}
    </>
  );
}

const logs = () => screen.queryAllByRole<HTMLButtonElement>('button', { name: 'log' });
const lastSheet = () => sheet.mock.lastCall?.[0] as Sheet;
const openSheet = (index = 0) => fireEvent.click(logs()[index]);

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it('links the videos to the log the climber made, and offers that send once', async () => {
  render(<Saved clips={[attempt, send]} visit={{ id: 's1', startedAt: at, endedAt: at + 60 * 60_000 }} />);
  openSheet();
  expect(attach).not.toHaveBeenCalled();
  expect(lastSheet().sessionId).toBe('s1');
  await act(async () => lastSheet().onLogged('tick'));
  expect(attach).toHaveBeenCalledWith([attempt.id, send.id], 'tick', 'its session');
  expect(logs()).toHaveLength(0);
  expect(screen.getByText('linked')).toBeTruthy();
  // So that the next save of this review does not offer it either.
  expect(onLogged).toHaveBeenCalledWith({ project, at: send.recordedAt });
});

it('stops asking once the video is on a climb whose send is logged', () => {
  const book = { sends: [{ project: { ...project, climbUuid: 'other' }, at: at + 60 * 60_000 }], since: 0 };
  const view = render(<Saved clips={[send]} book={book} />);
  expect(logs()).toHaveLength(1);
  view.rerender(<Saved clips={[{ ...send, climbUuid: 'other' }]} book={book} />);
  expect(logs()).toHaveLength(0);
});

it('asks for the new climb after a logged send was moved there', async () => {
  const view = render(<Saved clips={[send]} />);
  openSheet();
  await act(async () => lastSheet().onLogged('temp-1'));
  act(() => lastSheet().onClosed());
  view.rerender(<Saved clips={[{ ...send, climbUuid: 'other' }]} />);
  expect(logs()).toHaveLength(1);
  expect(screen.queryByText('linked')).toBeNull();
});

it('does not save a send twice when its sheet is closed before the save answers', () => {
  render(<Saved clips={[send]} />);
  openSheet();
  const { onSaving, onClosed } = lastSheet();
  act(() => onSaving(true));
  act(onClosed);
  expect(logs()[0].disabled).toBe(true);
  act(() => onSaving(false));
  expect(logs()[0].disabled).toBe(false);
});

it('does not offer the same climb at another angle right after one of them was logged', async () => {
  const steeper = film(30, { angle: 50, outcome: 'send' });
  const other = film(40, { climbUuid: 'other', climbName: 'Other', outcome: 'send' });
  render(<Saved clips={[send, steeper, other]} />);
  expect(logs()).toHaveLength(3);
  openSheet();
  await act(async () => lastSheet().onLogged('temp-1'));
  act(() => lastSheet().onClosed());
  expect(logs()).toHaveLength(1);
  // Only the one that was really logged says so.
  expect(screen.getAllByText('linked')).toHaveLength(1);
});

it('asks for no send without a film date', () => {
  render(<Saved clips={[send]} undated={new Set([send.id])} />);
  expect(logs()).toHaveLength(0);
});

it('never links to a log that has no lasting id, and still does not ask again', async () => {
  render(<Saved clips={[send]} />);
  openSheet();
  expect(lastSheet().sessionId).toBeNull();
  await act(async () => lastSheet().onLogged('temp-1'));
  expect(attach).not.toHaveBeenCalled();
  expect(logs()).toHaveLength(0);
});

it('asks again after the sheet was closed without a log', () => {
  render(<Saved clips={[send]} />);
  openSheet();
  act(() => lastSheet().onClosed());
  expect(logs()).toHaveLength(1);
});
