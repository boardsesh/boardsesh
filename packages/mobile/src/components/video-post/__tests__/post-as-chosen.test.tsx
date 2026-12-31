// @vitest-environment jsdom
import { act, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import settings from '../../../../../shared/i18n/locales/en-US/settings.json';
import {
  change,
  isSent,
  log,
  open,
  OPEN,
  phone,
  post,
  problem,
  row,
  settled,
  tap,
  tapPost,
} from './post-on-log-harness';

/** The logbook comes in, or comes in again. */
type Page = Awaited<ReturnType<typeof open>>;
const comesIn = async ({ again }: Page, ...logs: ReturnType<typeof log>[]) => {
  phone.logbook = logs;
  again();
  await settled();
};

describe('after they chose something, a logbook that comes in changes nothing', () => {
  const nearer = log('nearer', 2.9);

  it('does follow it before that', async () => {
    const page = await open(3);
    phone.audiences = { nearer: 'public' };
    await comesIn(page, nearer);
    expect(row()).toContain('Sent in 4');
  });

  it.each([
    ['who can see the new log', async () => tap('Only me'), 'only_me', / · Only you/],
    ['another board', async () => act(async () => phone.pickBoard()), 'public', / · Everyone can watch/],
    ['how it went', async () => tap('Attempt', 'radio'), 'public', / · Everyone can watch/],
    // Looking at who can watch is what they go by from then on.
    ['nothing, but they looked who can watch', async () => {}, 'public', / · Everyone can watch/],
  ] as const)('of a new log: %s', async (what, choose, audience, words) => {
    const page = await open(3);
    if (what.includes('who can')) {
      await change();
    }
    await choose();
    phone.audiences = { nearer: 'public' };
    await comesIn(page, nearer);
    expect(row()).toContain('New log');
    expect(row()).toMatch(words);
    await tapPost();
    expect(phone.saves).toMatchObject([{ uuid: 'new-2', privacy: { audience } }]);
    expect(phone.posts).toMatchObject([{ logUuid: 'new-2', isBoundToLog: audience !== 'public' }]);
  });

  it('of the log it was on', async () => {
    phone.logbook = [log('today', 4)];
    phone.audiences = { today: 'only_me', nearer: 'public' };
    const page = await open(3);
    await change();
    await comesIn(page, log('today', 4), nearer);
    expect(row()).toMatch(/ · Only you/);
    await tapPost();
    expect(phone.posts).toMatchObject([{ logUuid: 'today', isBoundToLog: true }]);
  });

  it('of a log that was still being saved, once it has a name', async () => {
    phone.logbook = [log('temp-1', 2.9)];
    const page = await open(3);
    await act(async () => phone.pickBoard());
    phone.audiences = { saved: 'only_me', nearer: 'public' };
    await comesIn(page, log('saved', 2.9));
    expect([row(), post().disabled]).toEqual([expect.stringMatching(/ · Only you/), false]);
    await comesIn(page, log('saved', 2.9), log('nearer', 3));
    await tapPost();
    expect(phone.posts).toMatchObject([{ logUuid: 'saved', isBoundToLog: true }]);
  });

  it('of the first log it knows, when they chose before there was any', async () => {
    Object.assign(phone, { logbook: [], fetched: new Set(), audiences: { today: 'only_me', nearer: 'public' } });
    const page = await open(3);
    await act(async () => phone.pickBoard());
    phone.fetched = new Set(['abc']);
    await comesIn(page, log('today', 4));
    await comesIn(page, log('today', 4), nearer);
    expect(row()).toMatch(/ · Only you/);
  });
});

describe('from the tap on Post', () => {
  it('stays the new log while that is being saved, also when the logbook shows it already', async () => {
    let arrives = () => {};
    phone.save = () => new Promise<void>((resolve) => (arrives = resolve));
    const page = await open(3);
    await tapPost();
    // What saving puts there at once, until the server has given it a name.
    await comesIn(page, log('temp-new', 3));
    expect(row()).toContain('New log');
    expect(document.body.textContent).not.toContain('Still being saved');
    await comesIn(page, log('other', 2.9));
    arrives();
    await settled();
    expect(phone.posts).toMatchObject([{ logUuid: 'new-2' }]);
  });

  it('goes on the log on the page, however long the smaller copy takes', async () => {
    let isMade = () => {};
    phone.copy = () => new Promise<void>((resolve) => (isMade = resolve));
    phone.logbook = [log('today', 4)];
    phone.audiences = { today: 'only_me', nearer: 'public' };
    const page = await open(3);
    await tapPost();
    await comesIn(page, log('today', 4), log('nearer', 2.9));
    expect(row()).toMatch(/ · Only you/);
    isMade();
    await settled();
    expect(phone.posts).toMatchObject([{ logUuid: 'today', isBoundToLog: true }]);
  });

  it('is the climb at the angle of that log, whatever the logbook does after it was posted', async () => {
    phone.logbook = [log('steep', 3, { angle: 55 })];
    phone.audiences = { steep: 'public' };
    const page = await open(3);
    await tapPost();
    expect(phone.posts[0].climb.angle).toBe(55);
    await comesIn(page);
    expect(phone.posts[0].climb.angle).toBe(55);
  });

  it('is still left to the server when that is what the page said', async () => {
    let isMade = () => {};
    phone.copy = () => new Promise<void>((resolve) => (isMade = resolve));
    phone.fetched = new Set();
    const page = await open(3);
    await tapPost();
    phone.fetched = new Set(['abc']);
    phone.audiences = { today: 'public' };
    await comesIn(page, log('today', 3));
    expect(row()).toContain('We’ll attach the video to a matching log without changing who can see it.');
    isMade();
    await settled();
    // Without a log it also needs a server that knows logs: any other shows it to everyone.
    expect(phone.posts).toMatchObject([{ logUuid: null, isBoundToLog: true }]);
    expect(isSent()).toBe(true);
  });

  it('posts nothing when the settings change before the log is saved', async () => {
    let isMade = () => {};
    phone.copy = () => new Promise<void>((resolve) => (isMade = resolve));
    const { again } = await open(3);
    await tapPost();
    phone.account = { ...OPEN, isPrivate: true, privacyRevision: 4 };
    again();
    isMade();
    await settled();
    expect([phone.saves, phone.posts]).toEqual([[], []]);
    expect(problem()).toBeTruthy();
  });
});

const NEEDS_GRADE = /^This climb has no grade yet/;
const SETTINGS_CHANGED = settings.privacy.revisionChanged;
describe('what the server would refuse is said before Post', () => {
  it('needs a grade for the first send of a climb on a Spraywall', async () => {
    phone.needsGrade = true;
    await open(3);
    expect(post().disabled).toBe(true);
    expect(screen.queryByText(NEEDS_GRADE)).toBeTruthy();
    await tap('Attempt', 'radio');
    expect([post().disabled, screen.queryByText(NEEDS_GRADE)]).toEqual([false, null]);
  });

  it('asks again who can see it when the settings changed after they chose', async () => {
    const { again } = await open(3);
    await change();
    await tap('Followers');
    phone.account = { ...OPEN, isPrivate: true, privacyRevision: 4 };
    again();
    await settled();
    expect(post().disabled).toBe(true);
    await tap('Only me');
    expect(post().disabled).toBe(false);
    await tapPost();
    expect(phone.saves).toMatchObject([{ privacy: { audience: 'only_me', privacyRevision: 4 } }]);
  });

  it('never opens up to everyone by itself after they chose something', async () => {
    phone.account = { ...OPEN, isPrivate: true };
    const { again } = await open(3);
    await tap('Attempt', 'radio');
    phone.account = { ...OPEN, privacyRevision: 4 };
    again();
    await settled();
    expect([row(), post().disabled]).toEqual([expect.stringContaining(' · Only your followers see the log'), true]);
    expect(screen.getByText(SETTINGS_CHANGED)).toBeTruthy();
  });

  it('follows settings that changed before they chose anything', async () => {
    const { again } = await open(3);
    phone.account = { ...OPEN, isPrivate: true, privacyRevision: 4 };
    again();
    await settled();
    expect([post().disabled, row()]).toEqual([false, expect.stringContaining(' · Only your followers see the log')]);
  });
});

describe('the log they came from is not in their logbook', () => {
  beforeEach(() => {
    phone.logbook = [log('today', 2)];
    phone.audiences = { today: 'public' };
  });

  it('goes on the one that fits when the server says that it is gone', async () => {
    phone.gone = ['deleted'];
    await open(2.5, { logUuids: ['deleted'] });
    expect(row()).toContain('Sent in 4 · Today');
    await tapPost();
    expect(phone.posts).toMatchObject([{ logUuid: 'today' }]);
  });

  it.each([
    ['looked who can watch', change],
    ['picked another board', async () => act(async () => phone.pickBoard())],
  ])('also when the server says so after they %s', async (_what, choose) => {
    // What this phone knew of it from before.
    phone.audiences.deleted = 'public';
    const page = await open(2.5, { logUuids: ['deleted'] });
    await choose();
    phone.gone = ['deleted'];
    page.again();
    await settled();
    expect(row()).toContain('Sent in 4 · Today');
    // And that is what it stays on from here.
    phone.audiences = { today: 'public', nearer: 'public' };
    await comesIn(page, log('today', 2), log('nearer', 2.4));
    await tapPost();
    expect(phone.posts).toMatchObject([{ logUuid: 'today' }]);
  });

  it('goes on it when only this phone does not have it yet', async () => {
    phone.audiences = { today: 'public', fresh: 'only_me' };
    await open(2.5, { logUuids: ['fresh'] });
    await tapPost();
    expect(phone.posts).toMatchObject([{ logUuid: 'fresh', isBoundToLog: true }]);
  });
});
