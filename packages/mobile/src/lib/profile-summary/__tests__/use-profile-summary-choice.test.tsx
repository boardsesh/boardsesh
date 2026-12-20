// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const flags = vi.hoisted(() => ({ enabled: false, fresh: false, overrides: {} as Record<string, boolean | string> }));
vi.mock('../../feature-flag-overrides', () => ({
  useFeatureFlagOverrides: () => ({ overrides: flags.overrides }),
}));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useProfileSummaryEnabled: () => flags.enabled,
  useFeatureFlagsFresh: () => flags.fresh,
}));

import {
  clearRememberedProfileSummary,
  readRememberedProfileSummary,
  rememberProfileSummary,
  resetProfileSummaryChoiceForTests,
} from '../choice-store';
import { useProfileSummaryChoice } from '../use-profile-summary-choice';

// MMKV's shape, in memory: the kept value survives between renders like it does between launches.
function memoryStorage() {
  const values = new Map<string, boolean>();
  return {
    getBoolean: (key: string) => values.get(key),
    set: (key: string, value: boolean | string | number | ArrayBuffer) => {
      values.set(key, value === true);
    },
    remove: (key: string) => values.delete(key),
  };
}

beforeEach(() => {
  resetProfileSummaryChoiceForTests(memoryStorage());
  flags.enabled = false;
  flags.fresh = false;
  flags.overrides = {};
});

afterEach(() => {
  clearRememberedProfileSummary();
});

describe('useProfileSummaryChoice', () => {
  it('draws the old tabs on a first launch with nothing kept, exactly as before', () => {
    const { result } = renderHook(() => useProfileSummaryChoice());
    expect(result.current).toBe(false);
  });

  it('draws the one-scroll Profile it drew last until this launch answers', () => {
    rememberProfileSummary(true);
    const { result } = renderHook(() => useProfileSummaryChoice());
    expect(result.current).toBe(true);
  });

  it('follows a fresh answer and keeps it for the next launch', () => {
    rememberProfileSummary(true);
    const { result, rerender } = renderHook(() => useProfileSummaryChoice());
    flags.fresh = true;
    flags.enabled = false;
    rerender();
    expect(result.current).toBe(false);
    expect(readRememberedProfileSummary()).toBe(false);

    flags.enabled = true;
    rerender();
    expect(result.current).toBe(true);
    expect(readRememberedProfileSummary()).toBe(true);
  });

  // A timeout or a re-emitted cached bag is not a new answer: offline keeps the Profile it had.
  it('keeps nothing from a stale bag', () => {
    flags.enabled = true;
    renderHook(() => useProfileSummaryChoice());
    expect(readRememberedProfileSummary()).toBe(false);
  });

  // The provider already merges the switch into the flag, so `enabled` is the tester's answer.
  it("follows a tester's own switch over the kept value, and keeps nothing from it", () => {
    rememberProfileSummary(true);
    flags.overrides = { 'profile-summary': false };
    const { result, rerender } = renderHook(() => useProfileSummaryChoice());
    expect(result.current).toBe(false);

    flags.fresh = true;
    rerender();
    expect(result.current).toBe(false);
    expect(readRememberedProfileSummary()).toBe(true);
  });

  it('forgets the kept value at an account boundary', () => {
    rememberProfileSummary(true);
    clearRememberedProfileSummary();
    const { result } = renderHook(() => useProfileSummaryChoice());
    expect(result.current).toBe(false);
  });

  it('follows the live flag alone without native storage', () => {
    resetProfileSummaryChoiceForTests(null);
    rememberProfileSummary(true);
    expect(readRememberedProfileSummary()).toBe(false);
    flags.enabled = true;
    const { result } = renderHook(() => useProfileSummaryChoice());
    expect(result.current).toBe(true);
  });
});
