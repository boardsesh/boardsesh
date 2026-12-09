// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { createElement, useLayoutEffect, type ReactNode } from 'react';

type ViewMockProps = { children?: ReactNode; testID?: string };
const platform = vi.hoisted(() => ({ os: 'ios' as 'ios' | 'web' }));
const imageEvents = vi.hoisted(() => ({
  loadCallbacks: [] as Array<() => void>,
  displayCallbacks: [] as Array<() => void>,
}));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return platform.os;
    },
  },
  View: ({ children, testID }: ViewMockProps) => createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));

vi.mock('expo-image', () => ({
  Image: ({
    source,
    testID,
    transition,
    recyclingKey,
    cachePolicy,
    onLoad,
    onDisplay,
    onError,
  }: {
    source: { uri: string };
    testID?: string;
    transition?: number;
    recyclingKey?: string;
    cachePolicy?: string;
    onLoad?: () => void;
    onDisplay?: () => void;
    onError?: (event: { error: string }) => void;
  }) => {
    if (onLoad && source.uri.endsWith('.png')) {
      imageEvents.loadCallbacks.push(onLoad);
    }
    if (onDisplay && source.uri.endsWith('.png')) {
      imageEvents.displayCallbacks.push(onDisplay);
    }
    return createElement('img', {
      src: source.uri,
      'data-testid': testID ?? 'expo-image',
      'data-transition': transition,
      'data-recycling-key': recyclingKey,
      'data-cache-policy': cachePolicy,
      onLoad,
      onError: () => onError?.({ error: 'mock image failure' }),
    });
  },
}));

// These tests exercise the foregrounded render path; the backgrounded blank is
// covered in layered-climb-image-backgrounded.test.tsx.
vi.mock('../../lib/app-visibility', () => ({ useIsAppBackgrounded: () => false }));

import { LayeredClimbImage } from '../LayeredClimbImage';
import { BoardArtVisibilityContext } from '../board-art-visibility-context';

describe('LayeredClimbImage', () => {
  it('reports background and overlay decode failures without swallowing overlay recovery', () => {
    const onArtError = vi.fn();
    const onOverlayError = vi.fn();
    const { getAllByTestId } = render(
      createElement(LayeredClimbImage, {
        overlayUri: 'file:///holds.png',
        overlayLoadKey: 'attempt-1',
        backgroundPaths: ['/board.webp'],
        onArtError,
        onOverlayError,
      }),
    );
    const layers = getAllByTestId('expo-image');
    fireEvent.error(layers[0]);
    expect(onArtError).toHaveBeenCalledOnce();
    expect(onOverlayError).not.toHaveBeenCalled();
    fireEvent.error(layers[1]);
    expect(onArtError).toHaveBeenCalledTimes(2);
    expect(onOverlayError).toHaveBeenCalledWith({ error: 'mock image failure' }, 'attempt-1');
  });

  beforeEach(() => {
    // The expo-image mock records every mounted overlay's onLoad; tests that
    // replay queued native events index into this list, so it must start empty
    // regardless of which tests rendered an Image before them.
    imageEvents.loadCallbacks.length = 0;
    imageEvents.displayCallbacks.length = 0;
  });

  // Per-tap surfaces (the create editor) re-render on every paint, and
  // `overlayUri` nulls the instant the cache key moves. Without a retained frame
  // every painted hold would blank for the length of a render.
  describe('retainPreviousOverlayFor', () => {
    function paintOverlay(uri: string, extraProps: Record<string, unknown> = {}) {
      const props = {
        overlayUri: uri,
        overlayLoadKey: uri,
        backgroundPaths: ['/bundled/kilter.webp'],
        retainPreviousOverlayFor: 'kilter-1-1-1',
        ...extraProps,
      };
      return props;
    }

    function CachedFrame({ uri, board }: { uri: string | null; board: string }) {
      useLayoutEffect(() => {
        if (uri) {
          imageEvents.loadCallbacks.at(-1)?.();
        }
      }, [uri, board]);
      return createElement(LayeredClimbImage, {
        ...paintOverlay(uri ?? ''),
        overlayUri: uri,
        retainPreviousOverlayFor: board,
      });
    }

    it('retains the first cached load received before passive effects', () => {
      const { container, rerender } = render(
        createElement(CachedFrame, { uri: 'file:///first-cached.png', board: 'board-a' }),
      );
      rerender(createElement(CachedFrame, { uri: null, board: 'board-a' }));
      expect(container.querySelector('img[src="file:///first-cached.png"]')).not.toBeNull();
    });

    it('preserves an early load for the new board instead of the previous board', () => {
      const { container, rerender } = render(
        createElement(CachedFrame, { uri: 'file:///old-board.png', board: 'board-a' }),
      );
      rerender(createElement(CachedFrame, { uri: 'file:///new-board.png', board: 'board-b' }));
      rerender(createElement(CachedFrame, { uri: null, board: 'board-b' }));
      expect(container.querySelector('img[src="file:///new-board.png"]')).not.toBeNull();
      expect(container.querySelector('img[src="file:///old-board.png"]')).toBeNull();
    });

    it.each(['first:0', 'replacement:0'])(
      'keeps current retention after an old same-URI load with current key %s',
      (currentLoadKey) => {
        const uri = 'file:///shared-board.png';
        const { container, rerender } = render(
          createElement(
            LayeredClimbImage,
            paintOverlay(uri, {
              overlayLoadKey: 'first:0',
              retainPreviousOverlayFor: 'board-a',
            }),
          ),
        );
        const oldLoad = imageEvents.loadCallbacks.at(-1);
        const current = paintOverlay(uri, {
          overlayLoadKey: currentLoadKey,
          retainPreviousOverlayFor: 'board-b',
        });
        rerender(createElement(LayeredClimbImage, current));
        act(() => imageEvents.loadCallbacks.at(-1)?.());
        act(() => oldLoad?.());
        rerender(createElement(LayeredClimbImage, { ...current, overlayUri: null }));
        expect(container.querySelector('img[src="file:///shared-board.png"]')).not.toBeNull();
      },
    );

    it('holds the last painted overlay while the next one renders', () => {
      const { container, rerender } = render(createElement(LayeredClimbImage, paintOverlay('file:///a.png')));
      act(() => {
        fireEvent.load(container.querySelector('img[src="file:///a.png"]')!);
      });

      // The next tap moves the cache key: overlayUri nulls until the render lands.
      rerender(
        createElement(LayeredClimbImage, {
          ...paintOverlay('file:///a.png'),
          overlayUri: null,
          overlayLoadKey: null,
        }),
      );

      expect(container.querySelector('img[src="file:///a.png"]')).toBeTruthy();
    });

    it('shows nothing rather than something stale on the very first paint', () => {
      // Nothing has painted yet, so there is no frame to bridge with — the
      // surface must simply have no overlay, not reach for another board's.
      const { container, rerender } = render(
        createElement(LayeredClimbImage, { ...paintOverlay('file:///a.png'), overlayUri: null, overlayLoadKey: null }),
      );

      expect(container.querySelectorAll('img[src^="file:///a"]')).toHaveLength(0);

      rerender(createElement(LayeredClimbImage, paintOverlay('file:///a.png')));
      act(() => {
        fireEvent.load(container.querySelector('img[src="file:///a.png"]')!);
      });

      expect(container.querySelector('img[src="file:///a.png"]')).toBeTruthy();
    });

    it('drops the retained frame once the replacement paints, completing the cycle', () => {
      const { container, rerender } = render(createElement(LayeredClimbImage, paintOverlay('file:///a.png')));
      act(() => {
        fireEvent.load(container.querySelector('img[src="file:///a.png"]')!);
      });

      // The null gap is the whole point of the bridge — go through it rather
      // than straight from one overlay to the next.
      rerender(
        createElement(LayeredClimbImage, {
          ...paintOverlay('file:///a.png'),
          overlayUri: null,
          overlayLoadKey: null,
        }),
      );
      expect(container.querySelector('img[src="file:///a.png"]')).toBeTruthy();

      rerender(createElement(LayeredClimbImage, paintOverlay('file:///b.png')));
      act(() => {
        fireEvent.load(container.querySelector('img[src="file:///b.png"]')!);
      });

      expect(container.querySelector('img[src="file:///b.png"]')).toBeTruthy();
      expect(container.querySelector('img[src="file:///a.png"]')).toBeNull();
    });

    it('forgets the retained frame while hidden, so it cannot paint over a fresh render', () => {
      // Hiding drops every decoded layer. Coming back must not resurrect the old
      // holds under a render that has not happened yet for the new state.
      const visible = (node: ReturnType<typeof createElement>) =>
        createElement(BoardArtVisibilityContext.Provider, { value: true }, node);
      const hiddenTree = (node: ReturnType<typeof createElement>) =>
        createElement(BoardArtVisibilityContext.Provider, { value: false }, node);

      const { container, rerender } = render(visible(createElement(LayeredClimbImage, paintOverlay('file:///a.png'))));
      act(() => {
        fireEvent.load(container.querySelector('img[src="file:///a.png"]')!);
      });

      rerender(hiddenTree(createElement(LayeredClimbImage, paintOverlay('file:///a.png'))));
      expect(container.querySelector('img')).toBeNull();

      rerender(
        visible(
          createElement(LayeredClimbImage, {
            ...paintOverlay('file:///a.png'),
            overlayUri: null,
            overlayLoadKey: null,
          }),
        ),
      );

      expect(container.querySelector('img[src="file:///a.png"]')).toBeNull();
    });

    it('drops the retained frame when the board changes, rather than showing it over a different wall', () => {
      const { container, rerender } = render(createElement(LayeredClimbImage, paintOverlay('file:///a.png')));
      act(() => {
        fireEvent.load(container.querySelector('img[src="file:///a.png"]')!);
      });

      rerender(
        createElement(LayeredClimbImage, {
          ...paintOverlay('file:///a.png'),
          overlayUri: null,
          overlayLoadKey: null,
          retainPreviousOverlayFor: 'tension-10-6-20',
        }),
      );

      expect(container.querySelector('img[src="file:///a.png"]')).toBeNull();
    });

    it('drops the cross-fade while retaining, so an erased hold cannot linger under it', () => {
      const { container } = render(createElement(LayeredClimbImage, paintOverlay('file:///a.png')));

      expect(container.querySelector('img[src="file:///a.png"]')?.getAttribute('data-transition')).toBe('0');
    });

    it('retains nothing when the surface has not opted in', () => {
      const { container, rerender } = render(
        createElement(LayeredClimbImage, {
          ...paintOverlay('file:///a.png'),
          retainPreviousOverlayFor: undefined,
        }),
      );
      act(() => {
        fireEvent.load(container.querySelector('img[src="file:///a.png"]')!);
      });

      rerender(
        createElement(LayeredClimbImage, {
          ...paintOverlay('file:///a.png'),
          retainPreviousOverlayFor: undefined,
          overlayUri: null,
          overlayLoadKey: null,
        }),
      );

      expect(container.querySelector('img[src="file:///a.png"]')).toBeNull();
    });
  });

  // A build with no native renderer never produces an overlay at all, and the
  // create editor must still show the holds it is painting.
  describe('emptyOverlayFallback', () => {
    it('draws the fallback while no overlay has ever painted', () => {
      const { container } = render(
        createElement(LayeredClimbImage, {
          overlayUri: null,
          backgroundPaths: ['/bundled/kilter.webp'],
          emptyOverlayFallback: createElement('div', { 'data-testid': 'js-painted-holds' }),
        }),
      );

      expect(container.querySelector('[data-testid="js-painted-holds"]')).toBeTruthy();
    });

    it('swaps the fallback out for the overlay within the same mounted component', () => {
      const fallback = createElement('div', { 'data-testid': 'js-painted-holds' });
      const { container, rerender } = render(
        createElement(LayeredClimbImage, {
          overlayUri: null,
          backgroundPaths: ['/bundled/kilter.webp'],
          emptyOverlayFallback: fallback,
        }),
      );
      expect(container.querySelector('[data-testid="js-painted-holds"]')).toBeTruthy();

      rerender(
        createElement(LayeredClimbImage, {
          overlayUri: 'file:///a.png',
          backgroundPaths: ['/bundled/kilter.webp'],
          emptyOverlayFallback: fallback,
        }),
      );

      expect(container.querySelector('[data-testid="js-painted-holds"]')).toBeNull();
      expect(container.querySelector('img[src="file:///a.png"]')).toBeTruthy();
    });

    it('yields to the real overlay as soon as one exists', () => {
      const { container } = render(
        createElement(LayeredClimbImage, {
          overlayUri: 'file:///a.png',
          backgroundPaths: ['/bundled/kilter.webp'],
          emptyOverlayFallback: createElement('div', { 'data-testid': 'js-painted-holds' }),
        }),
      );

      expect(container.querySelector('[data-testid="js-painted-holds"]')).toBeNull();
      expect(container.querySelector('img[src="file:///a.png"]')).toBeTruthy();
    });
  });

  it('renders a visible backing layer when no image layer is available yet', () => {
    const { container } = render(createElement(LayeredClimbImage, { overlayUri: null, backgroundPaths: [] }));

    expect(container.querySelector('[data-testid="layered-climb-image-empty-fallback"]')).toBeTruthy();
  });

  it('keeps the backing layer behind an overlay when the background is unavailable', () => {
    const { container } = render(
      createElement(LayeredClimbImage, { overlayUri: 'file:///overlay.png', backgroundPaths: [] }),
    );

    expect(container.querySelector('[data-testid="layered-climb-image-empty-fallback"]')).toBeTruthy();
    expect(container.querySelector('img[src="file:///overlay.png"]')).toBeTruthy();
  });

  it('does not render the empty backing layer when a real background path is present', () => {
    const { container } = render(
      createElement(LayeredClimbImage, { overlayUri: null, backgroundPaths: ['/bundled/kilter.webp'] }),
    );

    expect(container.querySelector('[data-testid="layered-climb-image-empty-fallback"]')).toBeNull();
    expect(container.querySelector('img[src="file:///bundled/kilter.webp"]')).toBeTruthy();
  });

  it('keeps browser asset URLs loadable instead of turning them into file URLs', () => {
    platform.os = 'web';
    const { container } = render(
      createElement(LayeredClimbImage, { overlayUri: null, backgroundPaths: ['/assets/kilter.webp'] }),
    );

    expect(container.querySelector('img[src="/assets/kilter.webp"]')).toBeTruthy();
    platform.os = 'ios';
  });

  it('lets missing-background placeholders own the fallback state', () => {
    const { container } = render(
      createElement(LayeredClimbImage, { overlayUri: null, backgroundPaths: [], missingBackgroundCount: 1 }),
    );

    expect(container.querySelector('[data-testid="layered-climb-image-empty-fallback"]')).toBeNull();
  });

  // Issue #5187: every layer here is already a file we own — a bundled board
  // photo or the renderer's own overlay PNG. `memory-disk` made SDWebImage look
  // each one up in ITS disk cache and then write a second copy there, on a
  // serial I/O queue shared with every other image on screen.
  it('caches every layer in memory only, never writing a second copy to disk', () => {
    const { container } = render(
      createElement(LayeredClimbImage, {
        overlayUri: 'file:///overlay.png',
        backgroundPaths: ['/bundled/kilter.webp'],
      }),
    );

    expect(container.querySelector('img[src="file:///overlay.png"]')?.getAttribute('data-cache-policy')).toBe('memory');
    expect(container.querySelector('img[src="file:///bundled/kilter.webp"]')?.getAttribute('data-cache-policy')).toBe(
      'memory',
    );
  });

  it('cross-fades the holds overlay by default', () => {
    const { container } = render(
      createElement(LayeredClimbImage, {
        overlayUri: 'file:///overlay.png',
        backgroundPaths: ['/bundled/kilter.webp'],
      }),
    );

    expect(container.querySelector('img[src="file:///overlay.png"]')?.getAttribute('data-transition')).toBe('150');
  });

  // A row that mounts onto a climb nobody has rendered yet used to show the bare
  // board first and the holds a moment later. `revealWithOverlay` holds the
  // photo back until the holds are on the layer.
  describe('revealWithOverlay', () => {
    const PLACEHOLDER = '[data-testid="layered-climb-image-reveal-placeholder"]';
    function stack(extraProps: Record<string, unknown>) {
      return createElement(LayeredClimbImage, {
        overlayUri: null,
        overlayLoadKey: null,
        backgroundPaths: ['/bundled/kilter.webp'],
        revealPlaceholderColor: '#333',
        ...extraProps,
      });
    }

    it('covers the stack until the overlay has painted', () => {
      const props = { revealWithOverlay: 'each-climb', recyclingKey: 'climb-a' };
      const { container, rerender } = render(stack(props));
      expect(container.querySelector(PLACEHOLDER)).toBeTruthy();
      // The photo still mounts underneath: it has to load to be ready.
      expect(container.querySelector('img[src="file:///bundled/kilter.webp"]')).toBeTruthy();

      rerender(stack({ ...props, overlayUri: 'file:///a.png', overlayLoadKey: 'a' }));
      expect(container.querySelector(PLACEHOLDER)).toBeTruthy();

      act(() => {
        fireEvent.load(container.querySelector('img[src="file:///a.png"]')!);
      });
      expect(container.querySelector(PLACEHOLDER)).toBeNull();
    });

    // The reveal is the transition. A cross-fade starting at onLoad would show
    // the bare board after all, for the length of the fade.
    it('does not cross-fade an overlay it is holding the stack back for', () => {
      const awaited = {
        revealWithOverlay: 'each-climb',
        recyclingKey: 'climb-a',
        overlayUri: 'file:///a.png',
        overlayLoadKey: 'a',
      };
      const { container } = render(stack(awaited));
      expect(container.querySelector('img[src="file:///a.png"]')!.getAttribute('data-transition')).toBe('0');
    });

    it('covers nothing when the caller does not ask to wait', () => {
      const { container } = render(stack({ recyclingKey: 'climb-a' }));
      expect(container.querySelector(PLACEHOLDER)).toBeNull();
    });

    it('shows the photo on its own once the overlay is overdue, so a failed render still looks like a board', () => {
      vi.useFakeTimers();
      try {
        const { container } = render(stack({ revealWithOverlay: 'each-climb', recyclingKey: 'climb-a' }));
        expect(container.querySelector(PLACEHOLDER)).toBeTruthy();
        act(() => {
          vi.advanceTimersByTime(599);
        });
        expect(container.querySelector(PLACEHOLDER)).toBeTruthy();
        act(() => {
          vi.advanceTimersByTime(2);
        });
        expect(container.querySelector(PLACEHOLDER)).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("re-covers a recycled row for the next climb in 'each-climb' mode", () => {
      const first = {
        revealWithOverlay: 'each-climb',
        recyclingKey: 'climb-a',
        overlayUri: 'file:///a.png',
        overlayLoadKey: 'a',
      };
      const { container, rerender } = render(stack(first));
      act(() => {
        fireEvent.load(container.querySelector('img[src="file:///a.png"]')!);
      });
      expect(container.querySelector(PLACEHOLDER)).toBeNull();

      // Recycled onto a climb whose overlay is still rendering.
      rerender(stack({ revealWithOverlay: 'each-climb', recyclingKey: 'climb-b' }));
      expect(container.querySelector(PLACEHOLDER)).toBeTruthy();
    });

    it("keeps the photo up across climbs in 'first-paint' mode", () => {
      const first = {
        revealWithOverlay: 'first-paint',
        recyclingKey: 'climb-a',
        overlayUri: 'file:///a.png',
        overlayLoadKey: 'a',
      };
      const { container, rerender } = render(stack(first));
      expect(container.querySelector(PLACEHOLDER)).toBeTruthy();
      act(() => {
        fireEvent.load(container.querySelector('img[src="file:///a.png"]')!);
      });
      expect(container.querySelector(PLACEHOLDER)).toBeNull();

      // A swipe to the next climb, overlay not rendered yet: the wall stays.
      rerender(stack({ revealWithOverlay: 'first-paint', recyclingKey: 'climb-b' }));
      expect(container.querySelector(PLACEHOLDER)).toBeNull();
    });

    // The play board opens onto a prewarmed climb (nothing to wait for, so the
    // caller passes no mode), then swipes to one that is not rendered yet.
    it("never covers a 'first-paint' stack that has already been on screen", () => {
      const { container, rerender } = render(
        stack({ recyclingKey: 'climb-a', overlayUri: 'file:///a.png', overlayLoadKey: 'a' }),
      );
      expect(container.querySelector(PLACEHOLDER)).toBeNull();

      rerender(stack({ revealWithOverlay: 'first-paint', recyclingKey: 'climb-b' }));
      expect(container.querySelector(PLACEHOLDER)).toBeNull();
    });

    it('ignores a late load from the previous climb while the new overlay is still out', () => {
      const first = {
        revealWithOverlay: 'each-climb',
        recyclingKey: 'climb-a',
        overlayUri: 'file:///a.png',
        overlayLoadKey: 'a',
      };
      const { container, rerender } = render(stack(first));
      const staleLoad = imageEvents.loadCallbacks.at(-1)!;

      rerender(
        stack({
          revealWithOverlay: 'each-climb',
          recyclingKey: 'climb-b',
          overlayUri: 'file:///b.png',
          overlayLoadKey: 'b',
        }),
      );
      act(() => {
        staleLoad();
      });
      expect(container.querySelector(PLACEHOLDER)).toBeTruthy();
    });
  });

  it('swaps the holds overlay instantly when suppressOverlayTransition is set (no end-of-swipe flash)', () => {
    const { container } = render(
      createElement(LayeredClimbImage, {
        overlayUri: 'file:///overlay.png',
        backgroundPaths: ['/bundled/kilter.webp'],
        suppressOverlayTransition: true,
      }),
    );

    expect(container.querySelector('img[src="file:///overlay.png"]')?.getAttribute('data-transition')).toBe('0');
  });

  it('forwards recyclingKey to the holds-overlay <Image> so the carousel recycles on climb change', () => {
    const { container } = render(
      createElement(LayeredClimbImage, {
        overlayUri: 'file:///overlay.png',
        backgroundPaths: ['/bundled/kilter.webp'],
        recyclingKey: 'climb-frames-abc',
      }),
    );

    const overlay = container.querySelector('img[src="file:///overlay.png"]');
    expect(overlay?.getAttribute('data-recycling-key')).toBe('climb-frames-abc');
  });

  it('forces a React remount when a regenerated overlay keeps the same URI', () => {
    const { container, rerender } = render(
      createElement(LayeredClimbImage, {
        overlayUri: 'file:///overlay.png',
        overlayLoadKey: '1:0',
        backgroundPaths: [],
      }),
    );
    const failedImage = container.querySelector('img[src="file:///overlay.png"]');

    rerender(
      createElement(LayeredClimbImage, {
        overlayUri: 'file:///overlay.png',
        overlayLoadKey: '2:1',
        backgroundPaths: [],
      }),
    );

    expect(container.querySelector('img[src="file:///overlay.png"]')).not.toBe(failedImage);
  });

  it('forwards exact load and error notifications to the cache recovery owner', () => {
    const onOverlayLoad = vi.fn();
    const onOverlayError = vi.fn();
    const { container } = render(
      createElement(LayeredClimbImage, {
        overlayUri: 'file:///overlay.png',
        overlayLoadKey: '1:0',
        backgroundPaths: [],
        onOverlayLoad,
        onOverlayError,
      }),
    );
    const overlay = container.querySelector('img[src="file:///overlay.png"]');
    if (!overlay) {
      throw new Error('Expected overlay image');
    }

    fireEvent.load(overlay);
    fireEvent.error(overlay);

    expect(onOverlayLoad).toHaveBeenCalledExactlyOnceWith('1:0');
    expect(onOverlayError).toHaveBeenCalledWith({ error: 'mock image failure' }, '1:0');
  });

  describe('onOverlayMounted', () => {
    it('reports the image inside the commit that mounts it, before anything the image fires can be heard', () => {
      const onOverlayMounted = vi.fn();
      const reportsSeenInTheCommit: number[] = [];
      // A parent's layout effect runs after its children's and before every
      // passive effect, so it sees exactly what the commit itself reported.
      function Surface() {
        useLayoutEffect(() => {
          reportsSeenInTheCommit.push(onOverlayMounted.mock.calls.length);
        });
        return createElement(LayeredClimbImage, {
          overlayUri: 'file:///overlay.png',
          overlayLoadKey: '1:0',
          backgroundPaths: [],
          onOverlayMounted,
        });
      }

      render(createElement(Surface));

      expect(reportsSeenInTheCommit).toEqual([1]);
      expect(onOverlayMounted).toHaveBeenCalledExactlyOnceWith('1:0');
    });

    it('reports one image replacing another as the new one, with no "nothing is mounted" in between', () => {
      const onOverlayMounted = vi.fn();
      const { rerender } = render(
        createElement(LayeredClimbImage, {
          overlayUri: 'file:///overlay.png',
          overlayLoadKey: '1:0',
          backgroundPaths: [],
          onOverlayMounted,
        }),
      );

      rerender(
        createElement(LayeredClimbImage, {
          overlayUri: 'file:///overlay-next.png',
          overlayLoadKey: '2:0',
          backgroundPaths: [],
          onOverlayMounted,
        }),
      );

      // A consumer that hears "nothing" forgets what it knew, including an
      // `onLoad` for the new image that arrived ahead of this report.
      expect(onOverlayMounted.mock.calls).toEqual([['1:0'], ['2:0']]);
    });

    it('reports a render that arrives after the first paint without a second "nothing is mounted"', () => {
      const onOverlayMounted = vi.fn();
      const { rerender } = render(
        createElement(LayeredClimbImage, { overlayUri: null, backgroundPaths: [], onOverlayMounted }),
      );

      rerender(
        createElement(LayeredClimbImage, {
          overlayUri: 'file:///overlay.png',
          overlayLoadKey: '1:0',
          backgroundPaths: [],
          onOverlayMounted,
        }),
      );

      expect(onOverlayMounted.mock.calls).toEqual([[null], ['1:0']]);
    });

    it('says nothing is mounted when the component goes away', () => {
      const onOverlayMounted = vi.fn();
      const { unmount } = render(
        createElement(LayeredClimbImage, {
          overlayUri: 'file:///overlay.png',
          overlayLoadKey: '1:0',
          backgroundPaths: [],
          onOverlayMounted,
        }),
      );

      unmount();

      expect(onOverlayMounted.mock.calls).toEqual([['1:0'], [null]]);
    });
  });

  it('does not expose the painted anchor for a queued load from a replaced overlay generation', () => {
    const onOverlayLoad = vi.fn();
    const { container, rerender } = render(
      createElement(LayeredClimbImage, {
        overlayUri: 'file:///overlay.png',
        overlayLoadKey: '1:0',
        backgroundPaths: [],
        overlayTestID: 'play-drawer-board-overlay',
        onOverlayLoad,
      }),
    );
    const staleOverlay = container.querySelector('img[src="file:///overlay.png"]');
    if (!staleOverlay) {
      throw new Error('Expected first-generation overlay image');
    }

    rerender(
      createElement(LayeredClimbImage, {
        overlayUri: 'file:///overlay.png',
        overlayLoadKey: '2:0',
        backgroundPaths: [],
        overlayTestID: 'play-drawer-board-overlay',
        onOverlayLoad,
      }),
    );
    const currentOverlay = container.querySelector('img[src="file:///overlay.png"]');
    if (!currentOverlay) {
      throw new Error('Expected replacement overlay image');
    }

    act(() => imageEvents.loadCallbacks[0]?.());

    expect(container.querySelector('[data-testid="play-drawer-board-overlay"]')).toBeNull();
    expect(onOverlayLoad).toHaveBeenCalledExactlyOnceWith('1:0');

    act(() => imageEvents.loadCallbacks[1]?.());

    expect(container.querySelector('[data-testid="play-drawer-board-overlay"]')).toBeNull();
    act(() => imageEvents.displayCallbacks[0]?.());
    expect(container.querySelector('[data-testid="play-drawer-board-overlay"]')).toBeNull();
    act(() => imageEvents.displayCallbacks[1]?.());

    expect(container.querySelector('[data-testid="play-drawer-board-overlay"]')).toBeTruthy();
    expect(onOverlayLoad).toHaveBeenLastCalledWith('2:0');
  });
});
