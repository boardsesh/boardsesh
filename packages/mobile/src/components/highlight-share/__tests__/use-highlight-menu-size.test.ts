// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { LayoutChangeEvent } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useHighlightMenuSize } from '../use-highlight-menu-size';

const platform = vi.hoisted(() => ({ OS: 'ios', Version: '26.5' }));
vi.mock('react-native', () => ({
  Platform: platform,
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ height: 874 }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 60 }) }));
vi.mock('../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => 34 }));
vi.mock('../../SheetTopBar', () => ({ SHEET_TOP_BAR_HEIGHT: 56 }));

function menu(height: number) {
  return { nativeEvent: { layout: { height } } } as LayoutChangeEvent;
}

afterEach(() => {
  cleanup();
  platform.OS = 'ios';
});

describe('opening the share menu', () => {
  it('leaves Android sizing to the native sheet', () => {
    platform.OS = 'android';
    const { result } = renderHook(useHighlightMenuSize);
    act(() => result.current.onMenuLayout(menu(500)));
    expect(result.current.snapPoints).toEqual(['50%', '90%']);
  });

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
