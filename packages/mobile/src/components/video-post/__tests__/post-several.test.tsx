// @vitest-environment jsdom
import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  agree,
  barTitle,
  batch,
  clip,
  EDITED,
  onClose,
  onward,
  open,
  page,
  phone,
  question,
  result,
  savedTrim,
  step,
  tap,
  trim,
} from './post-several-harness';

const counted = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: counted }));
const THREE = [clip('a'), clip('b'), clip('f')];
const ids = () => batch().selected.map(({ attempt }) => attempt.id);

describe('several sends, one page each', () => {
  it('goes from one to the next, says which one it is, and asks about all of them after the last', async () => {
    await open(THREE);
    expect([page(), step(), onward()]).toEqual(['Mountain a', '1 of 3', 'Next']);
    await tap('Next');
    expect([page(), step(), onward()]).toEqual(['Mountain b', '2 of 3', 'Next']);
    await tap('Next');
    expect([page(), step(), onward()]).toEqual(['Mountain f', '3 of 3', 'Next']);
    await tap('Next');
    expect([page(), barTitle(), onward()]).toEqual([null, '3 sends', 'Post 3']);
    expect([phone.choose.mock.calls, phone.add.mock.calls]).toEqual([[], []]);
    expect(counted).not.toHaveBeenCalled();
    await tap('Post 3');
    expect(phone.choose.mock.lastCall?.[0].title).toBe('Post 3 videos?');
    expect(counted.mock.calls).toEqual([
      [{ name: 'Video Post Confirmed', properties: { count_bucket: '2-5', surface: 'saved' } }],
    ]);
    expect(ids()).toEqual(['a', 'b', 'f']);
    expect(batch().generation).toBe(42);
    expect(batch().waits).toEqual([false, false, false]);
  });

  it('is one page for a climb, whichever video of it is posted', async () => {
    await open();
    expect(step()).toBe('1 of 2');
    await tap('Next');
    expect([page(), step(), onward()]).toEqual(['Mountain b', '2 of 2', 'Next']);
    await tap('Next');
    expect([barTitle(), onward()]).toEqual(['2 sends', 'Post 2']);
  });

  it('is one look and then Post when there is one, with no step and nothing to leave out', async () => {
    await open([clip('a')]);
    expect([page(), step(), onward()]).toEqual(['Mountain a', null, 'Next']);
    expect(screen.queryByRole('button', { name: 'Leave this one out' })).toBeNull();
    await tap('Next');
    expect([page(), barTitle(), onward()]).toEqual([null, '1 send', 'Post']);
    await tap('Post');
    expect(ids()).toEqual(['a']);
  });

  it('offers Wi-Fi for all the approved cuts in the same audience question', async () => {
    phone.choose.mockResolvedValueOnce('wifi');
    await open();
    await agree();
    await tap('Post 2');
    expect(phone.choose).toHaveBeenCalledExactlyOnceWith({
      title: 'Post 2 videos?',
      message: expect.stringContaining('Everyone can watch: Mountain a, Mountain b'),
      options: [
        { value: 'cancel', label: 'Cancel', cancel: true },
        { value: 'wifi', label: 'Post on Wi-Fi' },
        { value: 'now', label: 'Post now' },
      ],
      cancelValue: 'cancel',
    });
    expect(phone.choose.mock.lastCall?.[0].message).toContain('Posting now may use mobile data.');
    expect(counted).toHaveBeenCalledExactlyOnceWith({
      name: 'Video Post Confirmed',
      properties: { count_bucket: '2-5', surface: 'saved' },
    });
    expect(batch().waits).toEqual([true, true]);
    expect(onClose).toHaveBeenCalledOnce();
    expect(ids()).toEqual(['a', 'b']);
  });

  it('posts nothing after a no, and asks again on the next tap', async () => {
    await open();
    await agree();
    await question('Post 2');
    expect([phone.add.mock.calls, barTitle(), onward()]).toEqual([[], '2 sends', 'Post 2']);
    expect(counted).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await tap('Post 2');
    expect(counted).toHaveBeenCalledTimes(1);
    expect(ids()).toEqual(['a', 'b']);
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
    await agree();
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
    expect(page()).toBe('Mountain f');
    await tap('Next');
    expect(onward()).toBe('Post 3');
    // The way back leads over the pages again.
    await tap('back');
    expect([page(), step()]).toEqual(['Mountain f', '3 of 3']);
    await tap('back');
    await tap('back');
    await tap('trim it');
    await tap('Leave this one out');
    expect([page(), step()]).toEqual(['Mountain b', '1 of 2']);
  });

  it('needs a yes again after a change, and says so by going there first', async () => {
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
    await agree();
    expect(onward()).toBe('Post 3');
  });

  it.each(['a', 'b'])('takes back the yes when the log or the board of %s is another one now', async (moved) => {
    await open();
    await tap('Next');
    phone.movedOn = [moved];
    await tap('Next');
    expect(result()).toContain('Not posted yet');
    phone.movedOn = [];
    // Nothing is posted for it before they say yes to its page again.
    await tap('Post 2');
    expect([page(), phone.choose.mock.calls, phone.add.mock.calls]).toEqual([`Mountain ${moved}`, [], []]);
    await tap('Next');
    await tap('Post 2');
    expect(ids()).toEqual(['a', 'b']);
  });

  it('leaves one out, goes on with the others, and closes when none are left', async () => {
    await open(THREE);
    await tap('Next');
    await tap('Leave this one out');
    expect([page(), step(), onward()]).toEqual(['Mountain f', '2 of 2', 'Next']);
    await tap('Next');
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
    expect([page(), step(), onward()]).toEqual(['Mountain f', null, 'Next']);
    await tap('Next');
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
    await agree();
    await tap('Post');
    expect([phone.ask.mock.calls.length, phone.choose.mock.calls]).toEqual([1, []]);
    phone.accepted = true;
    phone.choose.mockResolvedValue('cancel');
    await now();
    await act(async () => phone.ask.mock.calls[0][0]());
    expect([phone.choose.mock.calls.length, phone.add.mock.calls]).toEqual([1, []]);
  });

  it('has no say any more after the video was changed, or when they may not post', async () => {
    const { now } = await open();
    await tap('Next');
    await now([clip('a', { endMs: 7500 }), clip('b')]);
    // The first one is another video now, so it gets its page again instead of a post.
    await tap('Next');
    expect([page(), phone.choose.mock.calls]).toEqual(['Mountain a', []]);
    const answer = Promise.withResolvers<'now'>();
    phone.choose.mockReturnValueOnce(answer.promise);
    await agree();
    await tap('Post 2');
    phone.canPost = false;
    await now();
    await act(async () => answer.resolve('now'));
    expect([phone.add.mock.calls, onClose.mock.calls.length > 0]).toEqual([[], true]);
    expect(counted).not.toHaveBeenCalled();
  });

  it('is gone when they went somewhere else meanwhile, also after they come back', async () => {
    const { now } = await open([clip('a')]);
    await agree();
    const answer = Promise.withResolvers<'wifi'>();
    phone.choose.mockReturnValueOnce(answer.promise);
    await tap('Post');
    phone.focused = false;
    await now();
    phone.focused = true;
    await now();
    await act(async () => answer.resolve('wifi'));
    expect([phone.add.mock.calls, onward()]).toEqual([[], 'Post']);
    expect(counted).not.toHaveBeenCalled();
  });
});

describe('after a yes', () => {
  it('hands over all of them in one call, and closes', async () => {
    await open(THREE);
    await agree();
    await tap('Post 3');
    expect([phone.add.mock.calls.length, ids(), batch().left]).toEqual([1, ['a', 'b', 'f'], []]);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('shows one that the question could not name as failed, instead of dropping it', async () => {
    await open(THREE);
    await agree();
    phone.asksAgain = async (uuids) => uuids.map((uuid) => ({ audience: 'public', isGone: uuid === 'log-b' }));
    await tap('Post 3');
    expect(phone.choose.mock.lastCall?.[0].title).toBe('Post 2 videos?');
    expect([phone.add.mock.calls.length, ids()]).toEqual([1, ['a', 'f']]);
    expect(batch().left).toEqual([
      {
        id: 'b',
        words: 'Its log or your privacy settings changed. Check this video again.',
        canTryAgain: false,
      },
    ]);
  });
});
