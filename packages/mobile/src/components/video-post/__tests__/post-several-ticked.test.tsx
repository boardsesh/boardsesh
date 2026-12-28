// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Attempt } from '../../../lib/attempts/types';
import {
  barTitle,
  batch,
  clip,
  look,
  onClose,
  onward,
  open,
  page,
  phone,
  question,
  result,
  step,
  tap,
} from './post-several-harness';
import { NAMED_BOARD } from '../../../dev/fixtures/videos';
import { native, pressBack } from './fake-native';

/** A send with the log it was filed under. */
const send = (id: string, patch: Partial<Attempt> = {}) => clip(id, { tickUuid: `log-${id}`, ...patch });
const SIDEWAYS = { width: 1920, height: 1080 };
const ids = (call = 0) => batch(call).selected.map(({ attempt }) => attempt.id);

beforeEach(() => {
  phone.known = ['a', 'b', 'f'];
  Object.assign(phone.audiences, { 'log-f': 'public' });
});

describe('ticked sends that need no look', () => {
  it.each(['wifi', 'now'] as const)('asks once and queues all three with %s', async (choice) => {
    phone.choose.mockResolvedValueOnce(choice);
    await open([send('a'), send('b'), send('f')]);
    expect(phone.choose).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Post 3 videos?' }));
    expect(phone.choose.mock.lastCall?.[0].message).toContain('Everyone can watch');
    expect([page(), ids()]).toEqual([null, ['a', 'b', 'f']]);
    expect(batch().waits).toEqual(Array(3).fill(choice === 'wifi'));
    expect(batch().selected.map(({ log }) => log.uuid)).toEqual(['log-a', 'log-b', 'log-f']);
  });

  it('is the same for one', async () => {
    await open([send('a')]);
    expect([page(), phone.choose.mock.calls.length, ids()]).toEqual([null, 1, ['a']]);
  });

  it('posts the newest take of a climb', async () => {
    await open([send('a'), send('c', { climbUuid: 'a', tickUuid: 'log-a', recordedAt: 2 }), send('b')]);
    expect(ids()).toEqual(['c', 'b']);
  });

  it('asks for the rules first, once', async () => {
    phone.accepted = false;
    await open([send('a'), send('b')]);
    expect([phone.ask.mock.calls.length, phone.choose.mock.calls.length, page()]).toEqual([1, 0, null]);
  });

  it('are checked four at a time, however many there are', async () => {
    const many = Array.from({ length: 20 }, (_, index) => send(`m${index}`));
    phone.known = many.map(({ id }) => id);
    phone.loading = [...phone.known];
    Object.assign(phone.audiences, Object.fromEntries(many.map(({ id }) => [`log-${id}`, 'public'])));
    const { now } = await open(many);
    expect([...phone.lookedUp]).toEqual(['m0', 'm1', 'm2', 'm3']);
    expect(phone.choose).not.toHaveBeenCalled();
    // One that takes longer keeps none of the others waiting.
    phone.loading = ['m0'];
    await now();
    expect([...phone.lookedUp]).toEqual(['m0']);
    phone.loading = [];
    await now();
    expect([phone.mostAtOnce, ids().length]).toEqual([4, 20]);
  });

  it('post nothing when they leave while the check goes on', async () => {
    phone.loading = ['a'];
    await open([send('a'), send('b')]);
    await tap('cancel');
    expect(onClose).toHaveBeenCalledOnce();
    cleanup();
    await act(async () => {});
    expect([phone.choose.mock.calls, phone.add.mock.calls]).toEqual([[], []]);
  });

  it('are a list after a no, which asks nothing by itself, names the board and opens their pages', async () => {
    phone.choose.mockResolvedValueOnce('cancel');
    phone.board = NAMED_BOARD;
    await open([send('a'), send('b')]);
    expect([phone.choose.mock.calls.length, phone.add.mock.calls]).toEqual([1, []]);
    expect([barTitle(), page()]).toEqual(['2 left to post', null]);
    expect(result()).toContain('Everyone can watch · Kilter Fullride · Blochaus');
    await tap(/^Mountain b,/);
    expect([page(), look()]).toEqual(['Mountain b', null]);
    await tap('back');
    expect(barTitle()).toBe('2 left to post');
    await tap('Post 2');
    expect(ids()).toEqual(['a', 'b']);
  });

  it('never have an empty name, in the question or in the list, and get the real one once it is found', async () => {
    phone.choose.mockResolvedValueOnce('cancel');
    phone.board = NAMED_BOARD;
    const { now } = await open([send('a', { climbName: '' }), send('b')]);
    expect(phone.choose.mock.lastCall?.[0].message).toContain('Everyone can watch: Unknown Climb (Kilter Fullride');
    expect(result()).toContain('Unknown ClimbEveryone can watch');
    await now([send('a'), send('b')]);
    expect(result()).not.toContain('Unknown Climb');
    expect((await question('Post 2'))?.join()).toContain('Mountain a (Kilter Fullride');
  });

  it('leave without a question after a no', async () => {
    phone.choose.mockResolvedValueOnce('cancel');
    await open([send('a'), send('b')]);
    await tap('close');
    expect([phone.choose.mock.calls.length, onClose.mock.calls.length]).toEqual([1, 1]);
    expect(phone.confirm).not.toHaveBeenCalled();
  });
});

describe('other selected takes from Your videos', () => {
  it('can replace an approved take after cancelling the posting question', async () => {
    phone.choose.mockResolvedValueOnce('cancel');
    const older = send('old', { climbUuid: 'a', tickUuid: 'log-a', recordedAt: 0 });
    await open([send('a'), older], ['old']);
    await tap(/^Mountain a,/);
    await tap('Leave this one out');
    expect(phone.choose).toHaveBeenCalledOnce();
    expect(phone.add).not.toHaveBeenCalled();
    await tap('Post');
    expect(ids()).toEqual(['old']);
  });

  it('keeps the climb on its original page without a second approval', async () => {
    const older = send('old', { climbUuid: 'a', tickUuid: 'log-a', recordedAt: 0 });
    const check = { checkFinishBeforePost: true } as const;
    await open([send('a', check), send('b', check), older], ['old']);
    await tap('Leave this one out');
    expect([step(), onward()]).toEqual(['1 of 2', 'Next']);
    await tap('Next');
    expect([page(), step(), onward()]).toEqual(['Mountain b', '2 of 2', 'Post 2']);
    await tap('Post 2');
    expect(ids()).toEqual(['b', 'old']);
  });

  it('requires a review if the newest take disappeared before opening', async () => {
    await open([send('a')], ['a']);
    expect(page()).toBe('Mountain a');
    expect(phone.choose).not.toHaveBeenCalled();
    expect(phone.add).not.toHaveBeenCalled();
    await tap('Post');
    expect(ids()).toEqual(['a']);
  });

  it('shows the next newest take of that climb and waits for approval', async () => {
    const same = { climbUuid: 'a', tickUuid: 'log-a', climbName: 'Mountain a' };
    const disputed = send('b', { ...same, recordedAt: 3, checkFinishBeforePost: true });
    const middle = send('mid', { ...same, recordedAt: 2 });
    await open([disputed, send('f'), send('a'), middle], ['a', 'mid']);
    expect(look()).toBe('Check this is your send.');
    await tap('Leave this one out');
    expect([page(), look()]).toEqual(['Mountain a', null]);
    expect(phone.choose).not.toHaveBeenCalled();
    expect(phone.add).not.toHaveBeenCalled();
    await tap('Post 2');
    expect(ids()).toEqual(['f', 'mid']);
  });
});

describe('ticked sends of which some need a look', () => {
  it('keeps the finish reminder when an earlier take replaces the newest one', async () => {
    const earlier = send('a', { checkFinishBeforePost: true });
    const newest = send('b', { ...SIDEWAYS, climbUuid: 'a', tickUuid: 'log-a', recordedAt: 2 });
    await open([earlier, newest]);
    expect(look()).toBe('Needs a crop.');
    await tap('Leave this one out');
    expect(look()).toBe('Check this is your send.');
    expect(phone.add).not.toHaveBeenCalled();
  });

  it('shows just the disputed send and can leave it out before confirming the rest', async () => {
    await open([send('a'), send('b', { checkFinishBeforePost: true }), send('f')]);
    expect([page(), look()]).toEqual(['Mountain b', 'Check this is your send.']);
    expect(phone.add).not.toHaveBeenCalled();
    await tap('Leave this one out');
    expect(ids()).toEqual(['a', 'f']);
  });

  it('names the board of each in the question, also of one without a page', async () => {
    phone.board = NAMED_BOARD;
    await open([send('a'), send('b', SIDEWAYS)]);
    await tap('Post 2');
    expect(phone.choose.mock.lastCall?.[0].message).toContain(
      'Everyone can watch: Mountain a (Kilter Fullride · Blochaus), Mountain b (Kilter Fullride · Blochaus)',
    );
  });

  it('has a page for one that an edit in Photos put back to all of it, until they say yes there', async () => {
    await open([send('a'), send('b', { isResetByEdit: true })]);
    expect([page(), look()]).toEqual(['Mountain b', 'Changed in Photos. Check it.']);
    expect(phone.sawEdit).not.toHaveBeenCalled();
    await tap('Post 2');
    expect(phone.sawEdit).toHaveBeenCalledExactlyOnceWith('b');
    expect(ids()).toEqual(['a', 'b']);
  });

  it('has a page for only those, and then one question about all of them', async () => {
    await open([send('a'), send('b', SIDEWAYS), send('f', { endMs: 71_000, durationMs: 80_000 })]);
    expect([page(), step(), onward(), look()]).toEqual(['Mountain b', '1 of 2', 'Next', 'Needs a crop.']);
    await tap('Next');
    expect([page(), step(), onward()]).toEqual(['Mountain f', '2 of 2', 'Post 3']);
    expect([look(), phone.choose.mock.calls]).toEqual(['Over 60 seconds. Pick the part.', []]);
    await tap('Post 3');
    expect(phone.choose.mock.lastCall?.[0].title).toBe('Post 3 videos?');
    expect(ids()).toEqual(['a', 'b', 'f']);
  });

  it('never posts on a log it guessed', async () => {
    phone.known = ['a', 'f'];
    await open([send('a'), send('b'), send('f', { tickUuid: 'log-of-old' })]);
    expect([page(), step()]).toEqual(['Mountain b', '1 of 2']);
    expect(look()).toBe('We couldn’t check its log and board. Take a look.');
    await tap('Next');
    expect([page(), look()]).toEqual(['Mountain f', 'No matching log. Check where it goes.']);
    expect(phone.add).not.toHaveBeenCalled();
  });

  it('has a page for one whose log has no name yet', async () => {
    phone.nameless = ['a'];
    await open([send('a'), send('b')]);
    expect([page(), step(), phone.choose.mock.calls]).toEqual(['Mountain a', '1 of 1', []]);
  });

  it('goes on with the rest when the one with a page is left out', async () => {
    await open([send('a'), send('b', SIDEWAYS)]);
    await tap('Leave this one out');
    expect(phone.choose.mock.lastCall?.[0].title).toBe('Post 1 video?');
    expect(ids()).toEqual(['a']);
  });
});

describe('leaving several sends', () => {
  const PAGES = [send('a', SIDEWAYS), send('b', SIDEWAYS), send('f', SIDEWAYS)];
  const asks = () => screen.queryByRole('button', { name: 'cancel, after a question' }) !== null;

  it('asks nothing after pages that were only looked at', async () => {
    await open(PAGES);
    await tap('Next');
    expect(asks()).toBe(false);
    await tap('Next');
    expect(asks()).toBe(false);
  });

  it.each(['trim', 'log'])('asks after a %s that was changed on an earlier page', async (what) => {
    phone.relogged = what === 'log' ? ['a'] : [];
    await open(PAGES);
    if (what === 'trim') {
      await tap('trim it');
    }
    await tap('Next');
    expect(asks()).toBe(true);
  });

  it('asks nothing any more once the changed one is left out', async () => {
    await open(PAGES);
    await tap('trim it');
    await tap('Next');
    await tap('back');
    await tap('Leave this one out');
    expect([page(), asks()]).toEqual(['Mountain b', false]);
  });

  it('asks from the list too, when one was changed on its page', async () => {
    native.os = 'android';
    phone.choose.mockResolvedValueOnce('cancel');
    await open([send('a'), send('b')]);
    await tap(/^Mountain a,/);
    await tap('trim it');
    await tap('back');
    // It has no yes any more, and it is still there to post.
    expect([barTitle(), result()]).toEqual(['2 left to post', expect.stringContaining('Not posted yet')]);
    phone.confirm.mockResolvedValueOnce(false);
    await act(async () => pressBack());
    expect(onClose).not.toHaveBeenCalled();
    await tap('Post 2');
    expect([page(), phone.add.mock.calls]).toEqual(['Mountain a', []]);
    await tap('Post 2');
    expect(ids()).toEqual(['a', 'b']);
  });
});
