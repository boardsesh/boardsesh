// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { LayoutChangeEvent } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useHighlightMenuSize } from '../use-highlight-menu-size';

const layout = vi.hoisted(() => ({ bottom: 34, medium: 375, large: 691 }));
vi.mock('../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => layout.bottom }));
vi.mock('../../sheet-snap-points', () => ({ MEDIUM_LARGE_SNAP_POINTS: ['50%', '90%'] }));
vi.mock('../../SheetTopBar', () => ({ SHEET_TOP_BAR_HEIGHT: 56 }));
vi.mock('../../use-sheet-column-style', () => ({
  SHEET_TOP_CHROME_PT: 20,
  useSheetColumnStyle: (_points: unknown, options?: { activeIndex: number }) => ({
    height: options?.activeIndex === 1 ? layout.large : layout.medium,
  }),
}));

function menu(height: number) {
  return { nativeEvent: { layout: { height } } } as LayoutChangeEvent;
}

afterEach(cleanup);

describe('opening the share menu', () => {
  it('grows past medium when Instagram rows arrive and clears the home indicator', () => {
    const { result } = renderHook(useHighlightMenuSize);
    act(() => result.current.onMenuLayout(menu(241)));
    expect(result.current.snapPoints).toEqual(['50%', '90%']);
    act(() => result.current.onMenuLayout(menu(343.4)));
    expect(result.current.snapPoints).toEqual([454, '90%']);
    act(() => result.current.onMenuLayout(menu(241)));
    expect(result.current.snapPoints).toEqual(['50%', '90%']);
  });

  it('keeps the scrollable menu below the editor detent at large text sizes', () => {
    const { result } = renderHook(useHighlightMenuSize);
    act(() => result.current.onMenuLayout(menu(900)));
    expect(result.current.snapPoints).toEqual([710, '90%']);
  });
});
