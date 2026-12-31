// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  agree,
  archive,
  barTitle,
  batch,
  clip,
  onClose,
  onward,
  open,
  page,
  phone,
  result,
  step,
  tap,
  trim,
} from './post-several-harness';
import { native } from './fake-native';

const FILED = { checkFinishBeforePost: true } as const;
const THREE = [clip('a'), clip('b', FILED), clip('f', FILED)];
const ids = () => batch().selected.map(({ attempt }) => attempt.id);
const asks = () => screen.queryByRole('button', { name: 'cancel, after a question' }) !== null;
const line = () => screen.queryByTestId('last-attempt')?.firstElementChild?.textContent ?? null;

describe('leaving out the last look', () => {
  it.each(['Leave this one out', 'It was an attempt'])('%s goes to the details, not back', async (way) => {
    await open(THREE);
    await tap('Next');
    await tap('It’s my send');
    expect(step()).toBe('3 of 3');
    await tap(way);
    expect([page(), barTitle()]).toEqual([null, '2 sends']);
    await tap('Post 2');
    expect(ids()).toEqual(['a', 'b']);
  });

  it('first goes to one that has no yes any more', async () => {
    const { now } = await open(THREE);
    await tap('Next');
    await tap('It’s my send');
    await now([clip('a', { endMs: 7500 }), clip('b', FILED), clip('f', FILED)]);
    await tap('Leave this one out');
    expect(page()).toBe('Mountain a');
  });

  it('closes when nothing is left', async () => {
    await open([clip('a', FILED), clip('b', FILED)]);
    await tap('Leave this one out');
    expect(onClose).not.toHaveBeenCalled();
    await tap('It was an attempt');
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('the way back between looks', () => {
  it('is in the bar from the second one on, and keeps the yes', async () => {
    await open(THREE);
    expect(phone.leading).toBe('close');
    await tap('Next');
    expect(phone.leading).toBe('back');
    await tap('back');
    expect([page(), phone.leading, phone.approved]).toEqual(['Mountain a', 'close', true]);
  });

  it('asks before closing throws a yes away, also from the page with Post', async () => {
    await open([clip('a', FILED), clip('b')]);
    expect(asks()).toBe(false);
    await tap('It’s my send');
    await tap('back');
    expect(asks()).toBe(true);
    // Back on the first page, taking their yes away again leaves nothing to lose.
    await tap('Leave this one out');
    expect([page(), asks()]).toEqual(['Mountain b', false]);
  });
});

describe('It was an attempt', () => {
  it('says so on the next page, and has a way back that brings the page back', async () => {
    const undo = vi.fn(async () => {
      phone.clips = THREE;
      return true;
    });
    phone.callAttempt.mockResolvedValueOnce(undo);
    const { now } = await open(THREE);
    await tap('Next');
    await tap('trim it');
    await tap('It was an attempt');
    expect(phone.callAttempt).toHaveBeenCalledExactlyOnceWith(archive, 'b');
    await now([clip('a'), clip('b', { outcome: 'try' }), clip('f', FILED)]);
    expect([page(), line()]).toEqual(['Mountain f', 'Last answer: Attempt']);
    await tap('Undo last answer');
    await now(THREE);
    expect([page(), step(), onward(), line()]).toEqual(['Mountain b', '2 of 3', 'It’s my send', null]);
    expect(undo).toHaveBeenCalledOnce();
    expect(trim()).toBe('1000-11000');
  });

  it('keeps what they changed on the page that Undo leaves, and asks before that is lost', async () => {
    const { now } = await open(THREE);
    await tap('Next');
    await tap('It was an attempt');
    await now([clip('a'), clip('b', { outcome: 'try' }), clip('f', FILED)]);
    await tap('trim it');
    await tap('Undo last answer');
    await now(THREE);
    expect([page(), asks()]).toEqual(['Mountain b', true]);
    await tap('It’s my send');
    expect([page(), trim()]).toEqual(['Mountain f', '2000-10000']);
  });

  it('is gone after the next answer', async () => {
    await open(THREE);
    await tap('Next');
    await tap('It was an attempt');
    expect(line()).toBe('Last answer: Attempt');
    await tap('It’s my send');
    expect([barTitle(), line()]).toEqual(['2 sends', null]);
  });

  it('says it on the page with Post when that comes next', async () => {
    const { now } = await open([clip('a'), clip('b', FILED)]);
    await tap('Next');
    await tap('It was an attempt');
    await now([clip('a'), clip('b', { outcome: 'try' })]);
    expect([barTitle(), line()]).toEqual(['1 send', 'Last answer: Attempt']);
    await tap('Undo last answer');
    await now([clip('a'), clip('b', FILED)]);
    expect([page(), onward()]).toEqual(['Mountain b', 'It’s my send']);
    await agree();
    await tap('Post 2');
    expect(ids()).toEqual(['a', 'b']);
  });

  it('says when it can’t be taken back any more', async () => {
    phone.callAttempt.mockResolvedValueOnce(async () => false);
    await open(THREE);
    await tap('Next');
    await tap('It was an attempt');
    await tap('Undo last answer');
    expect([page(), screen.getByRole('alert').textContent]).toEqual([
      'Mountain f',
      'Couldn’t save every change. Check your videos and try again.',
    ]);
  });
});

describe('Post on the page about all of them', () => {
  beforeEach(() => {
    native.isGuarded = true;
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('does nothing until that page was up for a moment', async () => {
    await open([clip('a')]);
    await tap('Next');
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await tap('Post');
    expect([phone.choose.mock.calls, result()]).toEqual([[], expect.stringContaining('Mountain a')]);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(phone.choose).toHaveBeenCalledOnce();
  });
});
