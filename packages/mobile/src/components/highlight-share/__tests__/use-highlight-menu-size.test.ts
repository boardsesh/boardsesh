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
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8, 3: 12, 10: 40, 12: 48 } }));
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
    const { result } = renderHook(() => useHighlightMenuSize(false));
    act(() => result.current.onMenuLayout(menu(500)));
    expect(result.current.snapPoints).toEqual(['50%', '100%']);
  });

  it('fits the shortcuts and grows when labels wrap without double-counting the bottom inset', () => {
    const { result } = renderHook(() => useHighlightMenuSize(false));
    act(() => result.current.onMenuLayout(menu(184)));
    expect(result.current.snapPoints).toEqual([240, '100%']);
    act(() => result.current.onMenuLayout(menu(343.4)));
    expect(result.current.snapPoints).toEqual([400, '100%']);
    act(() => result.current.onMenuLayout(menu(184)));
    expect(result.current.snapPoints).toEqual([240, '100%']);
  });

  it('gives Story the remaining portrait space after the measured picker and insets', () => {
    const { result } = renderHook(() => useHighlightMenuSize(false));
    act(() => result.current.onPickerLayout(menu(88)));
    expect(result.current.previewHeight).toBe(564);
    act(() => result.current.onPickerLayout(menu(148)));
    expect(result.current.previewHeight).toBe(504);
  });

  it('reserves space for crew controls and keeps artwork readable at large text sizes', () => {
    const { result } = renderHook(() => useHighlightMenuSize(true));
    act(() => result.current.onPickerLayout(menu(88)));
    expect(result.current.previewHeight).toBe(512);
    act(() => result.current.onPickerLayout(menu(700)));
    expect(result.current.previewHeight).toBe(206);
  });

  it('keeps the scrollable menu below the editor detent at large text sizes', () => {
    const { result } = renderHook(() => useHighlightMenuSize(false));
    act(() => result.current.onMenuLayout(menu(900)));
    expect(result.current.snapPoints).toEqual([789, '100%']);
  });
});
