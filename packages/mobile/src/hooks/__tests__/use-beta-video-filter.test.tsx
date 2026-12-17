// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_FILTERS } from '../../lib/climb-filter-types';
import { useBetaVideoFilter } from '../use-beta-video-filter';

describe('beta filter selection', () => {
  it('reads legacy state and writes a single canonical choice with a stable handler', () => {
    const patchFilters = vi.fn();
    const { result, rerender } = renderHook((filters) => useBetaVideoFilter(filters, patchFilters), {
      initialProps: { ...DEFAULT_FILTERS, onlyWithBetaVideos: true },
    });
    expect(result.current[0]).toBe('with_beta');
    const onChange = result.current[1];
    act(() => onChange('without_beta'));
    expect(patchFilters).toHaveBeenLastCalledWith({ betaVideoFilter: 'without_beta', onlyWithBetaVideos: undefined });
    rerender({ ...DEFAULT_FILTERS, onlyWithBetaVideos: false });
    expect(result.current[0]).toBe('any');
    expect(result.current[1]).toBe(onChange);
    act(() => onChange('any'));
    expect(patchFilters).toHaveBeenLastCalledWith({ betaVideoFilter: undefined, onlyWithBetaVideos: undefined });
  });
});
