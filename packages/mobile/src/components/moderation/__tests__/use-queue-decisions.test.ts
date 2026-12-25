// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useQueueDecisions } from '../use-queue-decisions';

/** A decision that is on its way until the test answers it. */
function pending() {
  let answer = (_trouble: string | null) => {};
  const work = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
  return { work, answer: (trouble: string | null) => act(async () => answer(trouble)) };
}

afterEach(cleanup);

it('takes one decision at a time for a card, and goes on with the others', async () => {
  const { result } = renderHook(useQueueDecisions);
  const [first, second, other] = [pending(), pending(), pending()];
  const after = vi.fn();
  act(() => {
    // Two taps before the card is drawn again.
    void result.current.run('one', first.work, after);
    void result.current.run('one', second.work, after);
    void result.current.run('two', other.work, after);
  });
  expect([first, second, other].map(({ work }) => work.mock.calls.length)).toEqual([1, 0, 1]);
  expect([...result.current.states]).toEqual([
    ['one', 'working'],
    ['two', 'working'],
  ]);
  await first.answer('failed');
  await other.answer(null);
  expect(after.mock.calls).toEqual([['failed'], [null]]);
  expect([...result.current.states]).toEqual([
    ['one', 'failed'],
    ['two', 'idle'],
  ]);
  act(() => void result.current.run('one', second.work, after));
  expect(second.work).toHaveBeenCalledTimes(1);
});

it('says nothing on the card about a trouble of the queue’s own, nor about a last try that is over', async () => {
  const { result } = renderHook(useQueueDecisions);
  const { work, answer } = pending();
  const after = vi.fn();
  act(() => void result.current.run('one', work, after));
  await answer('gone');
  expect([result.current.states.get('one'), after.mock.calls]).toEqual(['idle', [['gone']]]);
  act(() => void result.current.run('one', work, after));
  await answer('changed');
  expect(result.current.states.get('one')).toBe('changed');
  act(() => result.current.forget('one'));
  expect(result.current.states.get('one')).toBe('idle');
});

it('says nothing more once the page is closed', async () => {
  const { result, unmount } = renderHook(useQueueDecisions);
  const { work, answer } = pending();
  const after = vi.fn();
  act(() => void result.current.run('one', work, after));
  unmount();
  await answer('failed');
  expect(after).not.toHaveBeenCalled();
});
