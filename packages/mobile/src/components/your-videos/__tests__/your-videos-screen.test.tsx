// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { archive, choice, fakeArchive, has, open, press, putAway, startPhone } from './your-videos-harness';

import type { moveAttempts } from '../../../lib/attempts/move-attempts';
import type { Attempt } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { myRow } from '../../../lib/climb-videos/__tests__/fixture';
import { postFates } from '../../../lib/climb-videos/post-fates';
import { keyOfOwn, type OwnVideoList } from '../../video-player/own-videos';
import { YourVideos } from '../YourVideos';
import { film, other, project } from './clips';
import { back, move, phone } from './your-videos-phone';

beforeEach(startPhone);
afterEach(putAway);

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

it('has how their posts are doing at the top, which opens unless they are selecting', () => {
  render(<YourVideos archive={archive} project={project} session={null} onClose={vi.fn()} />);
  press('posting');
  expect(phone.postingSheet).toHaveBeenCalledTimes(1);
  press('late');
  press('posting');
  expect(phone.postingSheet).toHaveBeenCalledTimes(1);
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

it('says over the list what there is to say about its videos in iCloud', () => {
  open();
  expect(has('cloud line {"climbUuid":"climb"} late early posted')).toBe(true);
});

describe('a tap on a row', () => {
  const kept = new Map<string, Attempt>();
  const library = {
    ...fakeArchive,
    run: (work: () => unknown) => work(),
    catalog: { byIds: async (ids: string[]) => ids.flatMap((id) => kept.get(id) ?? []) },
  } as unknown as Archive;
  const show = () => <YourVideos archive={library} project={project} session={null} onClose={vi.fn()} />;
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

  it('opens all sends in tap order for Instagram without posting here', async () => {
    const sends = [send('a'), send('b', { postId: 'posted' })];
    phone.clips = sends;
    open('b', 'a');
    await act(async () => press('yours.shareInstagram'));
    expect(phone.instagram).toHaveBeenCalledWith(archive, [sends[1], sends[0]]);
    expect(phone.post).not.toHaveBeenCalled();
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
    expect(phone.post).toHaveBeenCalledWith(
      archive,
      [expect.objectContaining({ id: 'a' }), expect.objectContaining({ id: 'b' })],
      'library',
      [],
    );
  });

  it('offers the newest first and only passes the other selected send as a replacement', () => {
    phone.clips = [
      send('new', { recordedAt: 9 }),
      send('old', { recordedAt: 3 }),
      send('unselected', { recordedAt: 6 }),
    ];
    open('old', 'new');
    expect(has('yours.newest')).toBe(true);
    press('yours.post 1');
    expect(phone.post).toHaveBeenCalledWith(archive, [expect.objectContaining({ id: 'new' })], 'library', ['old']);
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
    expect(fakeArchive.edit.mock.calls).toEqual([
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
      ...fakeArchive,
      run: (work: () => unknown) => work(),
      catalog: { byIds: async () => [send('a', { postId: 'new' })] },
    } as unknown as Archive;
    const show = () => <YourVideos archive={library} project={null} session={null} onClose={vi.fn()} />;
    const page = render(show());
    press('a');
    phone.focused = false;
    page.rerender(show());
    phone.focused = true;
    await act(async () => page.rerender(show()));
    expect(has('yours.title')).toBe(true);
  });
});

describe('opened from a log', () => {
  const log = { ...project, tickUuid: 'log-1' };
  const everyLog = { show: 'all', angle: null, isThisLog: false };

  it('starts with its videos, with the whole climb in the filter', () => {
    render(<YourVideos archive={archive} project={log} session={null} onClose={vi.fn()} />);
    expect(phone.query).toHaveBeenLastCalledWith(log, { ...everyLog, isThisLog: true });
    // The control and its row in the menu both say it.
    expect(screen.getAllByText('yours.filterThisLog').length).toBeGreaterThan(0);
  });

  it('offers an import when it has none, and the videos of the climb only when there are some', () => {
    phone.clips = [];
    phone.extent = { count: 2, angles: [40] };
    const page = render(<YourVideos archive={archive} project={log} session={null} onClose={vi.fn()} />);
    expect(has('yours.emptyLog')).toBe(true);
    expect(has('yours.filterNone')).toBe(false);
    press('yours.wholeClimb');
    expect(phone.query).toHaveBeenLastCalledWith(log, everyLog);
    page.unmount();
    phone.extent = { count: 0, angles: [] };
    render(<YourVideos archive={archive} project={log} session={null} onClose={vi.fn()} />);
    expect(has('yours.emptyLog')).toBe(true);
    expect(has('yours.wholeClimb')).toBe(false);
  });
});

it('says that some are posted only when some are', () => {
  phone.clips = [film('late', 9)];
  open();
  expect(has('yours.private')).toBe(true);
  cleanup();
  phone.clips = [film('late', 9), film('posted', 5, 'post')];
  open();
  expect(has('attempts.private')).toBe(true);
});

it('lets them ask for more when the last pages had nothing to show', async () => {
  const gone = (id: string) => film(id, 1, id);
  act(() => postFates.hear(['one', 'two', 'three'].map((id) => myRow({ id, state: 'REMOVED' }))));
  phone.clips = [gone('one')];
  phone.pages = [[gone('two')], [gone('three')], [film('up', 1, 'post')]];
  const show = () => <YourVideos archive={archive} project={project} session={null} onClose={vi.fn()} />;
  const page = render(show());
  const arrives = () => {
    phone.clips = [...phone.clips, ...(phone.pages.shift() ?? [])];
    page.rerender(show());
  };
  press('attempts.shared');
  arrives();
  arrives();
  await waitFor(() => expect(has('yours.filterNoneYet')).toBe(true));
  phone.next.mockClear();
  press('settings.showMore');
  expect(phone.next).toHaveBeenCalledOnce();
  arrives();
  expect([has('up'), has('settings.showMore')]).toEqual([true, false]);
});

describe('where they came from', () => {
  const everything = () => render(<YourVideos archive={archive} project={null} session={null} onClose={vi.fn()} />);

  it('has the videos to sort with all climbs, and never on the page of one', () => {
    phone.toSort = 3;
    open();
    expect(has('3 to sort')).toBe(false);
    cleanup();
    everything();
    press('3 to sort');
    expect(phone.review).toHaveBeenCalledWith(archive, 'resume', 'library');
  });

  it('has the way to what the last import filed for as long as Undo works', async () => {
    Object.assign(phone, { filed: [{ id: 'late' }, { id: 'early' }] });
    everything();
    fireEvent.click(await screen.findByText('wizard.done.filed 2'));
    expect(phone.review).toHaveBeenCalledWith(archive, 'resume', 'library', undefined, undefined, 'done');
    cleanup();
    open();
    await act(async () => {});
    expect(has('wizard.done.filed 2')).toBe(false);
    cleanup();
    phone.filed = [];
    everything();
    await act(async () => {});
    expect(screen.queryByText(/wizard.done.filed/)).toBeNull();
  });

  it('puts an import on the climb, or lets them sort it when there is none', async () => {
    open();
    press('attempts.addToClimb');
    await waitFor(() => expect(phone.start).toHaveBeenCalledOnce());
    expect(phone.review).not.toHaveBeenCalled();
    cleanup();
    everything();
    press('attempts.import');
    expect(phone.review).toHaveBeenCalledWith(archive, 'add', 'library');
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

it('puts the name over the page once it is found, and keeps it with a filter that has no videos', () => {
  const nameless = { ...project, climbName: '' };
  const show = () => <YourVideos archive={archive} project={nameless} session={null} onClose={vi.fn()} />;
  phone.clips = [{ ...film('late', 9), climbName: 'Unknown Climb' }];
  const page = render(show());
  expect(has('detail.unknownClimb')).toBe(true);
  phone.clips = [film('late', 9)];
  page.rerender(show());
  expect([has('The ridge'), has('detail.unknownClimb')]).toEqual([true, false]);
  phone.clips = [];
  page.rerender(show());
  expect(has('The ridge')).toBe(true);
});
