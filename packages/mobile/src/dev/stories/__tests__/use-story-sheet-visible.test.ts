// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const page = vi.hoisted(() => ({ isFocused: true }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-router', () => ({ useIsFocused: () => page.isFocused }));
import { HEADER_SETTLE_MS } from '../../../components/chrome/use-settled-header-value';
import { useStorySheetVisible } from '../use-story-sheet-visible';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('shows the sheet once the page is still, and closes it under the next story', () => {
  const { result, rerender } = renderHook(useStorySheetVisible);
  expect(result.current).toBe(false);
  act(() => void vi.advanceTimersByTime(HEADER_SETTLE_MS));
  expect(result.current).toBe(true);
  page.isFocused = false;
  rerender();
  expect(result.current).toBe(false);
  page.isFocused = true;
  rerender();
  expect(result.current).toBe(false);
  act(() => void vi.advanceTimersByTime(HEADER_SETTLE_MS));
  expect(result.current).toBe(true);
});
