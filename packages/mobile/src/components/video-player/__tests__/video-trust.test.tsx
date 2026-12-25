// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from './fake-app';
import { list } from './fake-list';
import {
  board,
  button,
  climb,
  closed,
  held,
  isListOld,
  isWatching,
  menu,
  open,
  refused,
  settled,
  tap,
  text,
} from './trust-harness';
import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { shownRow } from '../../../lib/climb-videos/shown-video';

const sprayBoard = { ...board, boardName: 'spray', layoutId: 7 };
const theirs = () => shownRow(row());
async function openReport(reason = 'It’s someone else’s video') {
  const page = await open(theirs());
  await tap('Report video');
  await tap(reason, 'radio');
  return page;
}

describe('the ⋯ on somebody else’s video', () => {
  it('has Report and Block, and nothing for the owner of a Spraywall', async () => {
    await open(theirs());
    expect(menu()).toEqual(['Close', 'Report video', 'Report Kim', 'Block Kim']);
  });

  it('has neither on their own', async () => {
    await open(shownRow(myRow()));
    expect(menu().join()).not.toMatch(/Report|Block/);
  });

  it('has neither for an admin who watches it from the queue', async () => {
    await open(theirs(), { climb, board, review: { askForLinks: async () => ({}) as never } });
    expect(menu().join()).not.toMatch(/Report|Block|Take off/);
  });
});

describe('reporting a video', () => {
  it('has the six reasons, and sends once one is picked', async () => {
    await open(theirs());
    await tap('Report video');
    expect(screen.getByTestId('report-video-subject').textContent).toBe('Kim’s video on Floats Your Boat');
    expect(screen.getAllByRole('radio').map((each) => each.textContent)).toEqual([
      'I’m in it and didn’t agree',
      'Nudity, hate or abuse',
      'Shows a child or private details',
      'It’s someone else’s video',
      'Wrong climb, or not climbing',
      'Something else',
    ]);
    expect(text()).toContain('The Boardsesh team checks it. Kim won’t know it was you.');
    expect(button('Send').disabled).toBe(true);
    await tap('It’s someone else’s video', 'radio');
    expect(button('Send').disabled).toBe(false);
  });

  it('wants to know what something else is', async () => {
    await openReport('Something else');
    expect(button('Send').disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' Shows the door code. ' } });
    await tap('Send');
    expect(app.sent).toEqual([['reportClimbVideo', 'video-1', 'OTHER', 'Shows the door code.']]);
  });

  it('counts what the note misses, and holds it still while the report is on its way', async () => {
    const { wait, end } = held();
    app.server.reportClimbVideo = wait;
    await openReport('Something else');
    expect(text()).toContain('10 more characters');
    const note = screen.getByRole<HTMLTextAreaElement>('textbox');
    fireEvent.change(note, { target: { value: 'Shows the door code.' } });
    expect(note.disabled).toBe(false);
    await tap('Send');
    expect(note.disabled).toBe(true);
    await end();
  });

  it('waits for a signal, and says so', async () => {
    app.isOffline = true;
    await openReport();
    expect(button('Send').disabled).toBe(true);
    expect(text()).toContain('Connect to the internet to send your report.');
  });

  it('takes the video off every screen before the server has answered', async () => {
    const { wait, end } = held();
    app.server.reportClimbVideo = wait;
    await openReport();
    expect(isWatching()).toBe(true);
    await tap('Send');
    expect([goneVideos.get().has('video-1'), isWatching()]).toEqual([true, false]);
    // Nothing to do with it behind the sheet either.
    expect(menu()).not.toContain('Block Kim');
    await end();
    expect(text()).toContain('Thanks. You won’t see this video again.');
    expect(app.sent).toEqual([['reportClimbVideo', 'video-1', 'NOT_THEIRS', null]]);
    expect(isListOld()).toBe(true);
    expect(closed).not.toHaveBeenCalled();
    await tap('Done');
    expect(closed).toHaveBeenCalledTimes(1);
    expect(goneVideos.get().has('video-1')).toBe(true);
  });

  it('brings it back when the report did not go through, with everything they wrote', async () => {
    app.server.reportClimbVideo = async () => {
      throw new Error('offline');
    };
    await openReport('Something else');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Shows the door code.' } });
    await tap('Send');
    expect([goneVideos.get().size, isWatching(), closed.mock.calls.length]).toEqual([0, true, 0]);
    expect(text()).toContain('Your report didn’t go through. Try again.');
    expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Shows the door code.');
    app.server = {};
    await tap('Send');
    expect(app.sent).toHaveLength(2);
    expect(text()).toContain('Thanks.');
  });

  it('says when it was too many at once', async () => {
    app.server.reportClimbVideo = refused('RATE_LIMITED');
    await openReport();
    await tap('Send');
    expect(text()).toContain('That’s a lot of reports at once. Try again later.');
    expect([goneVideos.get().size, app.done]).toEqual([0, []]);
  });

  it('keeps one that is gone already away', async () => {
    app.server.reportClimbVideo = refused('CLIMB_VIDEO_UNAVAILABLE');
    await openReport();
    await tap('Send');
    expect(text()).toContain('This video is already gone.');
    expect(goneVideos.get().has('video-1')).toBe(true);
  });

  it('closes the player by itself when another sheet pushed this one away meanwhile', async () => {
    const { wait, end } = held();
    app.server.reportClimbVideo = wait;
    await openReport();
    await tap('Send');
    await tap('another sheet opens');
    expect(closed).not.toHaveBeenCalled();
    await end();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it.each([1, 3])('leaves the player open when it lands after they swiped on, %d further', async (further) => {
    const { wait, end } = held();
    app.server.reportClimbVideo = wait;
    const videos = [theirs(), ...['b', 'c', 'd', 'e'].map((id) => shownRow(row({ id })))];
    await open(videos[0], { list: { videos, from: { kind: 'climber', userId: 'kim' } } });
    fireEvent.click(within(screen.getByTestId('page 0')).getByRole('button', { name: 'Report video' }));
    await settled();
    await tap('It’s someone else’s video', 'radio');
    await tap('Send');
    await tap('another sheet opens');
    for (let page = 1; page <= further; page += 1) {
      await list.dragsTo(page);
    }
    await end();
    expect([goneVideos.get().has('video-1'), closed.mock.calls.length]).toEqual([true, 0]);
  });

  it('asks to send it again when it failed with the sheet pushed away, as they wrote it', async () => {
    app.answers = [true];
    const { wait, end } = held();
    app.server.reportClimbVideo = wait;
    await openReport('Shows a child or private details');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'My address is on the wall.' } });
    await tap('Send');
    await tap('another sheet opens');
    app.server = {};
    await end(Promise.reject(new Error('offline')));
    expect(app.asked).toEqual([
      expect.objectContaining({ title: 'Your report didn’t go through. Try again.', confirmLabel: 'Try again' }),
    ]);
    const asWritten = ['reportClimbVideo', 'video-1', 'CHILD_OR_PRIVATE', 'My address is on the wall.'];
    expect(app.sent).toEqual([asWritten, asWritten]);
    expect([goneVideos.get().has('video-1'), closed.mock.calls.length]).toEqual([true, 1]);
  });

  it('leaves the video there when they don’t want to send it again, and starts over the next time', async () => {
    const { wait, end } = held();
    app.server.reportClimbVideo = wait;
    await openReport();
    await tap('Send');
    await tap('another sheet opens');
    await end(Promise.reject(new Error('offline')));
    expect([app.asked.length, app.sent.length]).toEqual([1, 1]);
    expect([goneVideos.get().size, isWatching(), closed.mock.calls.length]).toEqual([0, true, 0]);
    await tap('Report video');
    expect(text()).not.toContain('Your report didn’t go through.');
  });

  it('says so too when they closed the player meanwhile, and never closes the page under it', async () => {
    app.answers = [true];
    const { wait, end } = held();
    app.server.reportClimbVideo = wait;
    const { unmount } = await openReport();
    await tap('Send');
    unmount();
    app.server = {};
    await end(Promise.reject(new Error('offline')));
    expect([app.asked.length, app.sent.length]).toEqual([1, 2]);
    expect([goneVideos.get().has('video-1'), closed.mock.calls.length]).toEqual([true, 0]);
  });

  it('does nothing for an account that signed out meanwhile', async () => {
    await openReport();
    app.account = 2;
    await tap('Send');
    expect([app.sent, goneVideos.get().size]).toEqual([[], 0]);
  });

  it('asks the next account nothing about a report that failed', async () => {
    const { wait, end } = held();
    app.server.reportClimbVideo = wait;
    await openReport();
    await tap('Send');
    await tap('another sheet opens');
    app.account = 2;
    await end(Promise.reject(new Error('offline')));
    expect(app.asked).toEqual([]);
  });
});

describe('reporting and blocking at once', () => {
  it('reports first: a blocked climber’s video can’t be reported any more', async () => {
    await openReport();
    await tap('Also block Kim', 'switch');
    await tap('Send');
    expect(app.sent.map(([name, id]) => [name, id])).toEqual([
      ['reportClimbVideo', 'video-1'],
      ['blockUser', 'kim'],
    ]);
    expect(text()).toContain('Kim is blocked. Unblock any time in Settings › Privacy.');
  });

  it('does not block when the report did not go through', async () => {
    app.server.reportClimbVideo = refused('RATE_LIMITED');
    await openReport();
    await tap('Also block Kim', 'switch');
    await tap('Send');
    expect(app.sent).toHaveLength(1);
  });

  it('keeps the report when only the block failed, and offers that again', async () => {
    app.server.blockUser = async () => {
      throw new Error('offline');
    };
    await openReport();
    await tap('Also block Kim', 'switch');
    await tap('Send');
    expect(text()).toContain('Thanks. You won’t see this video again. The block didn’t go through.');
    app.server = {};
    await tap('Block Kim');
    expect(app.sent.map(([name]) => name)).toEqual(['reportClimbVideo', 'blockUser', 'blockUser']);
    expect(text()).toContain('Kim is blocked.');
  });

  it('says that the block failed when the sheet is not there to say it', async () => {
    const { wait, end } = held();
    app.server.blockUser = wait;
    await openReport();
    await tap('Also block Kim', 'switch');
    await tap('Send');
    await tap('another sheet opens');
    await end(Promise.reject(new Error('offline')));
    expect([closed.mock.calls.length, app.told]).toEqual([1, ['The block didn’t go through.']]);
  });
});

describe('blocking the climber of a video', () => {
  it('asks first, in the words of the issue', async () => {
    await open(theirs());
    await tap('Block Kim');
    expect(app.asked).toEqual([
      expect.objectContaining({
        title: 'Block Kim?',
        message: "You won't see each other's videos, comments or profiles. Kim isn't told.",
        confirmLabel: 'Block',
      }),
    ]);
    expect([app.sent, isWatching()]).toEqual([[], true]);
  });

  it('closes the player and hides everything of theirs', async () => {
    app.answers = [true];
    await open(theirs());
    await tap('Block Kim');
    expect(app.sent).toEqual([['blockUser', 'kim']]);
    expect(goneVideos.get().has('kim')).toBe(true);
    expect([closed.mock.calls.length, app.told]).toEqual([
      1,
      ['Kim is blocked. Unblock any time in Settings › Privacy.'],
    ]);
  });

  it('asks again when it did not work, and leaves the video where it is', async () => {
    app.answers = [true, false];
    app.server.blockUser = async () => {
      throw new Error('offline');
    };
    await open(theirs());
    await tap('Block Kim');
    expect(app.asked.map(({ title }) => title)).toEqual(['Block Kim?', "That didn't work. Try again."]);
    expect([goneVideos.get().size, closed.mock.calls.length, isWatching()]).toEqual([0, 0, true]);
  });
});

describe('Take off my wall', () => {
  beforeEach(() => {
    app.wall = { uuid: 'wall-1', name: 'The Shed', ownerId: 'me' };
  });

  it('is only for the owner of the Spraywall', async () => {
    await open(theirs(), { climb, board: sprayBoard });
    expect(menu()).toContain('Take off my wall');
    cleanup();
    app.wall = { uuid: 'wall-1', name: 'The Shed', ownerId: 'robin' };
    await open(theirs(), { climb, board: sprayBoard });
    expect(menu()).not.toContain('Take off my wall');
    cleanup();
    app.wall = { uuid: 'wall-1', name: 'The Shed', ownerId: 'me' };
    await open(theirs());
    expect(menu()).not.toContain('Take off my wall');
  });

  it('asks first, and then it is gone', async () => {
    app.answers = [true];
    await open(theirs(), { climb, board: sprayBoard });
    await tap('Take off my wall');
    expect(app.asked[0]).toMatchObject({
      title: 'Take this video off The Shed?',
      message: 'We’ll tell Kim. You can’t undo this.',
    });
    expect(app.sent).toEqual([['removeClimbVideoFromWall', 'video-1']]);
    expect([goneVideos.get().has('video-1'), closed.mock.calls.length]).toEqual([true, 1]);
  });

  it('asks again when it did not work', async () => {
    app.answers = [true, false];
    app.server.removeClimbVideoFromWall = async () => {
      throw new Error('offline');
    };
    await open(theirs(), { climb, board: sprayBoard });
    await tap('Take off my wall');
    expect(app.asked.at(-1)?.title).toBe('That didn’t work. Try again?');
    expect([goneVideos.get().size, closed.mock.calls.length]).toEqual([0, 0]);
  });
});
