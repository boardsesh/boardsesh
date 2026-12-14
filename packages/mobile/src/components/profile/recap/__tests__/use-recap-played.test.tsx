// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const tracked = vi.hoisted(() => [] as Array<[string, Record<string, unknown> | undefined]>);
vi.mock('../../../../lib/analytics', () => ({
  track: (name: string, properties?: Record<string, unknown>) => tracked.push([name, properties]),
}));

import { useRecapPlayedOnExit } from '../use-recap-played';

describe('useRecapPlayedOnExit', () => {
  it('sends Recap Played once, on the way out, with how far the climber got', () => {
    const { rerender, unmount } = renderHook(
      ({ viewed, completed }) => useRecapPlayedOnExit('full', viewed, completed),
      { initialProps: { viewed: 1, completed: false } },
    );
    rerender({ viewed: 4, completed: false });
    rerender({ viewed: 6, completed: true });
    expect(tracked).toEqual([]);

    unmount();
    expect(tracked).toEqual([['Recap Played', { kind: 'full', pages_viewed: 6, completed: true }]]);
  });
});
