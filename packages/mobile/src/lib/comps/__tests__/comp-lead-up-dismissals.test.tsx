// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const storage = vi.hoisted(() => ({
  stored: undefined as unknown,
  fail: false,
  writes: [] as unknown[],
}));

vi.mock('../../preference-store', () => ({
  getPreference: () => (storage.fail ? Promise.reject(new Error('locked')) : Promise.resolve(storage.stored)),
  setPreference: (_key: string, value: unknown) => {
    storage.writes.push(value);
    return Promise.resolve();
  },
}));

import { resetCompLeadUpDismissals, useCompLeadUpHidden } from '../comp-lead-up-dismissals';

beforeEach(() => {
  storage.stored = undefined;
  storage.fail = false;
  storage.writes = [];
  resetCompLeadUpDismissals();
});

afterEach(() => {
  resetCompLeadUpDismissals();
});

describe('useCompLeadUpHidden', () => {
  it('reads as hidden until storage answers, so a hidden capsule never flashes in', async () => {
    storage.stored = ['comp-1:week'];
    const { result } = renderHook(() => useCompLeadUpHidden('comp-1:today'));
    expect(result.current.hidden).toBe(true);
    await waitFor(() => expect(result.current.hidden).toBe(false));
  });

  it('keeps a Hide to its comp and stage', async () => {
    storage.stored = ['comp-1:week'];
    const week = renderHook(() => useCompLeadUpHidden('comp-1:week'));
    const today = renderHook(() => useCompLeadUpHidden('comp-1:today'));
    await waitFor(() => expect(today.result.current.hidden).toBe(false));
    expect(week.result.current.hidden).toBe(true);
    act(() => today.result.current.hide());
    expect(today.result.current.hidden).toBe(true);
    expect(storage.writes.at(-1)).toEqual(['comp-1:week', 'comp-1:today']);
  });

  it('keeps the newest 20', async () => {
    storage.stored = Array.from({ length: 20 }, (_unused, index) => `comp-${index}:week`);
    const { result } = renderHook(() => useCompLeadUpHidden('comp-new:week'));
    await waitFor(() => expect(result.current.hidden).toBe(false));
    act(() => result.current.hide());
    const written = storage.writes.at(-1) as string[];
    expect(written).toHaveLength(20);
    expect(written[0]).toBe('comp-1:week');
    expect(written.at(-1)).toBe('comp-new:week');
  });

  it('shows the capsule when storage cannot be read', async () => {
    storage.fail = true;
    const { result } = renderHook(() => useCompLeadUpHidden('comp-1:week'));
    await waitFor(() => expect(result.current.hidden).toBe(false));
  });
});
