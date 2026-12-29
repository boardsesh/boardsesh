import { expect, it, vi } from 'vitest';
import { createLaunchFlag } from '../long-tasks-flag';

function phone() {
  const kept = new Map<string, boolean>();
  const read = vi.fn((key: string) => kept.get(key));
  const launch = () =>
    createLaunchFlag(() => ({
      getBoolean: read,
      set: (key, enabled) => void kept.set(key, enabled === true),
      remove: (key) => kept.delete(key),
    }));
  return { launch, read };
}

it('is off until an earlier launch heard yes', () => {
  const { launch } = phone();
  const first = launch();
  first.keepAnswer(true);
  expect(first.isOn()).toBe(false);
  expect(launch().isOn()).toBe(true);
});

it('is read once, so a switch in the middle of a launch waits for the next', () => {
  const { launch, read } = phone();
  launch().keepAnswer(true);
  const flag = launch();
  expect(flag.isOn()).toBe(true);
  read.mockClear();
  expect(flag.isOn()).toBe(true);
  expect(read).not.toHaveBeenCalled();
  flag.keepAnswer(false);
  expect(flag.isOn()).toBe(true);
  expect(launch().isOn()).toBe(false);
});

it("goes by the tester's switch while there is one", () => {
  const { launch } = phone();
  launch().keepOverride(true);
  launch().keepAnswer(false);
  expect(launch().isOn()).toBe(true);
  launch().keepOverride(null);
  expect(launch().isOn()).toBe(false);
});

it('is off without storage', () => {
  const flag = createLaunchFlag(() => {
    throw new Error('no storage');
  });
  flag.keepAnswer(true);
  expect(flag.isOn()).toBe(false);
});
