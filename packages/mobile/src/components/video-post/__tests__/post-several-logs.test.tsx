// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Attempt } from '../../../lib/attempts/types';
import {
  agree,
  batch,
  clip,
  onward,
  OPEN,
  open,
  page,
  phone,
  problem,
  question,
  result,
  tap,
} from './post-several-harness';

const LOG_CHANGED = 'Its log or your privacy settings changed. Check this video again.';
/** With a yes for each of them, on the page with Post. */
async function openAll(clips: Attempt[]) {
  const view = await open(clips);
  await agree();
  return view;
}
const openBoth = () => openAll([clip('a'), clip('b')]);
const openOne = () => openAll([clip('a')]);
const inQuestion = () => batch(phone.add.mock.calls.length - 1).selected;

describe('the visibility of the attached logs', () => {
  it('shows the notice and each log audience before the batch is approved', async () => {
    phone.audiences = { 'log-a': 'only_me', 'log-b': 'followers' };
    await openBoth();
    expect(await question('Post 2')).toEqual([
      'Only you see the log: Mountain a',
      'Only your followers see the log: Mountain b',
    ]);
    expect(phone.choose.mock.lastCall?.[0].message).toContain(
      'On a public climb, anyone can watch your beta video and see your name, even if your account is private.',
    );
  });

  it('is said once for videos with the same people', async () => {
    await openBoth();
    expect(await question('Post 2')).toEqual(['Everyone can watch: Mountain a, Mountain b']);
  });

  it('is not claimed for a log that nobody has answered about, whatever it was before', async () => {
    phone.audiences = {};
    await openOne();
    expect(await question('Post')).toEqual(['Check who sees the log: Mountain a']);
    await tap('Post');
    expect(inQuestion()[0].log.audience).toBe('unknown');
  });

  it('is everyone on a server where there is nothing to choose', async () => {
    Object.assign(phone, { account: { ...OPEN, enabled: false }, audiences: {} });
    phone.logs = { a: { uuid: null, privacyRevision: null } };
    await openBoth();
    expect(await question('Post 2')).toEqual(['Everyone can watch: Mountain a, Mountain b']);
  });

  it('follows a log that was changed after they approved the video', async () => {
    const { now } = await openBoth();
    phone.audiences = { 'log-a': 'only_me', 'log-b': 'public' };
    await now();
    expect(await question('Post 2')).toEqual(['Only you see the log: Mountain a', 'Everyone can watch: Mountain b']);
    await tap('Post 2');
    expect(inQuestion().map(({ log }) => log.audience)).toEqual(['only_me', 'public']);
  });

  it('is asked of the server right before the question, which can know more than this phone', async () => {
    phone.audiences = { 'log-a': 'only_me', 'log-b': 'only_me' };
    await openBoth();
    phone.asksAgain = async (uuids) => {
      expect(uuids).toEqual(['log-a', 'log-b']);
      Object.assign(phone, { audiences: { 'log-a': 'public' }, gone: ['log-b'] });
    };
    expect(await question('Post 2')).toEqual(['Everyone can watch: Mountain a']);
    expect(phone.choose.mock.lastCall?.[0]).toMatchObject({ title: 'Post 1 video?' });
  });

  it('says at once that their logs are gone when that leaves nothing to ask', async () => {
    const { now } = await openBoth();
    // The pages go by the last answer until the server is asked for them as well.
    phone.asksAgain = async (uuids) => uuids.map(() => ({ isGone: true }));
    expect(problem()).toBeNull();
    await tap('Post 2');
    expect(result()).toBe(`Mountain a ${LOG_CHANGED}Mountain b ${LOG_CHANGED}`);
    expect([phone.choose.mock.calls, phone.add.mock.calls]).toEqual([[], []]);
    phone.gone = ['log-a', 'log-b'];
    await now();
    // Then there is nothing to post.
    expect(onward()).toBeNull();
    // Another log settles it, and then the other one is next.
    phone.logs = { a: { uuid: 'another' }, b: { uuid: 'another-b' } };
    await tap(/^Mountain a/);
    expect([page(), problem()]).toEqual(['Mountain a', LOG_CHANGED]);
    await tap('Next');
    expect([page(), problem()]).toEqual(['Mountain b', LOG_CHANGED]);
  });

  it('is no question any more when they leave while the server is asked', async () => {
    const { now } = await openOne();
    let isStopped = false;
    phone.asksAgain = (_uuids, signal) =>
      new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          isStopped = true;
          resolve();
        });
      });
    await tap('Post');
    phone.focused = false;
    await now();
    expect([isStopped, phone.choose.mock.calls]).toEqual([true, []]);
  });

  it('can be asked for each video by itself, long after the screen has closed', async () => {
    phone.logs = { b: { uuid: null } };
    await openBoth();
    await tap('Post 2');
    const { selected, askLogs } = batch();
    cleanup();
    const about: (readonly string[])[] = [];
    phone.asksAgain = async (uuids) => {
      about.push(uuids);
      return uuids.map(() => ({ audience: 'followers', isGone: false }));
    };
    const { signal } = new AbortController();
    expect((await askLogs([selected[0]], signal)).get('a')).toMatchObject({
      audience: 'followers',
      needsReview: false,
    });
    expect(about).toEqual([['log-a']]);
    // A new log is for the settings of that moment.
    phone.account = { ...OPEN, isPrivate: true, privacyRevision: 4 };
    expect((await askLogs([selected[1]], signal)).get('b')).toMatchObject({ needsReview: true });
  });

  it('has to be chosen again for a new log when the settings changed', async () => {
    phone.logs = { a: { uuid: null, audience: 'public' } };
    const { now } = await openBoth();
    phone.account = { ...OPEN, isPrivate: true, privacyRevision: 4 };
    await now();
    // It is no part of Post, and says why.
    expect([onward(), result()]).toEqual(['Post', expect.stringContaining(`Mountain a ${LOG_CHANGED}`)]);
    await tap(/^Mountain a/);
    expect([page(), problem()]).toEqual(['Mountain a', LOG_CHANGED]);
    await tap('Leave this one out');
    expect(await question('Post')).toEqual(['Everyone can watch: Mountain b']);
    await tap('Post');
    expect(inQuestion().map(({ attempt }) => attempt.id)).toEqual(['b']);
  });
});

describe('the log of an approved video', () => {
  it('is still the one they chose when they open it again', async () => {
    phone.logs = { a: { uuid: 'another' } };
    await openBoth();
    // What a fresh page would say now.
    phone.logs = {};
    await tap(/^Mountain a/);
    await tap('Next');
    await tap('Post 2');
    expect(inQuestion()[0].log.uuid).toBe('another');
  });

  it('is approved again when the video was filed under another one meanwhile', async () => {
    const { now } = await openBoth();
    await now([clip('a', { tickUuid: 'log-a' }), clip('b')]);
    expect(onward()).toBe('Post 2');
    await now([clip('a', { tickUuid: 'elsewhere' }), clip('b')]);
    expect(result()).toContain('Mountain a Not posted yet');
    await tap('Post 2');
    expect([page(), phone.choose.mock.calls]).toEqual(['Mountain a', []]);
  });

  it('is of the climb that the video is on now: one that moved there and back is approved again', async () => {
    const moved = clip('a', { climbUuid: 'f', climbName: 'Mountain f' });
    const { now } = await openBoth();
    await now([moved, clip('b')]);
    expect(result()).toContain('Not posted yet');
    await tap('Post 2');
    expect(page()).toBe('Mountain f');
    await tap('Next');
    await now([clip('a'), clip('b')]);
    expect(result()).toContain('Not posted yet');
    await tap('Post 2');
    expect(page()).toBe('Mountain a');
    await tap('Next');
    await tap('Post 2');
    expect(phone.choose.mock.lastCall?.[0].message).toContain('Mountain a');
    expect(inQuestion().map(({ log }) => log.uuid)).toEqual(['log-a', 'log-b']);
  });

  it('gives way to that of another video on the same climb, also when the first one comes back', async () => {
    const other = clip('c', { climbUuid: 'a', climbName: 'Mountain a' });
    const { now } = await open([clip('a'), other, clip('b')]);
    await tap('Next');
    await now([clip('a', { climbUuid: 'f', climbName: 'Mountain f' }), other, clip('b')]);
    await tap('back');
    expect(page()).toBe('Mountain a');
    await tap('Next');
    await now([clip('a'), other, clip('b')]);
    await agree();
    await tap('Post 2');
    expect(inQuestion().map(({ attempt }) => attempt.id)).toEqual(['c', 'b']);
  });
});
