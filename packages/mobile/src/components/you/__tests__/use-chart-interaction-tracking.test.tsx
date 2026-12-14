// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../../../lib/analytics', () => ({ track: analytics.track }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));

import { useBarSelection } from '../use-bar-selection';
import { ChartOwnerContext, useChartInteractionTracking } from '../use-chart-interaction-tracking';
import { trackProfileTabSwitch } from '../track-profile-tab-switch';

beforeEach(() => analytics.track.mockClear());

describe('useChartInteractionTracking', () => {
  it('fires once per action per mount and carries chart and own', () => {
    const { result } = renderHook(() => useChartInteractionTracking('v_points'));
    act(() => {
      result.current('tap');
      result.current('tap');
      result.current('zoom');
      result.current('zoom');
    });
    expect(analytics.track).toHaveBeenCalledTimes(2);
    expect(analytics.track).toHaveBeenCalledWith('Profile Chart Interacted', {
      chart: 'v_points',
      action: 'tap',
      own: true,
    });
    expect(analytics.track).toHaveBeenCalledWith('Profile Chart Interacted', {
      chart: 'v_points',
      action: 'zoom',
      own: true,
    });
  });

  it('reports own=false from the provider', () => {
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(ChartOwnerContext.Provider, { value: false }, children);
    const { result } = renderHook(() => useChartInteractionTracking('calendar'), { wrapper });
    act(() => result.current('tap'));
    expect(analytics.track).toHaveBeenCalledWith('Profile Chart Interacted', {
      chart: 'calendar',
      action: 'tap',
      own: false,
    });
  });

  it('tracks nothing without a chart id', () => {
    const { result } = renderHook(() => useChartInteractionTracking(undefined));
    act(() => result.current('tap'));
    expect(analytics.track).not.toHaveBeenCalled();
  });
});

describe('useBarSelection', () => {
  it('selects the bar and tracks the first tap only', () => {
    const { result } = renderHook(() => useBarSelection(true, 'grade_distribution'));
    act(() => result.current.handlePress(2));
    act(() => result.current.handlePress(3));
    expect(result.current.selectedIndex).toBe(3);
    expect(analytics.track).toHaveBeenCalledTimes(1);
  });

  it('ignores taps when the chart is not interactive', () => {
    const { result } = renderHook(() => useBarSelection(false, 'grade_distribution'));
    act(() => result.current.handlePress(1));
    expect(result.current.selectedIndex).toBeNull();
    expect(analytics.track).not.toHaveBeenCalled();
  });
});

describe('trackProfileTabSwitch', () => {
  it('fires on a real change only', () => {
    trackProfileTabSwitch('progress', 'progress', true);
    expect(analytics.track).not.toHaveBeenCalled();
    trackProfileTabSwitch('progress', 'logbook', false);
    expect(analytics.track).toHaveBeenCalledWith('Profile Tab Switched', { tab: 'logbook', own: false });
  });
});
