// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { has, hasRead, openPlayer, starts, startLibrary } from './attempt-harness';
import { app } from './fake-app';
import { library } from './fake-library';
import { list } from './fake-list';
import { sheetExit } from './fake-sheets';
import { again, enabled, files, on, taps } from './tapping';
import { mostWhile, press, settled } from './watching';

import { row } from '../../../lib/climb-videos/__tests__/fixture';

// Another video next to the one on the page: one of theirs, or beta that somebody posted.

beforeEach(startLibrary);
afterEach(cleanup);

describe('Compare', () => {
  it('puts another one of theirs of that climb next to it', async () => {
    has('elsewhere', { climbUuid: 'climb-9' });
    has('other', { attemptNumber: 4 });
    await openPlayer([has('one'), has('two', { climbUuid: 'climb-2' })]);
    await starts('one');
    await hasRead('one');
    await starts('two');
    // One for the picture of the only other video that fits. How long the sheet takes to load is up to the machine.
    const isUp = () => waitFor(() => expect(files()).toEqual(['still-other']));
    const most = await mostWhile(async () => {
      press('Compare');
      await isUp();
    });
    expect(most).toBe(1);
    fireEvent.click(screen.getByTestId('sheet-top-bar-leading'));
    await settled();
    await again();
    // The first time the sheet itself still had to load, and by then the players are long gone. Now nothing but its turn
    // keeps it from being up with them.
    press('Compare');
    expect([screen.queryByRole('dialog'), files()]).toEqual([null, ['one.mp4', 'two.mp4']]);
    await isUp();
    fireEvent.click(screen.getByRole('button', { name: /^Attempt, 40°/ }));
    await waitFor(() => expect(app.pushed.at(-1)).toMatchObject({ pathname: '/compare', params: { id: 'pair-1' } }));
    expect(library.pairs).toEqual([{ climb: 'climb-1', videos: ['one', 'other'], other: { kind: 'try' } }]);
  });

  it('puts beta next to it, and only asks for that after the tap', async () => {
    app.rows = [row({ id: 'video-7', isMine: false })];
    await openPlayer([has('one')]);
    await starts('one');
    expect(app.askedForRows).not.toContain(true);
    await taps('Compare');
    await taps('Beta video-7');
    expect(app.gets.map(({ id }) => id)).toEqual(['video-7']);
    const theirs = { uri: 'file:///video-7.mp4', bytes: 1, release: () => {} };
    await act(async () => await app.gets[0].use(theirs));
    expect(library.pairs).toMatchObject([{ climb: 'climb-1', videos: ['one', 'file:///video-7.mp4'] }]);
    // Kept as somebody else's, so nobody is called by the wrong name.
    expect(library.pairs[0].other).toMatchObject({ kind: 'climber', reel: null, video: 'video-7' });
  });

  const PICK = 'Pick their video from your photos';
  const FROM_PHOTOS = { uri: 'file:///picked.mov', seconds: 12, width: 1080, height: 1920, bytes: 9 };

  it("puts a video from their photos next to it when nobody posted one, as another climber's", async () => {
    const copied = Promise.withResolvers<typeof FROM_PHOTOS>();
    const gone = Promise.withResolvers<void>();
    library.picks = [copied.promise];
    await openPlayer([has('one')]);
    await taps('Compare');
    sheetExit.waits = gone.promise;
    await taps(PICK);
    // The picker has to wait for the sheet, as everything else does.
    expect(library.picks).toHaveLength(1);
    await act(async () => gone.resolve());
    await settled();
    expect([library.picks, library.pairs, files()]).toEqual([[], [], []]);
    await act(async () => copied.resolve(FROM_PHOTOS));
    await settled();
    const other = { kind: 'climber', name: null, reel: null };
    expect(library.pairs).toEqual([{ climb: 'climb-1', videos: ['one', 'file:///picked.mov'], other }]);
    expect(app.pushed.at(-1)).toMatchObject({ pathname: '/compare', params: { id: 'pair-1' } });
    expect(library.discarded).toEqual([]);
  });

  it('offers their photos too when they can not watch what others post', async () => {
    app.canWatch = false;
    await openPlayer([has('one')]);
    await taps('Compare');
    expect(screen.getByRole('button', { name: PICK })).toBeTruthy();
    expect(app.askedForRows).not.toContain(true);
  });

  it('saves nothing when they go back from the picker, and leaves no copy behind when saving fails', async () => {
    await openPlayer([has('one')]);
    await taps('Compare');
    await taps(PICK);
    await settled();
    expect([library.pairs, library.discarded, app.told]).toEqual([[], [], []]);
    library.picks = [Promise.resolve(FROM_PHOTOS)];
    library.pair = async () => Promise.reject(new Error('disk full'));
    await taps('Compare');
    await taps(PICK);
    await settled();
    expect([library.discarded, app.told]).toEqual([['file:///picked.mov'], ['Those videos didn’t open']]);
    await starts('one');
  });

  it('can be stopped while it gets the other video', async () => {
    app.isGetting = true;
    await openPlayer([has('one')]);
    expect(screen.getByText('Getting the video')).toBeTruthy();
    press('Cancel');
    expect(app.done).toContain('stop the download');
  });

  it('says so when it did not work, and the video plays on', async () => {
    library.pair = async () => Promise.reject(new Error('disk full'));
    has('other', { attemptNumber: 4 });
    await openPlayer([has('one')]);
    await taps('Compare');
    fireEvent.click(screen.getByRole('button', { name: /^Attempt, 40°/ }));
    await settled();
    expect(app.told).toEqual(['Those videos didn’t open']);
    await starts('one');
    expect(files()).toEqual(['one.mp4']);
  });

  it('leaves nothing else to do with the video while beta for it is on its way', async () => {
    app.rows = [row({ id: 'video-7', isMine: false })];
    app.isSlow = true;
    await openPlayer([has('one', { outcome: 'send' }), has('two')]);
    await starts('one');
    await taps('Compare');
    await taps('Beta video-7');
    expect(screen.getByText('Getting the video')).toBeTruthy();
    // Nothing plays under it, and there is no other page to swipe to.
    expect([files(), enabled()]).toEqual([[], ['All your videos']]);
    await list.dragsTo(1);
    expect(screen.getByTestId('pages').dataset.offset).toBe('0');
    press('Post');
    for (const edit of on(0).getAllByRole('button', { name: 'Trim and crop' })) {
      fireEvent.click(edit);
    }
    await settled();
    expect([library.reviewed, screen.queryByTestId('editor')]).toEqual([[], null]);
  });

  it('starts only once the sheet is gone, with one of theirs and with beta', async () => {
    const waits = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    app.rows = [row({ id: 'video-7', isMine: false })];
    has('other', { attemptNumber: 4 });
    await openPlayer([has('one')]);
    await taps('Compare');
    sheetExit.waits = waits[0].promise;
    fireEvent.click(screen.getByRole('button', { name: /^Attempt, 40°/ }));
    await settled();
    // iOS can freeze on a screen or a question that comes while a sheet is still closing.
    expect([library.pairs, app.pushed.length]).toEqual([[], 1]);
    await act(async () => waits[0].resolve());
    await settled();
    expect([library.pairs.length, app.pushed.length]).toEqual([1, 2]);

    sheetExit.waits = null;
    await taps('Compare');
    sheetExit.waits = waits[1].promise;
    await taps('Beta video-7');
    expect(app.gets).toEqual([]);
    await act(async () => waits[1].resolve());
    await settled();
    expect(app.gets.map(({ id }) => id)).toEqual(['video-7']);
  });
});
