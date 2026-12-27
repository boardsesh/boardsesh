// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  batch,
  clip,
  holdQueue,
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
const NOT_POSTED = 'This one didn’t post. It may be on the climb already.';
/** With a yes for the first one, on the page of the second. */
async function openBoth() {
  const view = await open([clip('a'), clip('b')]);
  await tap('Next');
  return view;
}
const openOne = () => open([clip('a')]);
const inQuestion = () => batch(phone.queue.mock.calls.length - 1).selected;

describe('who can watch', () => {
  it('is asked for each video by its own log', async () => {
    phone.audiences = { 'log-a': 'only_me', 'log-b': 'followers' };
    await openBoth();
    expect(await question('Post 2')).toEqual([
      'Only you can watch: Mountain a',
      'Only your followers can watch: Mountain b',
    ]);
  });

  it('is said once for videos with the same people', async () => {
    await openBoth();
    expect(await question('Post 2')).toEqual(['Everyone can watch: Mountain a, Mountain b']);
  });

  it('is not claimed for a log that nobody has answered about, whatever it was before', async () => {
    phone.audiences = {};
    await openOne();
    expect(await question('Post')).toEqual(['Whoever can see your log can watch: Mountain a']);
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
    expect(await question('Post 2')).toEqual(['Only you can watch: Mountain a', 'Everyone can watch: Mountain b']);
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
    expect(phone.confirm.mock.lastCall?.[0]).toMatchObject({ title: 'Post 1 video?' });
  });

  it('says on the pages at once that their logs are gone when that leaves nothing to ask', async () => {
    const { now } = await openBoth();
    // The pages go by the last answer until the server is asked for them as well.
    phone.asksAgain = async (uuids) => uuids.map(() => ({ isGone: true }));
    expect(problem()).toBeNull();
    await tap('Post 2');
    expect([page(), problem()]).toEqual(['Mountain b', LOG_CHANGED]);
    expect([phone.confirm.mock.calls, phone.queue.mock.calls]).toEqual([[], []]);
    phone.gone = ['log-a', 'log-b'];
    await now();
    // Another log settles it, and then the other one is next.
    phone.logs = { a: { uuid: 'another' }, b: { uuid: 'another-b' } };
    expect(onward()).toBe('Next');
    await tap('Next');
    expect([page(), problem()]).toEqual(['Mountain a', LOG_CHANGED]);
  });

  it('is asked once more when a video is cut, about its own log only', async () => {
    phone.audiences = { 'log-a': 'only_me', 'log-b': 'followers' };
    const goesOn = holdQueue();
    await openBoth();
    await tap('Post 2');
    const { selected, isLogGood, isLogStillGood, onSkipped } = batch();
    const about: (readonly string[])[] = [];
    phone.asksAgain = async (uuids) => {
      about.push(uuids);
      return [{ audience: 'followers', isGone: false }];
    };
    // Only the server knows that the first one opened up. Its row says why at once.
    expect([isLogGood(selected[0]), await isLogStillGood(selected[0])]).toEqual([true, false]);
    act(() => onSkipped('a', 'other'));
    expect(result()?.split(LOG_CHANGED)).toHaveLength(2);
    expect(await isLogStillGood(selected[1])).toBe(true);
    expect(about).toEqual([['log-a'], ['log-b']]);
    await goesOn();
  });

  it('stops asking about a video that is cut when they stop', async () => {
    const goesOn = holdQueue();
    await openOne();
    await tap('Post');
    const { selected, isLogStillGood } = batch();
    const signals: AbortSignal[] = [];
    phone.asksAgain = async (_uuids, signal) => void signals.push(signal);
    await isLogStillGood(selected[0]);
    expect(signals.map(({ aborted }) => aborted)).toEqual([false]);
    await tap('cancel');
    expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
    await goesOn();
    // It is still theirs to post.
    expect([page(), onward()]).toEqual(['Mountain a', 'Post']);
  });

  it('goes by what the screen heard while the server was asked, when that is more', async () => {
    phone.logs = { a: { uuid: null } };
    const goesOn = holdQueue();
    const { now } = await openOne();
    await tap('Post');
    const { selected, isLogStillGood } = batch();
    expect(await isLogStillGood(selected[0])).toBe(true);
    phone.account = { ...OPEN, isPrivate: true, privacyRevision: 4 };
    await now();
    expect(await isLogStillGood(selected[0])).toBe(false);
    await goesOn();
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
    expect([isStopped, phone.confirm.mock.calls]).toEqual([true, []]);
  });

  it('is asked once more for a log that opened up after the question, and the others go on', async () => {
    phone.audiences = { 'log-a': 'only_me', 'log-b': 'followers' };
    const { now } = await openBoth();
    let goesOn = () => {};
    phone.queue.mockImplementationOnce(async ({ onSkipped }) => {
      await new Promise<void>((resolve) => (goesOn = resolve));
      onSkipped('a', 'other');
    });
    await tap('Post 2');
    const { selected, isLogGood } = batch();
    expect(selected.map((item) => isLogGood(item))).toEqual([true, true]);
    // The other one goes the other way: whoever is left was in the question.
    phone.audiences = { 'log-a': 'public', 'log-b': 'only_me' };
    await now();
    expect(selected.map((item) => isLogGood(item))).toEqual([false, true]);
    await act(async () => goesOn());
    expect([page(), problem()]).toEqual(['Mountain a', LOG_CHANGED]);
    await tap('Next');
    expect(await question('Post 2')).toEqual(['Everyone can watch: Mountain a', 'Only you can watch: Mountain b']);
  });

  const words = 'Your log didn’t save.';
  it.each([
    ['its log', 'other', 'public', LOG_CHANGED],
    ['something else', 'other', 'only_me', NOT_POSTED],
    ['an edit in their photos, whatever its log did', 'changed', 'public', NOT_POSTED],
    ['its log in the words of the server', { words }, 'public', words],
  ] as const)('is only why a video was skipped when it was: %s', async (_why, reason, now, line) => {
    phone.audiences = { 'log-a': 'only_me' };
    const goesOn = holdQueue();
    const view = await openOne();
    await tap('Post');
    phone.audiences = { 'log-a': now };
    await view.now();
    act(() => batch().onSkipped('a', reason));
    const said = reason === 'changed' ? 'This video changed in your photos. Check it again.' : line;
    expect(result()).toContain(said);
    await goesOn();
  });

  it.each([
    ['public', undefined, true],
    ['only_me', undefined, false],
    ['followers', 'public', false],
    [undefined, 'public', false],
    [undefined, undefined, true],
  ] as const)('after a yes to %s, a log for %s is still fine: %s', async (asked, now, isFine) => {
    phone.audiences = { ...(asked && { 'log-a': asked }) };
    const goesOn = holdQueue();
    const view = await openOne();
    await tap('Post');
    phone.audiences = { ...(now && { 'log-a': now }) };
    await view.now();
    const { selected, isLogGood } = batch();
    expect(isLogGood(selected[0])).toBe(isFine);
    await goesOn();
  });

  it('has to be chosen again for a new log when the settings changed', async () => {
    phone.logs = { a: { uuid: null, audience: 'public' } };
    const { now } = await openBoth();
    phone.account = { ...OPEN, isPrivate: true, privacyRevision: 4 };
    await now();
    // The last page leads there first, and nothing goes up without it.
    expect(onward()).toBe('Next');
    await tap('Next');
    expect([page(), problem()]).toEqual(['Mountain a', LOG_CHANGED]);
    await tap('Leave this one out');
    expect(await question('Post')).toEqual(['Everyone can watch: Mountain b']);
    await tap('Post');
    expect(inQuestion().map(({ attempt }) => attempt.id)).toEqual(['b']);
  });

  it('waits for another log when that one is gone, with the trim they made', async () => {
    const goesOn = holdQueue();
    const { now } = await openOne();
    await tap('trim it');
    await tap('Post');
    const { selected, isLogGood, onSkipped } = batch();
    phone.gone = ['log-a'];
    await now();
    expect(isLogGood(selected[0])).toBe(false);
    act(() => onSkipped('a', 'other'));
    expect(result()?.split(LOG_CHANGED)).toHaveLength(2);
    await goesOn();
    // Its page opens on the log that fits now.
    phone.logs = { a: { uuid: 'fits' } };
    phone.audiences = { fits: 'public' };
    expect([page(), problem()]).toEqual(['Mountain a', LOG_CHANGED]);
    await tap('Post');
    expect(inQuestion()[0]).toMatchObject({ log: { uuid: 'fits' }, edit: { trim: { startMs: 2000 } } });
  });
});

describe('the log of an approved video', () => {
  it('is still the one they chose when they open it again', async () => {
    phone.logs = { a: { uuid: 'another' } };
    await openBoth();
    // What a fresh page would say now.
    phone.logs = {};
    await tap('back');
    await tap('Next');
    await tap('Post 2');
    expect(inQuestion()[0].log.uuid).toBe('another');
  });

  it('is approved again when the video was filed under another one meanwhile', async () => {
    const { now } = await openBoth();
    await now([clip('a', { tickUuid: 'log-a' }), clip('b')]);
    expect(onward()).toBe('Post 2');
    await now([clip('a', { tickUuid: 'elsewhere' }), clip('b')]);
    expect(onward()).toBe('Next');
  });

  it('is of the climb that the video is on now: one that moved there and back is approved again', async () => {
    const moved = clip('a', { climbUuid: 'f', climbName: 'Mountain f' });
    const { now } = await openBoth();
    await now([moved, clip('b')]);
    expect(onward()).toBe('Next');
    await tap('Next');
    expect(page()).toBe('Mountain f');
    await tap('Next');
    await now([clip('a'), clip('b')]);
    expect(onward()).toBe('Next');
    await tap('Next');
    expect(page()).toBe('Mountain a');
    await tap('Next');
    await tap('Post 2');
    expect(phone.confirm.mock.lastCall?.[0].message).toContain('Mountain a');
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
    await tap('Post 2');
    expect(inQuestion().map(({ attempt }) => attempt.id)).toEqual(['c', 'b']);
  });

  it('is not made twice, also while the server doesn’t have it, and says on its own page why it was refused', async () => {
    phone.logs = { a: { uuid: null } };
    phone.gone = ['new-a'];
    phone.queue.mockImplementationOnce(async ({ selected, onLogSaved, onSkipped }) => {
      onLogSaved('a', { ...(await selected[0].log.settle(null)), uuid: 'new-a' });
      onSkipped('a', { words: 'Your log didn’t save.' });
    });
    await openOne();
    await tap('Post');
    expect(problem()).toBe('Your log didn’t save.');
    await tap('Post');
    const [{ log }] = inQuestion();
    expect(log).toMatchObject({ uuid: 'new-a', audience: 'public' });
    expect(await log.settle(null)).toMatchObject({ uuid: 'new-a' });
  });

  it('keeps the receipt of a video that posting filed under a log at another angle', async () => {
    phone.posts = [{ id: 'one', uri: 'kept' }];
    phone.queue.mockImplementationOnce(async ({ selected: [item], onQueued }) => {
      const on = await item.log.settle(null);
      const climb = { ...on.target.climb, angle: 55, isMirror: true };
      onQueued({ ...item, on: { ...on, target: { ...on.target, climb } }, postId: 'one', queueUri: 'kept' });
    });
    const { now } = await openOne();
    await tap('Post');
    await now([clip('a', { postId: 'one', tickUuid: 'log-a', angle: 55, isMirror: true })]);
    await tap(/^Mountain a, On its way/);
    expect(phone.opened).toMatchObject([{ video: { id: 'one' } }]);
  });
});
