// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { app } from '../../video-player/__tests__/fake-app';
import { list } from '../../video-player/__tests__/fake-list';
import {
  board,
  button,
  climb,
  closed,
  held,
  isListOld,
  isPlaying,
  isWatching,
  menu,
  open,
  refused,
  settled,
  tap,
  text,
  viewer,
} from '../../video-player/__tests__/trust-harness';
import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { shownRow } from '../../../lib/climb-videos/shown-video';

const sprayBoard = { ...board, boardName: 'spray', layoutId: 7 };
const theirs = () => shownRow(row());
const offline = async () => {
  throw new Error('offline');
};
async function openReport(reason = 'Bullying or threats') {
  const page = await open(theirs());
  await tap('Report Kim');
  await tap(reason, 'radio');
  return page;
}

describe('the ⋯ on a video', () => {
  it('has their profile and the link first, then what is against them', async () => {
    app.wall = { uuid: 'wall-1', name: 'The Shed', ownerId: 'me' };
    await open(theirs(), { climb, board: sprayBoard, leaveClimb: (push) => push() });
    expect(menu()).toEqual(['Close', 'Kim’s profile', 'Report video', 'Report Kim', 'Block Kim', 'Take off my wall']);
  });

  it('is about "this climber" when they never gave a name', async () => {
    await open(shownRow(row({ climber: { id: 'kim', displayName: ' ', avatarUrl: null } })));
    expect(menu()).toEqual(['Close', 'Report video', 'Report this climber', 'Block this climber']);
    await tap('Report this climber');
    expect(text()).toContain('Also block this climber');
    expect(text()).toContain('They won’t know it was you.');
  });

  it('has nothing against anybody on their own, or for the admin who reviews it', async () => {
    await open(shownRow(myRow()));
    expect(menu().join()).not.toMatch(/Report|Block/);
    cleanup();
    await open(theirs(), { climb, board, review: { askForLinks: async () => ({}) as never } });
    expect(menu().join()).not.toMatch(/Report|Block/);
  });

  it('offers nothing that the server refuses to somebody who is signed out', async () => {
    viewer.isSignedIn = false;
    await open(theirs(), { climb, board, leaveClimb: (push) => push() });
    expect(menu()).toEqual(['Close', 'Kim’s profile']);
  });
});

describe('reporting the climber of a video', () => {
  it('asks about them, and not about the video', async () => {
    await open(theirs());
    await tap('Report Kim');
    expect(screen.getByTestId('sheet-top-bar-title').textContent).toBe('Report climber');
    expect(screen.getByTestId('report-climber-subject').textContent).toBe('Kim');
    expect(screen.getAllByRole('radio').map((each) => each.textContent)).toEqual([
      "A name or picture that isn't OK",
      'Bullying or threats',
      'Pretending to be someone else',
      'Something else',
    ]);
    expect(text()).toContain('The Boardsesh team checks it. Kim won’t know it was you.');
    expect(isPlaying()).toBe(false);
  });

  it('leaves the video and the player where they are', async () => {
    await openReport();
    await tap('Send');
    expect(app.sent).toEqual([['reportClimber', 'kim', 'BULLYING', null]]);
    expect(text()).toContain("Thanks. We'll look into it.");
    await tap('Done');
    expect([goneVideos.get().size, isWatching(), closed.mock.calls.length]).toEqual([0, true, 0]);
    expect([isPlaying(), isListOld()]).toEqual([true, false]);
  });

  it('starts empty the next time', async () => {
    await openReport();
    await tap('Send');
    await tap('Done');
    await tap('Report Kim');
    expect(text()).not.toContain('Thanks.');
    expect(button('Send').disabled).toBe(true);
  });

  it('wants a few words about something else, and sends them', async () => {
    await openReport('Something else');
    expect(button('Send').disabled).toBe(true);
    expect(text()).toContain('10 more characters');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' Films people in the changing room. ' } });
    await tap('Send');
    expect(app.sent).toEqual([['reportClimber', 'kim', 'OTHER', 'Films people in the changing room.']]);
  });

  it('waits for a signal, and says so', async () => {
    app.isOffline = true;
    await openReport();
    expect(button('Send').disabled).toBe(true);
    expect(text()).toContain('Connect to the internet to send your report.');
  });

  it.each([
    ['that it failed', offline, 'Your report didn’t go through. Try again.'],
    ['that it was too many', refused('RATE_LIMITED'), 'That’s a lot of reports at once. Try again later.'],
  ])('says %s, and keeps what they wrote', async (_what, answer, words) => {
    viewer.reportsClimber = answer;
    await openReport();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Under every video.' } });
    await tap('Send');
    expect(text()).toContain(words);
    viewer.reportsClimber = async () => true;
    await tap('Send');
    const asWritten = ['reportClimber', 'kim', 'BULLYING', 'Under every video.'];
    expect(app.sent).toEqual([asWritten, asWritten]);
  });

  it('asks to send it again when it failed with the sheet pushed away', async () => {
    app.answers = [true];
    const { wait, end } = held();
    viewer.reportsClimber = wait;
    await openReport();
    await tap('Send');
    await tap('another sheet opens');
    viewer.reportsClimber = async () => true;
    await end(offline());
    expect(app.asked.map(({ title }) => title)).toEqual(['Your report didn’t go through. Try again.']);
    expect([app.sent.length, closed.mock.calls.length]).toEqual([2, 0]);
  });

  it('sends nothing for an account that signed out meanwhile, and goes with it', async () => {
    const { again } = await openReport();
    app.account = 2;
    await tap('Send');
    expect(app.sent).toEqual([]);
    await again();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('reporting and blocking the climber at once', () => {
  async function sendBoth() {
    await openReport();
    await tap('Also block Kim', 'switch');
    await tap('Send');
  }

  it('reports first, and closes the player with the sheet', async () => {
    await sendBoth();
    expect(app.sent).toEqual([
      ['reportClimber', 'kim', 'BULLYING', null],
      ['blockUser', 'kim'],
    ]);
    expect(text()).toContain("Thanks. We'll look into it. Kim is blocked. Unblock any time in Settings › Privacy.");
    // Theirs is gone behind the sheet, and so is what could be done with it.
    expect([isWatching(), menu().includes('Block Kim'), closed.mock.calls.length]).toEqual([false, false, 0]);
    await tap('Done');
    expect([goneVideos.get().has('kim'), closed.mock.calls.length]).toEqual([true, 1]);
  });

  it('keeps the page away behind the sheet by itself, whatever other screens know of the block', async () => {
    await sendBoth();
    act(() => goneVideos.clear());
    expect([isWatching(), text().includes('Kim is blocked.')]).toEqual([false, true]);
    await tap('Done');
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('leaves the player open when the block lands after they swiped on, and hides the others of theirs in the list', async () => {
    const { wait, end } = held();
    app.server.blockUser = wait;
    const robin = { id: 'robin', displayName: 'Robin', avatarUrl: null };
    const others = [row({ id: 'b', climber: robin }), row({ id: 'c' }), row({ id: 'd', climber: robin })];
    const videos = [theirs(), ...others.map((each) => shownRow(each))];
    await open(videos[0], {
      list: { videos, from: { kind: 'climb', boardName: 'kilter', uuid: 'climb-1', name: null } },
    });
    fireEvent.click(within(screen.getByTestId('page 0')).getByRole('button', { name: 'Report Kim' }));
    await settled();
    await tap('Bullying or threats', 'radio');
    await tap('Also block Kim', 'switch');
    await tap('Send');
    await tap('another sheet opens');
    await list.dragsTo(1);
    await end();
    expect([goneVideos.get().has('kim'), closed.mock.calls.length]).toEqual([true, 0]);
    const isThere = (page: number) => within(screen.getByTestId(`page ${page}`)).queryByTestId('stage') !== null;
    expect([0, 1, 2].map(isThere)).toEqual([false, true, false]);
    await list.dragsTo(3);
    expect(isThere(3)).toBe(true);
  });

  it('keeps the report and the video when only the block failed, and offers it again', async () => {
    app.server.blockUser = offline;
    await sendBoth();
    expect(text()).toContain("Thanks. We'll look into it. The block didn’t go through.");
    expect(isWatching()).toBe(true);
    const { wait, end } = held();
    app.server.blockUser = wait;
    // The one in the sheet. The one behind it asks first.
    fireEvent.click(screen.getAllByRole('button', { name: 'Block Kim' })[1]);
    await settled();
    // Still about the report that arrived, and not the form again.
    expect([screen.queryAllByRole('radio').length, text().includes('Thanks.')]).toEqual([0, true]);
    await end();
    expect(text()).toContain('Kim is blocked.');
    await tap('Done');
    expect(app.sent.map(([name]) => name)).toEqual(['reportClimber', 'blockUser', 'blockUser']);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('stays when they give up on the block', async () => {
    app.server.blockUser = offline;
    await sendBoth();
    await tap('Done');
    expect([isWatching(), closed.mock.calls.length]).toEqual([true, 0]);
  });

  it('says once that they are gone, which can also mean that they block this climber', async () => {
    viewer.reportsClimber = refused('NOT_FOUND');
    app.server.blockUser = refused('NOT_FOUND');
    await sendBoth();
    expect(text().split("This climber isn't here any more.")).toHaveLength(2);
    expect(text()).not.toMatch(/Thanks|block didn/);
  });
});
