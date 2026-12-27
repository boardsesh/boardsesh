// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  archive,
  closed,
  fails,
  fileOf,
  has,
  hasRead,
  openings,
  openingsOf,
  openPlayer,
  releases,
  starts,
  startLibrary,
} from './attempt-harness';
import { app } from './fake-app';
import { library } from './fake-library';
import { list } from './fake-list';
import { alive, mostWhile, press, settled } from './watching';

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { becomes, newest, reports } from '../../video-compare/__tests__/fake-video';
import { appGoes, native } from '../../video-post/__tests__/fake-native';
import { videoToWatch } from '../open-video';

// A private attempt in the player: it plays from this phone, and every file is let go of once.

const on = (index: number) => within(screen.getByTestId(`page ${index}`));
const words = (index: number) => on(index).getByTestId('page-words').textContent ?? '';
const buttons = (index: number) =>
  on(index)
    .getAllByRole('button')
    .map((each) => each.getAttribute('aria-label') ?? each.textContent);
/** The one on the rail, which comes after its twin in ⋯. */
const edit = async () => {
  const button = on(0).getAllByRole('button', { name: 'Trim and crop' }).at(-1);
  fireEvent.click(button ?? document.body);
  await settled();
  await settled();
};
const files = () => alive().map(({ source }) => (typeof source === 'string' ? source : source.uri).split('/').at(-1));

beforeEach(startLibrary);
afterEach(cleanup);

describe('the page of an attempt', () => {
  it('plays the part they kept, from this phone, and says that nobody else sees it', async () => {
    await openPlayer([has('one', { startMs: 4_000, endMs: 10_000 })]);
    await starts('one');
    expect(newest(fileOf('one'))).toMatchObject({ playing: true, currentTime: 4 });
    expect(screen.getByTestId('scrubber').textContent).toContain('0 of 6');
    expect(words(0)).toContain('You');
    expect(words(0)).toContain('Only you can see this');
    expect(words(0)).toContain('Climb one');
    expect(screen.getByTestId('attempt-pill').textContent).toBe('Not posted');
    // The words on the page fade. This is no part of them.
    expect(within(screen.getByTestId('page-words')).queryByTestId('attempt-pill')).toBeNull();
  });

  it('lets go of its file under another screen, such as its climb, and is back paused where it was', async () => {
    const view = await openPlayer([has('one')]);
    await starts('one');
    reports(fileOf('one'), 7);
    app.focused = false;
    await view.again();
    expect([alive(), releases('one')]).toEqual([[], [1]]);
    app.focused = true;
    await view.again();
    await starts('one');
    expect(newest(fileOf('one'))).toMatchObject({ playing: false, currentTime: 7 });
    expect(releases('one')).toEqual([1, 0]);
  });

  it('has nothing on it that needs other people', async () => {
    await openPlayer([has('one', { outcome: 'send' })]);
    await starts('one');
    const all = buttons(0).join(' | ');
    for (const word of ['Like', 'Comments', 'Share link', 'Follow', 'Climb later', 'Report', 'Save to']) {
      expect(all).not.toContain(word);
    }
    expect(all).toContain('Trim and crop');
  });

  it('tells the server nothing: no links, no likes and no watch history', async () => {
    await openPlayer([has('one'), has('two')]);
    await starts('one');
    await hasRead('one');
    reports(fileOf('one'), 20, 29.9);
    await list.dragsTo(1);
    await starts('two');
    cleanup();
    await settled();
    expect([app.linksAsked, app.batches, app.votes, app.sent, app.watched]).toEqual([0, [], [], [], []]);
  });

  it('can be heard, with the one sound that all pages share', async () => {
    await openPlayer([has('one'), has('two')]);
    await starts('one');
    expect(newest(fileOf('one')).muted).toBe(true);
    fireEvent.click(on(0).getByRole('button', { name: 'Turn sound on' }));
    expect(newest(fileOf('one')).muted).toBe(false);
    await hasRead('one');
    await starts('two');
    expect(newest(fileOf('two')).muted).toBe(true);
    await list.dragsTo(1);
    expect(newest(fileOf('two')).muted).toBe(false);
  });

  it('opens its climb, which never came from the climb’s own player', async () => {
    await openPlayer([has('one')]);
    fireEvent.click(on(0).getByTestId('climb picture'));
    expect([app.done, app.isFromClimb]).toEqual([['open the climb'], false]);
  });

  // The editor's own frames are in `trim-and-crop.test.tsx`.
  it('masks every frame', async () => {
    await openPlayer([has('one')]);
    await starts('one');
    expect(screen.getByTestId('frames').closest('[data-testid="masked"]')).not.toBeNull();
  });

  it('offers Post for a send, to somebody who can post, and opens the Post screen', async () => {
    await openPlayer([has('try'), has('sent', { outcome: 'send' })]);
    expect(buttons(0)).not.toContain('Post');
    await list.dragsTo(1);
    expect(on(1).getByRole('button', { name: 'Post' })).toBeTruthy();
    press('Post');
    await settled();
    expect(library.reviewed).toEqual([{ id: 'sent', uri: 'file:///sent.mp4' }]);
    cleanup();

    app.canPost = false;
    await openPlayer([has('sent', { outcome: 'send' })]);
    expect(buttons(0)).not.toContain('Post');
  });

  it('no longer says it is not posted once it is', async () => {
    await openPlayer([has('sent', { outcome: 'send', postId: 'video-9' })]);
    expect(screen.getByTestId('attempt-pill').textContent).toBe('Posted');
    expect(words(0)).not.toContain('Only you can see this');
    expect(buttons(0)).not.toContain('Post');
  });

  it('has everything there is to do with it in ⋯, and closes once it is deleted', async () => {
    const opened: string[] = [];
    await openPlayer([has('one')], { seeAttempts: () => opened.push('my attempts') });
    await starts('one');
    const inMenu = ['Trim and crop', 'Compare', 'Share to Instagram', 'All your videos', 'Change log', 'Remove'];
    // It is on the rail as well.
    expect(buttons(0).filter((name) => inMenu.includes(name ?? ''))).toEqual([...inMenu, 'Trim and crop']);
    press('All your videos');
    await settled();
    expect(opened).toEqual(['my attempts']);

    library.plan.mockResolvedValue([{ id: 'one', bytes: 1, isElsewhere: false, isLastCopy: true }]);
    press('Remove');
    await settled();
    expect(app.asked).toMatchObject([{ title: 'Remove this video?', confirmLabel: 'Remove', cancelLabel: 'Cancel' }]);
    expect([library.remove.mock.calls.length, closed.mock.calls.length]).toEqual([0, 0]);
    app.answers = [true];
    press('Remove');
    await settled();
    expect([library.remove.mock.calls.length, closed.mock.calls.length]).toEqual([1, 1]);
  });

  it('lets go of the file before anything is deleted, and never opens it again', async () => {
    await openPlayer([has('one')]);
    await starts('one');
    library.plan.mockResolvedValue([{ id: 'one', bytes: 1, isElsewhere: false, isLastCopy: true }]);
    app.answers = [true];
    const atRemoval: unknown[] = [];
    library.remove.mockImplementation(async () => void atRemoval.push(releases('one'), files()));
    press('Remove');
    await settled();
    expect(atRemoval).toEqual([[1], []]);
    // The page is still there while it closes.
    await settled();
    expect([openingsOf('one').length, closed.mock.calls.length]).toEqual([1, 1]);
    expect(buttons(0)).not.toContain('Try again');
  });

  it('plays on when they keep it after all', async () => {
    await openPlayer([has('one')]);
    await starts('one');
    reports(fileOf('one'), 7);
    library.plan.mockResolvedValue([{ id: 'one', bytes: 1, isElsewhere: false, isLastCopy: true }]);
    app.answers = [false];
    press('Remove');
    await settled();
    expect([library.remove.mock.calls.length, releases('one')]).toEqual([0, [1, 0]]);
    await starts('one');
    expect(newest(fileOf('one'))).toMatchObject({ currentTime: 7, playing: true });
  });

  it('goes back to Your videos by closing when the player lies on it, so there is never a second one', async () => {
    await openPlayer([has('one')]);
    const before = app.pushed.length;
    press('All your videos');
    expect([closed.mock.calls.length, app.pushed.length]).toEqual([1, before]);
  });

  it('closes when somebody else signs in', async () => {
    const view = await openPlayer([has('one')]);
    library.archive = Object.assign({}, archive(), { owner: 'kim' });
    await view.again();
    expect(closed).toHaveBeenCalled();
    expect(releases('one')).toEqual([1]);
  });

  it('closes once when the sign-out takes the library and the account away together', async () => {
    const view = await openPlayer([has('one')]);
    library.archive = Object.assign({}, archive(), { owner: 'kim' });
    app.account = 2;
    await view.again();
    expect(closed).toHaveBeenCalledOnce();
  });

  it('closes once when the sign-out takes the library first and the account after it', async () => {
    const view = await openPlayer([has('one')]);
    library.archive = Object.assign({}, archive(), { owner: 'kim' });
    await view.again();
    app.account = 2;
    await view.again();
    expect(closed).toHaveBeenCalledOnce();
  });
});

/** They said yes, and the library is still at it. */
async function deleting() {
  const view = await openPlayer([has('one')]);
  await starts('one');
  library.plan.mockResolvedValue([{ id: 'one', bytes: 1, isElsewhere: false, isLastCopy: true }]);
  app.answers = [true];
  let finish = () => {};
  library.remove.mockImplementation(() => new Promise<void>((resolve) => void (finish = resolve)));
  press('Remove');
  await settled();
  expect(library.remove).toHaveBeenCalledOnce();
  return { view, finish: () => act(async () => finish()) };
}

describe('leaving while it is deleted', () => {
  it('closes once after ✕, and never the screen under the player', async () => {
    const { view, finish } = await deleting();
    press('Close');
    expect(closed).toHaveBeenCalledOnce();
    view.unmount();
    await finish();
    expect(closed).toHaveBeenCalledOnce();
  });

  it('closes nothing more after Back on Android', async () => {
    const { view, finish } = await deleting();
    view.unmount();
    await finish();
    expect(closed).not.toHaveBeenCalled();
  });
});

// Closing goes back from whatever is in front. Under another screen, that is the other screen, and the player stays.
describe('a close while another screen is over the player', () => {
  it('still lets ✕ close the player once it is in front again', async () => {
    const { view, finish } = await deleting();
    app.focused = false;
    await view.again();
    await finish();
    expect(closed).toHaveBeenCalledOnce();
    app.focused = true;
    await view.again();
    press('Close');
    expect(closed).toHaveBeenCalledTimes(2);
  });

  it('closes after a sign-out once it is in front again, where it has nothing left to show', async () => {
    const view = await openPlayer([has('one')]);
    app.focused = false;
    library.archive = Object.assign({}, archive(), { owner: 'kim' });
    app.account = 2;
    await view.again();
    expect([closed.mock.calls.length, screen.queryByRole('button', { name: 'Close' })]).toEqual([1, null]);
    app.focused = true;
    await view.again();
    expect(closed).toHaveBeenCalledTimes(2);
  });

  it('keeps what it plays until the screen goes, also when it is in front again', async () => {
    const { finish, view } = await deleting();
    const { id } = (app.pushed.at(-1) as { params: { id: string } }).params;
    app.focused = false;
    await view.again();
    await finish();
    app.focused = true;
    await view.again();
    expect(videoToWatch(id)).not.toBeNull();
    view.unmount();
    expect(videoToWatch(id)).toBeNull();
  });
});

describe('editing from the player', () => {
  it('has one player at a time, and comes back where they were', async () => {
    await openPlayer([has('one'), has('two')]);
    await starts('one');
    await hasRead('one');
    await starts('two');
    expect(files()).toEqual(['one.mp4', 'two.mp4']);
    reports(fileOf('one'), 7);
    const pushes = app.pushed.length;
    // Both of these are gone before the editor makes its own.
    expect(await mostWhile(edit)).toBe(1);
    expect(screen.getByTestId('editor')).toBeTruthy();
    expect(files()).toEqual(['one.mp4']);
    // Still the same opening of the file, and nothing was pushed that could end up under it.
    expect([releases('one'), app.pushed.length]).toEqual([[0], pushes]);
    await list.dragsTo(1);
    expect(screen.getByTestId('pages').dataset.offset).toBe('0');
    press('Back to the player');
    await settled();
    expect(screen.queryByTestId('editor')).toBeNull();
    becomes(fileOf('one'), 'readyToPlay', 30);
    await settled();
    expect(newest(fileOf('one'))).toMatchObject({ currentTime: 7, playing: false });
  });

  it('plays the new part from its start after Save', async () => {
    library.trim = { startMs: 12_000, endMs: 20_000 };
    await openPlayer([has('one')]);
    await starts('one');
    await edit();
    press('Save');
    await settled();
    becomes(fileOf('one'), 'readyToPlay', 30);
    await settled();
    reports(fileOf('one'), newest(fileOf('one')).currentTime);
    expect(newest(fileOf('one'))).toMatchObject({ currentTime: 12, playing: true });
    expect(screen.getByTestId('scrubber').textContent).toContain('0 of 8');
  });

  it('keeps the file open while they are in another app, so no edit is lost', async () => {
    await openPlayer([has('one')]);
    await starts('one');
    await edit();
    appGoes('background');
    appGoes('active');
    await settled();
    expect(screen.getByTestId('editor')).toBeTruthy();
    expect(releases('one')).toEqual([0]);
  });
});

describe('the files behind the pages', () => {
  it('are let go of once each: when they swipe on, and when they close', async () => {
    const most = await mostWhile(async () => {
      const view = await openPlayer([has('one'), has('two'), has('three'), has('four')]);
      await starts('one');
      await hasRead('one');
      await starts('two');
      expect(releases('one')).toEqual([0]);
      await list.dragsTo(1);
      await hasRead('two');
      await starts('three');
      await list.dragsTo(2);
      await hasRead('three');
      await starts('four');
      expect([releases('one'), releases('two'), releases('three')]).toEqual([[1], [1], [0]]);
      view.unmount();
      await settled();
    });
    expect(most).toBe(2);
    expect(openings.asked.map(({ release }) => release.mock.calls.length)).toEqual([1, 1, 1, 1]);
    expect(alive()).toEqual([]);
  });

  it('are let go of in another app, and open again when they come back', async () => {
    await openPlayer([has('one')]);
    await starts('one');
    reports(fileOf('one'), 8);
    appGoes('background');
    await settled();
    expect([releases('one'), files()]).toEqual([[1], []]);
    appGoes('active');
    await settled();
    expect(releases('one')).toEqual([1, 0]);
    await starts('one');
    expect(newest(fileOf('one')).currentTime).toBe(8);
    cleanup();
    expect(releases('one')).toEqual([1, 1]);
  });

  it('are never more than two, with posted videos before them', async () => {
    app.links = async (id) => ({ hlsUrl: `https://videos/${id}.m3u8`, mp4Url: '', posterUrl: '', expiresAt: '' });
    const posted = [shownRow(row({ id: 'video-1' })), shownRow(row({ id: 'video-2' }))];
    const stream = async (id: string) => {
      becomes(`${id}.m3u8`, 'readyToPlay', 20);
      await settled();
      newest(`${id}.m3u8`).bufferedPosition = 20;
      reports(`${id}.m3u8`, 0);
      await settled();
    };
    const most = await mostWhile(async () => {
      await openPlayer([has('one'), has('two')], { posted });
      await stream('video-1');
      await stream('video-2');
      expect(files()).toEqual(['video-1.m3u8', 'video-2.m3u8']);
      expect(openings.asked).toHaveLength(0);
      await list.dragsTo(1);
      await stream('video-2');
      // The attempt after it loads before its turn, and stands still.
      await starts('one');
      expect(files()).toEqual(['video-2.m3u8', 'one.mp4']);
      expect(newest(fileOf('one')).playing).toBe(false);
      await list.dragsTo(2);
      await hasRead('one');
      expect(newest(fileOf('one')).playing).toBe(true);
      await starts('two');
      expect(files()).toEqual(['one.mp4', 'two.mp4']);
      await list.dragsTo(1);
      expect(releases('two')).toEqual([1]);
    });
    expect(most).toBe(2);
    // An attempt has no links to ask for.
    expect(app.batches.flat()).not.toContain('one');
  });

  it('keep the place in each video for when they swipe back', async () => {
    await openPlayer([has('one'), has('two')]);
    await starts('one');
    reports(fileOf('one'), 11);
    await list.dragsTo(1);
    await starts('two');
    await list.dragsTo(0);
    // It never went away: the next one had not loaded enough yet.
    expect(releases('one')).toEqual([0]);
    expect(newest(fileOf('one')).currentTime).toBe(11);
  });
});

describe('an attempt that is not on this phone', () => {
  const inCloud = { link: 'here' as const, version: undefined, local: false };

  it('is not fetched before its turn, nor asked about, and waits for the button when it is in front', async () => {
    library.network = { type: 'cellular', details: null };
    await openPlayer([has('one'), has('far', inCloud)]);
    await starts('one');
    await hasRead('one');
    expect(openingsOf('far').map(({ network }) => network)).toEqual([false]);
    await fails('far', 'cloud');
    expect([openingsOf('far').length, app.asked.length]).toEqual([1, 0]);

    await list.dragsTo(1);
    // Its page looks once more, on the phone only.
    expect(openingsOf('far').map(({ network }) => network)).toEqual([false, false]);
    await fails('far', 'cloud');
    expect(app.asked).toEqual([]);
    app.answers = [true];
    fireEvent.click(on(1).getByRole('button', { name: 'Get it now' }));
    await settled();
    await fails('far', 'cloud');
    expect(app.asked).toHaveLength(1);
    expect(openingsOf('far').at(-1)?.network).toBe(true);
    // The queue lets go of it once the phone has it, and the page opens it from there.
    await act(async () => openingsOf('far').at(-1)?.opens('file:///far.mp4'));
    await settled();
    expect(openingsOf('far').at(-1)?.network).toBe(false);
    await starts('far');
    expect(newest(fileOf('far')).playing).toBe(true);
  });

  it('says what is wrong on the page, with ✕ and ⋯ still there and no Trim and crop', async () => {
    await openPlayer([has('one', { local: true })]);
    await fails('one', 'unreadable');
    expect(buttons(0)).toContain('Try again');
    expect(buttons(0)).toContain('Close');
    expect(buttons(0)).toContain('All your videos');
    expect(buttons(0)).not.toContain('Trim and crop');
    press('Try again');
    await settled();
    await starts('one');
    expect(newest(fileOf('one')).playing).toBe(true);
    expect(buttons(0)).toContain('Trim and crop');
  });
});

describe('the list', () => {
  it('starts with the first one, says where they are, and ends without Add video or links', async () => {
    await openPlayer([has('one'), has('two', { angle: 45 })]);
    expect(list.count()).toBe(3);
    await list.dragsTo(1);
    expect(native.said.at(-1)).toMatch(/^Video 2 of 2, Your video, Not posted, Climb two/);
    await list.dragsTo(2);
    const end = screen.getByTestId('page 2').textContent;
    expect(end).toContain('That was the last one');
    expect(end).not.toContain('Add video');
    expect(alive()).toEqual([]);
  });
});
