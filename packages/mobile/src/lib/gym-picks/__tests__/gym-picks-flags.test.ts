// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const flags = vi.hoisted(() => ({ values: {} as Record<string, boolean | undefined> }));

vi.mock('../../../providers/feature-flag-context', () => ({
  useFeatureFlag: (key: string) => flags.values[key],
}));

import { useGymPicksEditorOpen } from '../gym-picks-flags';

describe('useGymPicksEditorOpen', () => {
  beforeEach(() => {
    flags.values = {};
  });

  it('opens the editor only with authoring on and the shelf not killed', () => {
    flags.values = { 'gym-picks': true };
    expect(renderHook(() => useGymPicksEditorOpen()).result.current).toBe(true);
  });

  it.each<[string, Record<string, boolean | undefined>]>([
    ['authoring is off', { 'gym-picks': false }],
    ['authoring has not resolved', {}],
    ['the shelf is killed', { 'gym-picks': true, 'gym-picks-kill': true }],
  ])('stays shut when %s', (_label, values) => {
    flags.values = values;
    expect(renderHook(() => useGymPicksEditorOpen()).result.current).toBe(false);
  });
});
