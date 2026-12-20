// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchBarCommands } from 'react-native-screens';
import { useHeaderSearchField, type HeaderSearchFieldOptions } from '../use-header-search-field';

type SearchBarOptions = NonNullable<ReturnType<typeof useHeaderSearchField>>;
type TextEvent = Parameters<NonNullable<SearchBarOptions['onChangeText']>>[0];
type CancelEvent = Parameters<NonNullable<SearchBarOptions['onCancelButtonPress']>>[0];
type SearchEvent = Parameters<NonNullable<SearchBarOptions['onSearchButtonPress']>>[0];

let fieldRef: { current: SearchBarCommands | null } = { current: null };

function makeOptions(overrides: Partial<HeaderSearchFieldOptions> = {}): HeaderSearchFieldOptions {
  return {
    enabled: true,
    fieldRef,
    placeholder: 'Climb name',
    name: '',
    searchReady: true,
    onChangeText: vi.fn(),
    onClear: vi.fn(),
    ...overrides,
  };
}

function makeField(): SearchBarCommands {
  return {
    focus: vi.fn(),
    blur: vi.fn(),
    clearText: vi.fn(),
    toggleCancelButton: vi.fn(),
    setText: vi.fn(),
    cancelSearch: vi.fn(),
  };
}

const textEvent = (text: string) => ({ nativeEvent: { text } }) as unknown as TextEvent;
const targetEvent = {} as unknown as CancelEvent;

describe('useHeaderSearchField', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fieldRef = { current: null };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps a stacked field in the bar, never in the bottom toolbar', () => {
    const { result } = renderHook(() => useHeaderSearchField(makeOptions({ placement: 'stacked' })));
    expect(result.current).toMatchObject({
      placement: 'stacked',
      allowToolbarIntegration: false,
      placeholder: 'Climb name',
      hideWhenScrolling: false,
      obscureBackground: false,
    });
  });

  it('leaves toolbar integration to UIKit for an automatic field', () => {
    const { result } = renderHook(() => useHeaderSearchField(makeOptions()));
    expect(result.current?.placement).toBe('automatic');
    expect(result.current).not.toHaveProperty('allowToolbarIntegration');
  });

  it('only clears on collapse when asked to', () => {
    const onClear = vi.fn();
    const { result, rerender } = renderHook((props: Partial<HeaderSearchFieldOptions>) =>
      useHeaderSearchField(makeOptions({ onClear, ...props })),
    );
    expect(result.current?.onClose).toBeUndefined();

    rerender({ clearOnClose: true });
    act(() => result.current?.onClose?.());
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('forwards typing, and Cancel empties the term and the field', () => {
    const onChangeText = vi.fn();
    const onClear = vi.fn();
    const field = makeField();
    const { result } = renderHook(() => useHeaderSearchField(makeOptions({ onChangeText, onClear })));
    fieldRef.current = field;

    result.current?.onChangeText?.(textEvent('crimp'));
    expect(onChangeText).toHaveBeenCalledWith('crimp');

    act(() => result.current?.onCancelButtonPress?.(targetEvent));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(field.clearText).toHaveBeenCalledTimes(1);
  });

  it('closes the keyboard on Search without needing a submit handler', () => {
    const field = makeField();
    const { result } = renderHook(() => useHeaderSearchField(makeOptions()));
    fieldRef.current = field;

    result.current?.onSearchButtonPress?.(textEvent('crimp') as unknown as SearchEvent);
    expect(field.blur).toHaveBeenCalledTimes(1);
  });

  it('re-seeds the field when the term changes elsewhere, waiting for the bar to attach', () => {
    const field = makeField();
    const { rerender } = renderHook((props: Partial<HeaderSearchFieldOptions>) =>
      useHeaderSearchField(makeOptions(props)),
    );

    rerender({ name: 'slab' });
    expect(field.setText).not.toHaveBeenCalled();
    fieldRef.current = field;
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(field.setText).toHaveBeenCalledWith('slab');
  });

  it('gives no options when off', () => {
    const { result } = renderHook(() => useHeaderSearchField(makeOptions({ enabled: false })));
    expect(result.current).toBeUndefined();
  });
});
