import { expect, it, vi } from 'vitest';
import { followNoticePermission } from '../notice-permission';

const settle = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

it('reads at the start and each time the app comes or goes, and the latest look counts', async () => {
  const answers: ((isAllowed: boolean) => void)[] = [];
  let change = () => {};
  const stop = vi.fn();
  const permission = followNoticePermission(
    () => new Promise((resolve) => void answers.push(resolve)),
    (listener) => {
      change = listener;
      return stop;
    },
  );
  expect(permission.isAllowed()).toBe(false);
  answers[0]?.(true);
  await settle();
  expect(permission.isAllowed()).toBe(true);
  change();
  change();
  // Until the phone answers, what it said last.
  expect(permission.isAllowed()).toBe(true);
  answers[2]?.(false);
  answers[1]?.(true);
  await settle();
  expect(permission.isAllowed()).toBe(false);
  permission.stop();
  expect(stop).toHaveBeenCalledOnce();
});
