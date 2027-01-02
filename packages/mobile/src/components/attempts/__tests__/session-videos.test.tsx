// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ImportJob } from '../../../lib/attempts/import-job-state';
import { SessionVideos } from '../SessionVideos';

const { phone, open, see } = vi.hoisted(() => ({
  open: vi.fn(),
  see: vi.fn(),
  phone: {
    archive: null as { owner: string; current: () => boolean; sessionVideos: () => Promise<unknown> } | null,
    job: null as ImportJob | null,
    offline: false,
  },
}));
vi.mock('react-i18next', () => {
  const words = { t: (key: string, args?: object) => [key, ...Object.values(args ?? {})].join(' ') };
  return { useTranslation: () => words };
});
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => phone.offline }));
vi.mock('../../../lib/clock', () => ({ nowMs: () => 5000 }));
vi.mock('../../../lib/attempts/use-archive', () => ({
  useArchive: () => phone.archive,
  useArchiveRevision: () => 0,
}));
vi.mock('../../../lib/attempts/import-job-state', () => ({
  useImportJob: () => phone.job,
  useImportState: () => {
    const isStopped = phone.job?.phase === 'done';
    if (!phone.job || (isStopped && phone.job.slots.length === 0)) {
      return null;
    }
    return isStopped ? 'stopped' : 'running';
  },
}));
vi.mock('../open-review', () => ({ openReview: open }));
vi.mock('../open-attempts', () => ({ openSessionVideos: see }));
vi.mock('../../video-post/SessionPostOffer', () => ({
  SessionPostOffer: () => <span>Choose sends</span>,
}));
vi.mock('../use-import-text', () => ({ useImportText: () => ({ text: 'Importing 4 of 12' }) }));
vi.mock('../SessionVideosView', () => ({
  SessionVideosView: ({
    title,
    detail,
    onPress,
    postAction,
  }: {
    title: ReactNode;
    detail?: ReactNode;
    onPress: () => void;
    postAction?: ReactNode;
  }) => (
    <>
      <button onClick={onPress}>
        {title} | {detail}
      </button>
      {postAction}
    </>
  ),
}));

const session = { id: 's1', startedAt: Date.UTC(2026, 11, 20, 18), endedAt: Date.UTC(2026, 11, 20, 20) };
const props = {
  sessionId: 's1',
  title: 'Tuesday crew',
  startedAt: '2026-12-20T18:00:00Z',
  endedAt: '2026-12-20T20:00:00Z',
  hasLogs: true,
};
const has = (waiting: number, saved: number) => {
  phone.archive = { owner: 'me', current: () => true, sessionVideos: vi.fn(async () => ({ waiting, saved })) };
};
const row = async () => (await screen.findByRole('button')).textContent;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(phone, { job: null, offline: false });
  has(0, 0);
});
afterEach(cleanup);

it('offers the import with this session, after telling the screen it is on', async () => {
  const onOpen = vi.fn(() => expect(open).not.toHaveBeenCalled());
  render(<SessionVideos {...props} onOpen={onOpen} />);
  expect(await row()).toBe('attempts.import | bulk.entry.match');
  expect(screen.queryByText('Choose sends')).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledWith(phone.archive, 'add', 'session', session);
});

it('says what an import can do here', async () => {
  const { rerender } = render(<SessionVideos {...props} hasLogs={false} />);
  expect(await row()).toContain('bulk.entry.pick');
  phone.offline = true;
  rerender(<SessionVideos {...props} hasLogs />);
  expect(await row()).toContain('bulk.entry.offline');
});

it('comes back to videos that wait first, and then opens the ones that are saved and says how many', async () => {
  has(8, 3);
  render(<SessionVideos {...props} />);
  expect(await row()).toBe('bulk.resume 8 | bulk.entry.waiting');
  expect(screen.getByText('Choose sends')).toBeTruthy();
  fireEvent.click(screen.getByRole('button'));
  expect(open).toHaveBeenLastCalledWith(phone.archive, 'resume', 'session', session);
  cleanup();
  open.mockClear();
  has(0, 12);
  const onOpen = vi.fn(() => expect(see).not.toHaveBeenCalled());
  render(<SessionVideos {...props} onOpen={onOpen} />);
  expect(await row()).toBe('yours.title | bulk.entry.saved 12');
  expect(screen.getByText('Choose sends')).toBeTruthy();
  fireEvent.click(screen.getByRole('button'));
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(see).toHaveBeenCalledWith({ session, title: 'Tuesday crew' }, 'me');
  expect(open).not.toHaveBeenCalled();
});

it('keeps posting out of an offline or busy session, and still shows what is saved', async () => {
  has(0, 3);
  phone.offline = true;
  const view = render(<SessionVideos {...props} />);
  expect(await row()).toContain('bulk.entry.saved 3');
  expect(screen.queryByText('Choose sends')).toBeNull();
  phone.offline = false;
  phone.job = { phase: 'importing' } as ImportJob;
  view.rerender(<SessionVideos {...props} />);
  expect(await row()).toContain('Importing');
  expect(screen.queryByText('Choose sends')).toBeNull();
});

it('shows a running import instead, and nothing at all without private videos', async () => {
  phone.job = { phase: 'importing' } as ImportJob;
  render(<SessionVideos {...props} />);
  expect(await row()).toContain('Importing 4 of 12');
  fireEvent.click(screen.getByRole('button'));
  expect(open).toHaveBeenLastCalledWith(phone.archive, 'resume', 'session', session);
  cleanup();
  phone.archive = null;
  render(<SessionVideos {...props} />);
  await waitFor(() => expect(screen.queryByRole('button')).toBeNull());
});

it('says what did not come through and leads to its Try again', async () => {
  phone.job = { phase: 'done', slots: [{}] } as unknown as ImportJob;
  render(<SessionVideos {...props} />);
  expect(await row()).toContain('Importing 4 of 12');
  fireEvent.click(screen.getByRole('button'));
  expect(open).toHaveBeenLastCalledWith(phone.archive, 'resume', 'session', session);
});

it('runs a session without an end up to now', async () => {
  render(<SessionVideos {...props} startedAt={null} endedAt={null} />);
  await row();
  expect(phone.archive?.sessionVideos).toHaveBeenCalledWith({ id: 's1', startedAt: null, endedAt: 5000 });
});
