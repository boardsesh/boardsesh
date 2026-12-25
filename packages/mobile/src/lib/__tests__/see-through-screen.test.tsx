// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ os: 'android', segments: ['(tabs)', 'climbs'] as readonly string[] }));
vi.mock('expo-router', () => ({ useSegments: () => phone.segments }));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
}));

import { useBoardArtTabs } from '../../hooks/use-board-art-tabs';
import { useRootOverlaysCoverPlayer } from '../../hooks/use-root-overlays-cover-player';
import {
  postScreenCloses,
  postScreenOpens,
  publishRouteOnTop,
  setSeeThrough,
  useSegmentsInSight,
} from '../see-through-screen';

const CLIMBS = ['(tabs)', 'climbs'];
const POST = ['post-video'];

/** What the app underneath goes by, with the climb list open. */
function look() {
  phone.segments = CLIMBS;
  publishRouteOnTop(CLIMBS);
  const { result, rerender } = renderHook(() => ({
    route: useSegmentsInSight(),
    art: useBoardArtTabs().focusedTab,
    overlaysLeave: useRootOverlaysCoverPlayer(),
  }));
  const goTo = (segments: readonly string[]) => {
    phone.segments = segments;
    rerender();
  };
  return { result, goTo };
}

beforeEach(() => {
  phone.os = 'android';
});
afterEach(() => {
  cleanup();
  ['draft', 'shared'].forEach(postScreenCloses);
});

describe('what is in sight around the Post screen', () => {
  it('is the climb list until the screen is drawn, and again once it is not', () => {
    const { result, goTo } = look();
    const under = { route: CLIMBS, art: 'climbs', overlaysLeave: false };
    act(() => postScreenOpens('draft', { hasVideo: false }));
    expect(result.current).toEqual(under);
    goTo(POST);
    expect(result.current).toEqual(under);
    act(() => setSeeThrough('draft', false));
    expect(result.current).toEqual({ route: POST, art: null, overlaysLeave: true });
    act(() => setSeeThrough('draft', true));
    expect(result.current).toEqual(under);
    goTo(CLIMBS);
    expect(result.current).toEqual(under);
  });

  it('stays the climb list on an iPhone or iPad, where all of it is behind the screen', () => {
    phone.os = 'ios';
    const { result, goTo } = look();
    act(() => postScreenOpens('draft', { hasVideo: false }));
    goTo(POST);
    act(() => setSeeThrough('draft', false));
    expect(result.current).toEqual({ route: CLIMBS, art: 'climbs', overlaysLeave: false });
  });

  it.each(['ios', 'android'])('is a Post screen that opens with its video, on %s', (os) => {
    phone.os = os;
    const { result, goTo } = look();
    act(() => postScreenOpens('draft', { hasVideo: true }));
    goTo(POST);
    expect([result.current.route, result.current.art]).toEqual([POST, null]);
  });

  it('is any other screen that opens on top of it', () => {
    const { result, goTo } = look();
    act(() => postScreenOpens('draft', { hasVideo: false }));
    goTo(POST);
    goTo(['boards']);
    expect(result.current.route).toEqual(['boards']);
  });

  it.each(['ios', 'android'])('goes by the one on top when a shared video opens a second one, on %s', (os) => {
    phone.os = os;
    const { result, goTo } = look();
    act(() => postScreenOpens('draft', { hasVideo: false }));
    goTo(POST);
    act(() => postScreenOpens('shared', { hasVideo: true }));
    expect(result.current.route).toEqual(POST);
    act(() => postScreenCloses('shared'));
    expect(result.current.route).toEqual(CLIMBS);
  });
});
