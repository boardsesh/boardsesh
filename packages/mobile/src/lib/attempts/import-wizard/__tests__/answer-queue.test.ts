import { expect, it, vi } from 'vitest';
import { newPass } from '../../check-questions/queue';
import type { CheckPass } from '../../check-questions/types';
import { additionOf, createAnswerQueue } from '../answer-queue';

const skip = (id: string) => (pass: CheckPass) => ({ ...pass, skipped: new Set([...pass.skipped, id]) });
function slowWrite() {
  let ok = () => {};
  let fail = (_why: Error) => {};
  const write = vi.fn(
    (_pass: CheckPass) =>
      new Promise<void>((resolve, reject) => {
        ok = resolve;
        fail = reject;
      }),
  );
  return { write, ok: () => ok(), fail: () => fail(new Error('full')) };
}
const tick = () => new Promise((resolve) => setTimeout(resolve));

it('writes one at a time, and is ahead of what landed', async () => {
  const send = vi.fn();
  const answers = createAnswerQueue(newPass, send);
  const [one, two] = [slowWrite(), slowWrite()];
  void answers.give({ change: skip('a'), write: one.write });
  void answers.give({ change: skip('b'), write: two.write });
  expect(answers.pass().skipped).toEqual(new Set(['a', 'b']));
  expect(answers.isBusy()).toBe(true);
  expect(two.write).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  one.ok();
  await tick();
  expect(send.mock.lastCall![0].skipped).toEqual(new Set(['a']));
  expect(two.write).toHaveBeenCalledOnce();
  two.ok();
  await tick();
  expect(send.mock.lastCall![0].skipped).toEqual(new Set(['a', 'b']));
  expect(answers.landed()).toBe(answers.pass());
  expect(answers.isBusy()).toBe(false);
});

it('takes back the step that failed, and none of those after it', async () => {
  const send = vi.fn();
  const answers = createAnswerQueue(newPass, send);
  const [one, two] = [slowWrite(), slowWrite()];
  const first = answers.give({ change: skip('a'), write: one.write });
  const second = answers.give({ change: skip('b'), write: two.write });
  one.fail();
  expect(await first).toBe(false);
  expect(answers.pass().skipped).toEqual(new Set(['b']));
  await tick();
  // Never with what failed in it.
  expect(two.write.mock.calls[0][0].skipped).toEqual(new Set(['b']));
  two.ok();
  expect(await second).toBe(true);
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0][0].skipped).toEqual(new Set(['b']));
});

it('goes on after all of it was written, and tells who listens', async () => {
  const send = vi.fn();
  const answers = createAnswerQueue(newPass, send);
  const listener = vi.fn();
  const leave = answers.subscribe(listener);
  await answers.give({ change: skip('a') });
  await answers.give({ change: skip('b') });
  expect(send).toHaveBeenCalledTimes(2);
  expect(listener).toHaveBeenCalled();
  leave();
  listener.mockClear();
  await answers.give({ write: async () => {} });
  expect(listener).not.toHaveBeenCalled();
  // A write that says nothing about the pass.
  expect(send).toHaveBeenCalledTimes(2);
});

it('adds an answer to any pass, and nothing that was there before it', () => {
  const before = { ...skip('old')(newPass), answeredCards: new Map([['card', new Set(['x'])]]) };
  const after: CheckPass = {
    answered: new Map([['b', new Set(['split-video'])]]),
    skipped: before.skipped,
    leftOut: new Set(['c']),
    answeredCards: new Map([['card', new Set(['x', 'b'])]]),
  };
  const other = { ...newPass, answered: new Map([['b', new Set(['which-climb'])]]) };
  expect(additionOf(before, after)(other)).toEqual({
    answered: new Map([['b', new Set(['which-climb', 'split-video'])]]),
    skipped: new Set(),
    leftOut: new Set(['c']),
    answeredCards: new Map([['card', new Set(['b'])]]),
  });
});
