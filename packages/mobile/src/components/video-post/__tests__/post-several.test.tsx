// @vitest-environment jsdom
import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  barTitle,
  batch,
  clip,
  EDITED,
  holdQueue,
  list,
  onClose,
  onward,
  open,
  page,
  phone,
  problem,
  question,
  result,
  savedTrim,
  step,
  tap,
  trim,
} from './post-several-harness';
import { appGoes, pressBack } from './fake-native';

const counted = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: counted }));
const THREE = [clip('a'), clip('b'), clip('f')];
const ids = () => batch().selected.map(({ attempt }) => attempt.id);

describe('several sends, one page each', () => {
  it('goes from one to the next, says which one it is, and asks about all of them on the last', async () => {
    await open(THREE);
    expect([page(), step(), onward()]).toEqual(['Mountain a', '1 of 3', 'Next']);
    await tap('Next');
    expect([page(), step(), onward()]).toEqual(['Mountain b', '2 of 3', 'Next']);
    await tap('Next');
    expect([page(), step(), onward()]).toEqual(['Mountain f', '3 of 3', 'Post 3']);
    expect([phone.confirm.mock.calls, phone.queue.mock.calls]).toEqual([[], []]);
    expect(counted).not.toHaveBeenCalled();
    await tap('Post 3');
    expect(phone.confirm.mock.lastCall?.[0].title).toBe('Post 3 videos?');
    expect(counted.mock.calls).toEqual([
      [{ name: 'Video Post Confirmed', properties: { count_bucket: '2-5', surface: 'saved' } }],
    ]);
    expect(ids()).toEqual(['a', 'b', 'f']);
    expect(batch().generation).toBe(42);
  });

  it('is one page for a climb, whichever video of it is posted', async () => {
    await open();
    expect(step()).toBe('1 of 2');
    await tap('Next');
    expect([page(), step(), onward()]).toEqual(['Mountain b', '2 of 2', 'Post 2']);
  });

  it('is only a page to post when there is one, with no step and nothing to leave out', async () => {
    await open([clip('a')]);
    expect([page(), step(), onward()]).toEqual(['Mountain a', null, 'Post']);
    expect(screen.queryByRole('button', { name: 'Leave this one out' })).toBeNull();
  });

  it('posts nothing after a no, and asks again on the next tap', async () => {
    await open();
    await tap('Next');
    await question('Post 2');
    expect([phone.queue.mock.calls, page(), onward()]).toEqual([[], 'Mountain b', 'Post 2']);
    await tap('Post 2');
    expect(ids()).toEqual(['a', 'b']);
  });

  it.each([true, false])('is cut for the connection when they say yes, mobile data: %s', async (isMetered) => {
    phone.isMetered = !isMetered;
    const { now } = await open([clip('a')]);
    const answer = Promise.withResolvers<boolean>();
    phone.confirm.mockReturnValueOnce(answer.promise);
    await tap('Post');
    phone.isMetered = isMetered;
    await now();
    await act(async () => answer.resolve(true));
    expect(batch().isMetered()).toBe(isMetered);
    // They walk on while the first one is being cut.
    phone.isMetered = !isMetered;
    await now();
    expect(batch().isMetered()).toBe(!isMetered);
  });

  it('goes back without an answer, and has what was changed there later', async () => {
    await open(THREE);
    await tap('Next');
    await tap('trim it');
    await tap('back');
    expect([page(), trim()]).toEqual(['Mountain a', '1000-11000']);
    await tap('Next');
    expect([page(), trim()]).toEqual(['Mountain b', `${EDITED.startMs}-${EDITED.endMs}`]);
    // Coming back to it was no yes, so it isn't in the question until they say Next there.
    await tap('Next');
    await tap('Post 3');
    expect(batch().selected[1].edit.trim).toEqual(EDITED);
  });

  it('goes on with the one that has no yes yet, instead of posting the others without it', async () => {
    await open(THREE);
    await tap('Next');
    await tap('Next');
    await tap('back');
    await tap('trim it');
    // The last page is approved after the one before it was changed.
    await tap('Next');
    expect([page(), onward()]).toEqual(['Mountain f', 'Post 3']);
    await tap('back');
    await tap('back');
    await tap('trim it');
    await tap('Leave this one out');
    expect([page(), step()]).toEqual(['Mountain b', '1 of 2']);
  });

  it('needs a yes again after a change, and says so by going there from the last page', async () => {
    await open(THREE);
    await tap('Next');
    await tap('Next');
    await tap('back');
    await tap('back');
    // They only change it, and don't say Next.
    await tap('trim it');
    await tap('cancel, after a question');
    expect(onClose).toHaveBeenCalledOnce();
    phone.movedOn = [];
    await tap('Next');
    await tap('Next');
    expect(onward()).toBe('Post 3');
  });

  it.each([false, true])('takes back the yes when the log or the board is another one now: %s', async (isMoved) => {
    phone.posts = [{ id: 'first', uri: 'kept' }];
    phone.queue.mockImplementationOnce(async ({ selected, onQueued, onSkipped }) => {
      onQueued({ ...selected[0], on: await selected[0].log.settle(null), postId: 'first', queueUri: 'kept' });
      onSkipped('b', 'other');
    });
    await open(list.slice(0, 2));
    await tap('Next');
    await tap('Post 2');
    phone.movedOn = isMoved ? ['b'] : [];
    await tap(/^Mountain b, /);
    expect(page()).toBe('Mountain b');
    // They look at its page and go back to the list, without an answer to what it says now.
    await tap('back');
    const canPost = screen.queryByRole('button', { name: 'Post' }) !== null;
    expect([barTitle(), canPost]).toEqual(isMoved ? ['On its way', false] : ['1 left to post', true]);
    if (isMoved) {
      phone.movedOn = [];
      await tap(/^Mountain b, /);
    }
    await tap('Post');
    expect(batch(1).selected.map(({ attempt }) => attempt.id)).toEqual(['b']);
  });

  it('leaves one out, goes on with the others, and closes when none are left', async () => {
    await open(THREE);
    await tap('Next');
    await tap('Leave this one out');
    expect([page(), step(), onward()]).toEqual(['Mountain f', '2 of 2', 'Post 2']);
    await tap('Post 2');
    expect(ids()).toEqual(['a', 'f']);
  });

  it('also leaves out one that they said yes to before', async () => {
    await open(THREE);
    await tap('Next');
    await tap('back');
    await tap('Leave this one out');
    expect([page(), step()]).toEqual(['Mountain b', '1 of 2']);
    await tap('Leave this one out');
    expect([page(), step(), onward()]).toEqual(['Mountain f', null, 'Post']);
    await tap('Post');
    expect(ids()).toEqual(['f']);
  });

  it('keeps a crop with the private video, whatever becomes of the post', async () => {
    await open();
    await tap('crop it');
    expect(phone.saveCrop.mock.calls).toEqual([['a', { crop: { focusX: 0.2, focusY: 0.5 } }]]);
    await tap('show all of it');
    // `toEqual` takes a key without a value for no key at all, and then the old crop would stay.
    expect(phone.saveCrop.mock.lastCall).toStrictEqual(['a', { crop: undefined }]);
  });

  it('keeps the saved part separate from the minute that is posted, also when they come back', async () => {
    const saved = { startMs: 24_000, endMs: 98_000 };
    await open([clip('a', { durationMs: 120_000, coverMs: 40_000, ...saved }), clip('b')]);
    expect([savedTrim(), trim()]).toEqual(['24000-98000', '38000-98000']);
    await tap('trim it');
    await tap('Next');
    await tap('back');
    expect([savedTrim(), trim()]).toEqual(['24000-98000', '2000-10000']);
  });

  it('waits on a page whose log has no name yet', async () => {
    phone.nameless = ['a'];
    await open();
    await tap('Next');
    expect(page()).toBe('Mountain a');
  });
});

describe('the question about all of them', () => {
  it('comes after the rules, and is no answer to those', async () => {
    phone.accepted = false;
    const { now } = await open([clip('a')]);
    await tap('Post');
    expect([phone.ask.mock.calls.length, phone.confirm.mock.calls]).toEqual([1, []]);
    phone.accepted = true;
    phone.confirm.mockResolvedValue(false);
    await now();
    await act(async () => phone.ask.mock.calls[0][0]());
    expect([phone.confirm.mock.calls.length, phone.queue.mock.calls]).toEqual([1, []]);
  });

  it('has no say any more after the video was changed, or when they may not post', async () => {
    const { now } = await open();
    await tap('Next');
    await now([clip('a', { endMs: 7500 }), clip('b')]);
    // The first one is another video now, so it gets its page again instead of a post.
    await tap('Next');
    expect([page(), phone.confirm.mock.calls]).toEqual(['Mountain a', []]);
    const answer = Promise.withResolvers<boolean>();
    phone.confirm.mockReturnValueOnce(answer.promise);
    await tap('Next');
    await tap('Post 2');
    phone.canPost = false;
    await now();
    await act(async () => answer.resolve(true));
    expect([phone.queue.mock.calls, onClose.mock.calls.length > 0]).toEqual([[], true]);
  });

  it('is gone when they went somewhere else meanwhile, also after they come back', async () => {
    const { now } = await open([clip('a')]);
    const answer = Promise.withResolvers<boolean>();
    phone.confirm.mockReturnValueOnce(answer.promise);
    await tap('Post');
    phone.focused = false;
    await now();
    phone.focused = true;
    await now();
    await act(async () => answer.resolve(true));
    expect([phone.queue.mock.calls, onward()]).toEqual([[], 'Post']);
  });
});

describe('after a yes', () => {
  it('can only be stopped, and stops by itself when the app goes away', async () => {
    const goesOn = holdQueue();
    await open();
    await tap('Next');
    await tap('Post 2');
    const { signal } = batch();
    expect([page(), result()]).toEqual([null, expect.stringContaining('Not posted yet')]);
    pressBack();
    expect([signal.aborted, onClose.mock.calls]).toEqual([false, []]);
    expect(screen.queryByRole('button', { name: /Post|close/ })).toBeNull();
    appGoes('background');
    expect(signal.aborted).toBe(true);
    await goesOn();
  });

  it.each([
    ['not-cropped', 'We couldn’t crop this video, so nothing was posted. Try again.'],
    ['phone-full', 'This phone is full. Free up some space and try again.'],
  ] as const)('goes back to the pages with the reason when nothing went up: %s', async (reason, words) => {
    phone.queue.mockImplementationOnce(async ({ onSkipped }) => {
      onSkipped('a', reason);
      onSkipped('b', 'other');
    });
    await open();
    await tap('Next');
    await tap('Post 2');
    expect([page(), problem()]).toEqual(['Mountain a', words]);
  });

  it('shows where each one is, opens its page, and has a way back to one that is left', async () => {
    phone.posts = [{ id: 'first', uri: 'kept' }];
    phone.queue.mockImplementationOnce(async ({ selected, onQueued, onSkipped }) => {
      onQueued({ ...selected[0], on: await selected[0].log.settle(null), postId: 'first', queueUri: 'kept' });
      onSkipped('b', 'other');
    });
    const { now } = await open(list.slice(0, 2));
    await tap('Next');
    await tap('Post 2');
    expect(barTitle()).toBe('1 left to post');
    await tap(/^Mountain a, On its way/);
    expect(phone.opened).toMatchObject([{ video: { id: 'first' }, justPosted: { original: null } }]);
    // A new try has another name in the queue, and the same file.
    phone.posts = [{ id: 'again', uri: 'kept' }];
    await now();
    await tap(/^Mountain a, On its way/);
    expect(phone.opened.at(-1)).toMatchObject({ video: { id: 'again' } });
    phone.posts = [];
    await now([clip('a', { postId: 'again' }), clip('b')]);
    expect(result()).toContain('This upload has left the queue');
    await tap(/^Mountain b, Everyone can watch, This one didn’t post/);
    expect([page(), onward()]).toEqual(['Mountain b', 'Post']);
  });

  it.each([{ outcome: 'try' as const }, { postId: 'other' }, { local: false }])(
    'keeps a skipped video visible without opening a different climb after %o',
    async (change) => {
      phone.posts = [{ id: 'first', uri: 'kept' }];
      phone.queue.mockImplementationOnce(async ({ selected, onQueued, onSkipped }) => {
        onQueued({ ...selected[0], on: await selected[0].log.settle(null), postId: 'first', queueUri: 'kept' });
        onSkipped('b', 'other');
        onSkipped('c', 'other');
      });
      const { now } = await open([clip('a'), clip('b'), clip('c')]);
      await tap('Next');
      await tap('Next');
      await tap('Post 3');
      await now([clip('a', { postId: 'first' }), clip('b', change), clip('c')]);
      expect(barTitle()).toBe('1 left to post');
      expect(screen.getByText('Mountain b')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /^Mountain b,/ })).toBeNull();
      await tap(/^Mountain a, On its way/);
      expect(phone.opened).toMatchObject([{ video: { id: 'first' } }]);
      await tap(/^Mountain c,/);
      expect(page()).toBe('Mountain c');
    },
  );

  it('is done when all of them are in the queue', async () => {
    phone.posts = list.slice(0, 2).map(({ id }) => ({ id: `post ${id}`, uri: id }));
    phone.queue.mockImplementationOnce(async ({ selected, onQueued }) => {
      for (const item of selected) {
        const { id } = item.attempt;
        onQueued({ ...item, on: await item.log.settle(null), postId: `post ${id}`, queueUri: id });
      }
    });
    await open(list.slice(0, 2));
    await tap('Next');
    await tap('Post 2');
    expect([barTitle(), screen.queryByRole('button', { name: /^Post/ })]).toEqual(['On its way', null]);
    await tap('close');
    expect([onClose.mock.calls.length, phone.confirm.mock.calls.length]).toEqual([1, 1]);
  });
});
