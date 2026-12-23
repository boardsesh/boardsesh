// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { usePlayerOverlayBottom } from '../../../lib/player-overlay-anchor-store';
import { usePublishPlayerOverlayAnchor } from '../use-publish-player-overlay-anchor';

describe('usePublishPlayerOverlayAnchor', () => {
  it('publishes the header edge once measured, and clears it when sections return or the player closes', () => {
    const anchor = renderHook(() => usePlayerOverlayBottom());
    const player = renderHook((props) => usePublishPlayerOverlayAnchor(props), {
      initialProps: { enabled: true, viewportHeight: 0, headerBottom: 0 },
    });
    expect(anchor.result.current).toBeNull();
    player.rerender({ enabled: true, viewportHeight: 900, headerBottom: 160 });
    anchor.rerender();
    expect(anchor.result.current).toBe(740);
    player.rerender({ enabled: false, viewportHeight: 900, headerBottom: 160 });
    anchor.rerender();
    expect(anchor.result.current).toBeNull();
    player.rerender({ enabled: true, viewportHeight: 900, headerBottom: 160 });
    player.unmount();
    anchor.rerender();
    expect(anchor.result.current).toBeNull();
  });
});
