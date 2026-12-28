// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage in tests');
  },
}));

import { gymPicksLivePromptKey, resetGymPicksLivePromptForTests } from '../../../lib/gym-picks/gym-picks-live-prompt';
import { useFirstPickLivePrompt } from '../use-first-pick-live-prompt';

const ONE = ['intro'];
const TWO = ['intro', 'warmup'];

function memoryStorage() {
  const values = new Map<string, boolean>();
  return {
    values,
    getBoolean: (key: string) => values.get(key),
    set: (key: string, value: boolean | string | number | ArrayBuffer) => {
      values.set(key, value === true);
    },
  };
}

function setup({ rowCount = 0, shareable = true } = {}) {
  return renderHook(
    (props: { rowCount: number; shareable: boolean }) => useFirstPickLivePrompt({ gymUuid: 'gym-1', ...props }),
    {
      initialProps: { rowCount, shareable },
    },
  );
}

describe('the "Your picks are live" card', () => {
  let storage: ReturnType<typeof memoryStorage>;
  const claimed = () => storage.values.get(gymPicksLivePromptKey('gym-1')) === true;

  beforeEach(() => {
    storage = memoryStorage();
    resetGymPicksLivePromptForTests(storage);
  });

  afterEach(() => {
    resetGymPicksLivePromptForTests(undefined);
  });

  it('shows after the first pick on an empty gym saves', () => {
    const hook = setup();
    act(() => hook.result.current.noteAdd(0));
    hook.rerender({ rowCount: 1, shareable: true });
    expect(hook.result.current.visible).toBe(false);
    act(() => hook.result.current.onSaved(ONE));
    expect(hook.result.current.visible).toBe(true);
    expect(claimed()).toBe(true);
  });

  it('shows when only a later save in the queue reports back', () => {
    const hook = setup();
    act(() => {
      hook.result.current.noteAdd(0);
      hook.result.current.noteAdd(1);
    });
    hook.rerender({ rowCount: 2, shareable: true });
    act(() => hook.result.current.onSaved(TWO));
    expect(hook.result.current.visible).toBe(true);
  });

  it('stays away for adds to a list with picks, reorders and removes', () => {
    const hook = setup({ rowCount: 2 });
    act(() => hook.result.current.noteAdd(2));
    act(() => hook.result.current.onSaved([...TWO, 'spray']));
    act(() => hook.result.current.onSaved(['warmup', 'intro']));
    act(() => hook.result.current.onSaved(ONE));
    expect(hook.result.current.visible).toBe(false);
    expect(claimed()).toBe(false);
  });

  it('shows nothing and keeps the claim when the save fails', () => {
    const hook = setup();
    act(() => hook.result.current.noteAdd(0));
    // A failed save never reports back; the list rolls back to empty.
    hook.rerender({ rowCount: 0, shareable: true });
    expect(hook.result.current.visible).toBe(false);
    expect(claimed()).toBe(false);
  });

  it('shows nothing and keeps the claim for a gym nobody else can open', () => {
    const hook = setup({ shareable: false });
    act(() => hook.result.current.noteAdd(0));
    hook.rerender({ rowCount: 1, shareable: false });
    act(() => hook.result.current.onSaved(ONE));
    expect(hook.result.current.visible).toBe(false);
    expect(claimed()).toBe(false);
  });

  it('never comes back after a close, a remove and a re-add', () => {
    const hook = setup();
    act(() => hook.result.current.noteAdd(0));
    hook.rerender({ rowCount: 1, shareable: true });
    act(() => hook.result.current.onSaved(ONE));
    act(() => hook.result.current.close());
    hook.rerender({ rowCount: 0, shareable: true });
    act(() => hook.result.current.noteAdd(0));
    hook.rerender({ rowCount: 1, shareable: true });
    act(() => hook.result.current.onSaved(ONE));
    expect(hook.result.current.visible).toBe(false);
  });

  it('closes when the list empties and does not reappear on the next pick', () => {
    const hook = setup();
    act(() => hook.result.current.noteAdd(0));
    hook.rerender({ rowCount: 1, shareable: true });
    act(() => hook.result.current.onSaved(ONE));
    hook.rerender({ rowCount: 0, shareable: true });
    expect(hook.result.current.visible).toBe(false);
    hook.rerender({ rowCount: 1, shareable: true });
    expect(hook.result.current.visible).toBe(false);
  });
});
