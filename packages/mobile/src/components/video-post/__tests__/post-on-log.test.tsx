// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  bar,
  change,
  HOUR,
  isSent,
  log,
  open,
  phone,
  row,
  serverError,
  settled,
  tap,
  timeOf,
} from './post-on-log-harness';

describe('a video of a climb they logged', () => {
  beforeEach(() => {
    phone.logbook = [log('today', 2), log('steep', 300, { angle: 55, is_mirror: true })];
    phone.audiences = { today: 'public', steep: 'followers' };
  });

  it('goes on the log of that day in one tap, and saves no other', async () => {
    await open(2.5);
    expect(row()).toBe(`Sent in 4 · 40° · Everyone can watchToday, ${timeOf(2)}`);
    await tap('Post');
    expect(phone.posts).toMatchObject([{ logUuid: 'today', isBoundToLog: false, climb: { angle: 40 } }]);
    expect([phone.saves, isSent()]).toEqual([[], true]);
  });

  it('goes on the log they came from, at the angle and the way round of that log', async () => {
    await open(2.5, { logUuids: ['steep'] });
    expect(row()).toContain('Sent in 4 · 55°');
    await tap('Post');
    expect(phone.posts).toMatchObject([{ logUuid: 'steep', isBoundToLog: true, climb: { angle: 55, isMirror: true } }]);
  });

  it('goes on another when they pick that, for whoever can see that one', async () => {
    await open(2.5);
    await change();
    expect(screen.getAllByRole('radio').map((each) => each.textContent)).toEqual([
      'New log',
      'Sent in 4 · 40°',
      'Sent in 4 · 55°',
    ]);
    expect(screen.getByRole('radio', { checked: true }).textContent).toBe('Sent in 4 · 40°');
    await tap('Sent in 4 · 55°', 'radio');
    // The sheet also asks who can watch, so it stays until they are done.
    expect(screen.getByRole('dialog').textContent).toContain('who can see steep');
    expect(row()).toMatch(/^Sent in 4 · 55° · Only your followers can watch/);
    await tap('Post');
    expect(phone.posts).toMatchObject([{ logUuid: 'steep', isBoundToLog: true }]);
  });

  it('can still be a new log, of how the climb was up when they started', async () => {
    await open(2.5);
    await change();
    await tap('New log', 'radio');
    expect(row()).toBe(`New log · 40° · Everyone can watchToday, ${timeOf(2.5)}`);
    await tap('Post');
    expect(phone.saves).toMatchObject([{ uuid: 'new-2', angle: 40, isMirror: false }]);
    expect(phone.posts).toMatchObject([{ logUuid: 'new-2' }]);
  });

  it('waits for a log that is still being saved: the server doesn’t know its name', async () => {
    phone.logbook = [log('temp-1', 0.1)];
    const { again } = await open(0.2);
    expect(row()).toBe('Sent in 4 · 40° · Whoever can see your log can watchStill being saved');
    expect(screen.getByRole('button', { name: 'Post' }).hasAttribute('disabled')).toBe(true);
    phone.logbook = [log('saved', 0.1)];
    phone.audiences = { saved: 'public' };
    again();
    await settled();
    await tap('Post');
    expect(phone.posts).toMatchObject([{ logUuid: 'saved' }]);
    expect(phone.askedAudience).not.toContain('temp-1');
  });

  it('has nothing to pick, and lets the server find the log, before the logbook is there', async () => {
    Object.assign(phone, { logbook: [], fetched: new Set() });
    await open(2.5);
    expect(row()).toBe(
      'Your logbook · Whoever can see your log can watchWe’ll put it on the log that fits. Without one, your privacy settings decide who can watch.',
    );
    expect(bar()).toBe('V3 · 40°');
    await tap('Post');
    expect([phone.posts, phone.saves]).toMatchObject([[{ logUuid: null }], []]);
  });

  it('trusts half a logbook only for a log of the same day', async () => {
    phone.fetched = new Set();
    await open(2.5);
    expect(row()).toContain('Sent in 4 · 40°');
    cleanup();
    await open(200);
    expect(row()).toContain('Your logbook');
  });
});

describe('a video of a climb without a log that fits', () => {
  it('saves a send in one try, when it was filmed, with the board and the video on it', async () => {
    await open(3);
    await tap('Post');
    expect(phone.saves).toEqual([
      expect.objectContaining({
        uuid: 'new-2',
        climbUuid: 'abc',
        angle: 40,
        isMirror: false,
        status: 'send',
        attemptCount: 1,
        climbedAt: new Date(phone.now - 3 * HOUR).toISOString(),
        layoutId: 1,
        boardUuid: 'board-1',
        privacy: { audience: 'public', privacyRevision: 3 },
      }),
    ]);
    expect(phone.saves[0]).not.toHaveProperty('sessionId');
    expect(phone.posts).toMatchObject([{ logUuid: 'new-2', boardUuid: 'board-1' }]);
  });

  it('is of now when the video doesn’t say when it was filmed, or says tomorrow', async () => {
    await open(null);
    await tap('Post');
    cleanup();
    await open(-30);
    await tap('Post');
    const now = new Date(phone.now).toISOString();
    expect(phone.saves.map(({ climbedAt }) => climbedAt)).toEqual([now, now]);
  });

  it('saves what they say about it, and keeps that when a logbook comes in later', async () => {
    phone.fetched = new Set();
    phone.logbook = [];
    const { again } = await open(3);
    expect(row()).toContain('Your logbook');
    phone.fetched = new Set(['abc']);
    again();
    await tap('Attempt', 'radio');
    await tap('Tries: 1');
    phone.logbook = [log('today', 2)];
    again();
    await settled();
    expect(row()).toContain('New log');
    await tap('Post');
    expect(phone.saves).toMatchObject([{ status: 'attempt', attemptCount: 2 }]);
  });

  it('has no tries to count for a flash, and saves one', async () => {
    await open(3);
    await tap('Tries: 1');
    await tap('Flash', 'radio');
    expect(screen.queryByRole('button', { name: /^Tries/ })).toBeNull();
    await tap('Post');
    expect(phone.saves).toMatchObject([{ status: 'flash', attemptCount: 1 }]);
  });

  it('makes one log of two taps, and of trying again when the video did not get into the queue', async () => {
    phone.post = async () => {
      throw new Error('disk');
    };
    await open(3);
    const post = screen.getByRole('button', { name: 'Post' });
    fireEvent.click(post);
    fireEvent.click(post);
    await settled();
    expect([phone.saves.length, phone.posts.length, isSent()]).toEqual([1, 1, false]);
    // The logbook has it by now, and it is a log like any other.
    phone.post = async () => 'one';
    await tap('Post');
    expect(phone.saves).toHaveLength(1);
    expect(phone.posts.map(({ logUuid }) => logUuid)).toEqual(['new-2', 'new-2']);
    expect(isSent()).toBe(true);
  });

  it('finds the log again after a crash between the two: it is the one of that hour', async () => {
    phone.post = () => new Promise(() => {});
    await open(3);
    await tap('Post');
    cleanup();
    phone.logbook = [log('new-2', 3, { tries: 1 })];
    phone.post = async () => 'one';
    await open(3);
    await tap('Post');
    expect([phone.saves.length, phone.posts.at(-1)?.logUuid]).toEqual([1, 'new-2']);
  });

  it('posts nothing when the log is refused, says why, and tries again under the same name', async () => {
    phone.save = () => Promise.reject(serverError('INTERNAL_SERVER_ERROR'));
    await open(3);
    await tap('Post');
    expect(screen.getByRole('alert').textContent).toBe('Your log didn’t save, so your video isn’t posted. Try again.');
    expect(phone.posts).toEqual([]);
    phone.save = async () => ({});
    await tap('Post');
    expect(phone.saves.map(({ uuid }) => uuid)).toEqual(['new-2', 'new-2']);
    expect(phone.posts).toMatchObject([{ logUuid: 'new-2' }]);
  });

  it('asks for the settings again when they changed on another phone', async () => {
    phone.save = () => Promise.reject(serverError('PRIVACY_REVISION_CONFLICT'));
    await open(3);
    await tap('Post');
    expect([phone.posts, phone.invalidated]).toEqual([[], [['privacySettings']]]);
  });

  describe('in a session', () => {
    const startedAt = (hoursAgo: number) => new Date(phone.now - hoursAgo * HOUR).toISOString();

    it('is part of it when it was filmed during it, on its board', async () => {
      phone.session = { id: 'session-1', startedAt: startedAt(4), boardPath: '/kilter/1/10/1,20/40' };
      await open(3);
      await tap('Post');
      expect(phone.saves).toMatchObject([{ sessionId: 'session-1' }]);
    });

    it.each([
      ['filmed before it', 5, '/kilter/1/10/1,20/40'],
      ['without a time', null, '/kilter/1/10/1,20/40'],
      ['on another layout', 3, '/kilter/8/10/1,20/40'],
    ])('is not when it was %s', async (_what, filmedHoursAgo, boardPath) => {
      phone.session = { id: 'session-1', startedAt: startedAt(4), boardPath };
      await open(filmedHoursAgo);
      await tap('Post');
      expect(phone.saves).toHaveLength(1);
      expect(phone.saves[0]).not.toHaveProperty('sessionId');
    });
  });
});
