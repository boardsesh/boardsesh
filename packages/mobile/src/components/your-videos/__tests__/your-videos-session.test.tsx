// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { archive, choice, has, press, putAway, startPhone } from './your-videos-harness';

import { keyOfOwn, type OwnVideoList } from '../../video-player/own-videos';
import { YourVideos } from '../YourVideos';
import { film, other } from './clips';
import { move, phone } from './your-videos-phone';

// The page of one session: the videos of an evening, on whichever climbs.

const evening = { id: 's1', startedAt: 1_000, endedAt: 9_000 };
const show = (title = 'Tuesday crew') =>
  render(<YourVideos archive={archive} project={null} session={{ session: evening, title }} onClose={vi.fn()} />);
const waits = async (waiting: number) => {
  phone.sessionVideos.mockResolvedValue({ waiting, saved: 2 });
  show();
  await screen.findByText(`${waiting} to sort`);
};

beforeEach(() => {
  startPhone();
  phone.sessionVideos.mockResolvedValue({ waiting: 0, saved: 2 });
  phone.clips = [film('late', 9), { ...film('early', 2), ...other }];
});
afterEach(putAway);

it('is about that session, and has its name over the videos', () => {
  show();
  expect(phone.query).toHaveBeenLastCalledWith(null, { show: 'all', angle: null, isThisLog: false }, evening);
  expect(has('Tuesday crew')).toBe(true);
  cleanup();
  show('');
  expect(has('bulk.session')).toBe(true);
});

it('names the climb of each video, as the whole library does', () => {
  show();
  expect(has('names the climb of late')).toBe(true);
});

it('counts only the videos of this session as waiting, and sorts them for it', async () => {
  phone.toSort = 40;
  await waits(3);
  expect(has('40 to sort')).toBe(false);
  press('3 to sort');
  expect(phone.review).toHaveBeenCalledWith(archive, 'resume', 'session', evening);
});

it('imports for the session, and has no camera without a climb', () => {
  show();
  press('attempts.import');
  expect(phone.review).toHaveBeenCalledWith(archive, 'add', 'session', evening);
  expect(phone.start).not.toHaveBeenCalled();
  expect(has('attempts.record')).toBe(false);
});

it('plays the videos of all its climbs one after the other', () => {
  show();
  press('watch early');
  const { own } = phone.player.mock.calls[0][0] as { own: OwnVideoList };
  expect(own.now().pages.map(keyOfOwn)).toEqual(['attempt-early', 'attempt-late']);
});

it('posts what they select from there as from the library', () => {
  phone.clips = ['late', 'early'].map((id, index) => ({
    ...film(id, 9 - index),
    ...(index ? other : {}),
    outcome: 'send' as const,
  }));
  show();
  press('late');
  press('early');
  press('yours.post 2');
  expect(phone.post).toHaveBeenCalledWith(
    archive,
    [expect.objectContaining({ id: 'late' }), expect.objectContaining({ id: 'early' })],
    'library',
    [],
  );
});

it('moves one to another climb without a climb of its own to start from', async () => {
  show();
  press('late');
  press('attempts.move');
  act(() => choice().onChoose(other));
  await waitFor(() => expect(has('attempts.moved 1 Next door')).toBe(true));
  expect(move).toHaveBeenCalledWith(archive, ['late'], other, expect.any(Function));
  expect(has('yours.title')).toBe(true);
});

it('says that the session has none, and offers an import', () => {
  phone.clips = [];
  phone.extent = { count: 0, angles: [] };
  show();
  expect(has('yours.emptySession')).toBe(true);
  expect(has('yours.empty')).toBe(false);
});
