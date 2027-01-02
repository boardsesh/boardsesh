// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useIsStackRoot } from '../use-is-stack-root';

type StackState = { index: number; routes: { key: string }[] };

const router = vi.hoisted(() => ({
  routeKey: 'create',
  /** The state React is rendering. */
  rendered: { index: 0, routes: [] } as StackState,
}));
vi.mock('expo-router', () => ({
  useRoute: () => ({ key: router.routeKey }),
  // While a push renders, this still gives the stack from before it.
  useNavigation: () => ({ getState: () => ({ index: 0, routes: [{ key: 'picker' }] }) }),
}));
vi.mock('expo-router/react-navigation', () => ({
  useNavigationState: <Selected,>(selector: (state: StackState) => Selected) => selector(router.rendered),
}));

beforeEach(() => {
  router.routeKey = 'create';
});

describe('useIsStackRoot', () => {
  it('is false for a pushed screen from its first render, so it never draws a Cancel over the back chevron', () => {
    router.rendered = { index: 1, routes: [{ key: 'picker' }, { key: 'create' }] };
    const answers: boolean[] = [];
    const { rerender } = renderHook(() => answers.push(useIsStackRoot()));
    rerender();
    expect(answers).toEqual([false, false]);
  });

  it('is true for the first screen of a fresh stack, and stays true under a pushed one', () => {
    router.rendered = { index: 0, routes: [{ key: 'create' }] };
    const { result, rerender } = renderHook(() => useIsStackRoot());
    expect(result.current).toBe(true);

    router.rendered = { index: 1, routes: [{ key: 'create' }, { key: 'setup-option' }] };
    rerender();
    expect(result.current).toBe(true);
  });
});
