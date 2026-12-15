// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (state: string) => void;
const fake = vi.hoisted(() => ({
  tracked: [] as Array<[string, Record<string, unknown> | undefined]>,
  listeners: [] as Listener[],
}));
vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_event: string, listener: Listener) => {
      fake.listeners.push(listener);
      return { remove: () => (fake.listeners = fake.listeners.filter((item) => item !== listener)) };
    },
  },
}));
vi.mock('../../../../lib/analytics', () => ({
  track: (name: string, properties?: Record<string, unknown>) => fake.tracked.push([name, properties]),
}));

import { useRecapPlayedOnExit } from '../use-recap-played';

const MONTH_FULL = { period: 'month', kind: 'full' } as const;
const appState = (state: string) => act(() => fake.listeners.forEach((listener) => listener(state)));

beforeEach(() => {
  fake.tracked = [];
  fake.listeners = [];
});

describe('useRecapPlayedOnExit', () => {
  it('sends Recap Played once, on the way out, with how far the climber got', () => {
    const { rerender, unmount } = renderHook(
      ({ viewed, completed }) => useRecapPlayedOnExit(MONTH_FULL, viewed, completed),
      { initialProps: { viewed: 1, completed: false } },
    );
    rerender({ viewed: 4, completed: false });
    rerender({ viewed: 6, completed: true });
    expect(fake.tracked).toEqual([]);

    unmount();
    expect(fake.tracked).toEqual([
      ['Recap Played', { period: 'month', kind: 'full', pages_viewed: 6, completed: true }],
    ]);
    expect(fake.listeners).toEqual([]);
  });

  it('sends it when the app goes to the background, where it can be killed, and never twice', () => {
    const { rerender, unmount } = renderHook(
      ({ viewed, completed }) => useRecapPlayedOnExit({ period: 'month', kind: 'soFar' }, viewed, completed),
      { initialProps: { viewed: 2, completed: false } },
    );
    appState('inactive');
    expect(fake.tracked).toEqual([]);
    appState('background');
    expect(fake.tracked).toEqual([
      ['Recap Played', { period: 'month', kind: 'soFar', pages_viewed: 2, completed: false }],
    ]);

    appState('active');
    rerender({ viewed: 4, completed: true });
    appState('background');
    unmount();
    expect(fake.tracked).toHaveLength(1);
  });

  it('names a year story by its period', () => {
    const { unmount } = renderHook(() => useRecapPlayedOnExit({ period: 'year', kind: 'full' }, 7, true));
    unmount();
    expect(fake.tracked).toEqual([
      ['Recap Played', { period: 'year', kind: 'full', pages_viewed: 7, completed: true }],
    ]);
  });
});
