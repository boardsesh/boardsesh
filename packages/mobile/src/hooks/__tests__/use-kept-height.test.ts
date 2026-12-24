// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { LayoutChangeEvent } from 'react-native';
import { expect, it } from 'vitest';
import { useKeptHeight } from '../use-kept-height';

const laidOut = (height: number) => ({ nativeEvent: { layout: { height } } }) as LayoutChangeEvent;

it('keeps the height of the row for as long as something else stands in for it, in the middle of it', () => {
  const { result, rerender } = renderHook(({ isStandIn }) => useKeptHeight(isStandIn), {
    initialProps: { isStandIn: false },
  });
  act(() => result.current.onLayout(laidOut(36)));
  expect(result.current.style).toBeUndefined();
  rerender({ isStandIn: true });
  expect(result.current.style).toEqual({ minHeight: 36, justifyContent: 'center' });
  // The stand-in may need more. What it needs is not what the row was.
  act(() => result.current.onLayout(laidOut(54)));
  expect(result.current.style).toMatchObject({ minHeight: 36 });
  rerender({ isStandIn: false });
  act(() => result.current.onLayout(laidOut(28)));
  rerender({ isStandIn: true });
  expect(result.current.style).toMatchObject({ minHeight: 28 });
});
