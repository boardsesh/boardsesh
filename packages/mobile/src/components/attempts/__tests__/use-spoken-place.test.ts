// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useSpokenPlace } from '../use-spoken-place';

const said = vi.hoisted(() => vi.fn());
vi.mock('react-native', () => ({ AccessibilityInfo: { announceForAccessibility: said } }));
afterEach(cleanup);

it('says what is there now, once, and only while its screen is in front', () => {
  const view = renderHook(({ text, focused }) => useSpokenPlace(text, focused), {
    initialProps: { text: 'Pick' as string | null, focused: true },
  });
  // The screen reader is on it already.
  expect(said).not.toHaveBeenCalled();
  view.rerender({ text: 'Working', focused: false });
  expect(said).not.toHaveBeenCalled();
  view.rerender({ text: 'Working', focused: true });
  view.rerender({ text: 'Working', focused: true });
  expect(said).toHaveBeenCalledExactlyOnceWith('Working');
  view.rerender({ text: null, focused: true });
  expect(said).toHaveBeenCalledOnce();
});
