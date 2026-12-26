// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { isAccessoryHostRoute, isAccessorySurfaceRoute } from '../../lib/route-segments';

const ctrl = vi.hoisted(() => ({ os: 'android', segments: ['play'] as string[] }));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return ctrl.os;
    },
  },
}));
vi.mock('expo-router', () => ({ useSegments: () => ctrl.segments }));

const { useRootOverlaysCoverPlayer } = await import('../use-root-overlays-cover-player');

describe('useRootOverlaysCoverPlayer', () => {
  it('keeps native tabs mounted under the review cover without exposing the queue bar', () => {
    expect(isAccessoryHostRoute(['review-videos'])).toBe(true);
    expect(isAccessorySurfaceRoute(['review-videos'])).toBe(false);
  });

  it.each([
    { os: 'android', segments: ['play'], covers: true },
    { os: 'web', segments: ['play'], covers: true },
    { os: 'android', segments: ['compare'], covers: true },
    { os: 'android', segments: ['video'], covers: true },
    { os: 'android', segments: ['post-video'], covers: true },
    { os: 'android', segments: ['share-video'], covers: true },
    { os: 'android', segments: ['review-videos'], covers: true },
    // The player is a native modal above the root view.
    { os: 'ios', segments: ['play'], covers: false },
    { os: 'ios', segments: ['compare'], covers: false },
    { os: 'ios', segments: ['video'], covers: false },
    { os: 'ios', segments: ['post-video'], covers: false },
    { os: 'ios', segments: ['share-video'], covers: false },
    { os: 'ios', segments: ['review-videos'], covers: false },
    { os: 'android', segments: ['(tabs)', 'climbs'], covers: false },
  ])('$os on $segments: $covers', ({ os, segments, covers }) => {
    ctrl.os = os;
    ctrl.segments = segments;
    expect(renderHook(() => useRootOverlaysCoverPlayer()).result.current).toBe(covers);
  });
});
