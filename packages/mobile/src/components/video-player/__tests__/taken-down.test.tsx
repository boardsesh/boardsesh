// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react';
import { ClientError } from 'graphql-request';
import { describe, expect, it } from 'vitest';
import { app } from './fake-app';
import { list } from './fake-list';
import { button, held, isListOld, isPlaying, open, refused, tap, text, transition } from './trust-harness';
import { takenDown } from '../../../dev/fixtures/videos';
import { myRow } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';

describe('a video of their own that was taken down', () => {
  const down = (...why: Parameters<typeof takenDown>): ShownVideo => ({
    ...shownRow(myRow()),
    stage: takenDown(...why),
  });

  it('says why, never who said so, and takes one appeal', async () => {
    await open(down('DID_NOT_AGREE'));
    await tap('See why');
    expect(text()).toContain('Someone in it didn’t agree.');
    await tap('Ask us to look again');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'She said yes.' } });
    await tap('Send');
    expect(app.sent).toEqual([['appealClimbVideo', 'video-1', 'She said yes.']]);
    expect(text()).toContain('We’re looking at it again.');
    expect(screen.queryByRole('button', { name: 'Ask us to look again' })).toBeNull();
    expect(isListOld()).toBe(true);
  });

  it('keeps what they wrote when it did not send', async () => {
    const answer = { status: 200, errors: [{ message: 'no', extensions: { code: 'INTERNAL_SERVER_ERROR' } }] };
    app.server.appealClimbVideo = async () => {
      throw new ClientError(answer as never, { query: 'mutation', variables: { note: 'Only me falling.' } });
    };
    await open(down('ABUSE'));
    await tap('See why');
    await tap('Ask us to look again');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Only me falling.' } });
    await tap('Send');
    expect(screen.getByRole('alert').textContent).toBe('That didn’t send. Try again.');
    expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Only me falling.');
    // And nobody reads it in Sentry.
    expect(app.toldSentry.map(String)).toEqual(['Error: GraphQL request failed: INTERNAL_SERVER_ERROR']);
  });

  it('does not say which report it is about while we are still checking', async () => {
    await open(down('CHECKING'));
    await tap('See why');
    expect(text()).toContain('We’re checking a report. You’ll hear from us either way.');
    expect(screen.queryByRole('button', { name: 'Ask us to look again' })).toBeNull();
  });

  it('can be deleted from there, once the sheet is gone', async () => {
    app.answers = [true];
    await open(down('OTHER'));
    await tap('See why');
    await tap('Delete now');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(app.asked.map(({ title }) => title)).toEqual(['Delete this video?']);
    expect(app.deleted).toEqual(['video-1']);
  });

  it('opens on the reason when they came from the notice', async () => {
    await open(down('ABUSE'), { whyFirst: true });
    expect(screen.getByRole('dialog').textContent).toContain('It shows nudity, hate or abuse.');
    expect(isPlaying()).toBe(false);
  });

  it('does not open the reason again when they swipe back to it, nor on another video', async () => {
    const first = down('ABUSE');
    const videos = [first, ...['two', 'three', 'four'].map((id) => ({ ...first, id }))];
    const from = { kind: 'climb', boardName: 'kilter', uuid: 'climb-1', name: null } as const;
    await open(first, { whyFirst: true, list: { videos, from } });
    expect(screen.getAllByRole('dialog', { hidden: true })).toHaveLength(1);
    // Far enough for its page to go.
    await list.dragsTo(3);
    expect(screen.queryByRole('dialog')).toBeNull();
    await list.dragsTo(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('just plays when they came from the notice and it is up again', async () => {
    await open(shownRow(myRow()), { whyFirst: true });
    expect([screen.queryByRole('dialog'), isPlaying(), app.told]).toEqual([null, true, []]);
  });

  it('also when it goes up again while the page is still coming in', async () => {
    transition.isHeld = true;
    const page = await open(down('ABUSE'), { whyFirst: true });
    app.rows = [myRow()];
    await page.again();
    act(transition.end);
    expect([screen.queryByRole('dialog'), isPlaying(), app.told]).toEqual([null, true, []]);
  });
});

describe('a video that is put back while they read why it was gone', () => {
  const down = (...why: Parameters<typeof takenDown>): ShownVideo => ({
    ...shownRow(myRow()),
    stage: takenDown(...why),
  });
  const whatIsThere = () => ({
    sheet: screen.queryByRole('dialog') !== null,
    plays: isPlaying(),
    told: app.told,
  });
  const BACK = { sheet: false, plays: true, told: ['Your video is back up.'] };

  it('closes the sheet, plays, and says so when the list has the news', async () => {
    const page = await open(down('CHECKING'));
    await tap('See why');
    expect(whatIsThere()).toEqual({ sheet: true, plays: false, told: [] });
    app.rows = [myRow()];
    await page.again();
    expect(whatIsThere()).toEqual(BACK);
    // A take-down after that is on the page, and does not bring the sheet back by itself.
    app.rows = [myRow({ removedReason: 'ABUSE', appeal: 'AVAILABLE' })];
    await page.again();
    expect(whatIsThere()).toEqual({ ...BACK, plays: true });
    expect(button('See why')).toBeTruthy();
  });

  it('does the same when an admin was quicker than their appeal', async () => {
    const { wait, end } = held();
    app.server.appealClimbVideo = wait;
    const page = await open(down('ABUSE'));
    await tap('See why');
    await tap('Ask us to look again');
    await tap('Send');
    await end(refused('CLIMB_VIDEO_APPEAL_CLOSED')());
    expect(text()).toContain('This one is settled already. Close this to see how it stands.');
    app.rows = [myRow()];
    await page.again();
    expect(whatIsThere()).toEqual(BACK);
  });

  it('says nothing twice when they closed the sheet themselves', async () => {
    const page = await open(down('ABUSE'));
    await tap('See why');
    await tap('close');
    app.rows = [myRow()];
    await page.again();
    expect(whatIsThere()).toEqual({ ...BACK, told: [] });
  });
});
