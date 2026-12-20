// @vitest-environment jsdom
import { Activity, Suspense, createElement, startTransition, useLayoutEffect, type ReactNode } from 'react';
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  events: [] as Array<{ uri: string; load?: () => void; display?: () => void; transition?: number }>,
  hidden: false,
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
}));
vi.mock('expo-image', () => ({
  Image: ({
    source,
    onLoad,
    onDisplay,
    transition,
  }: {
    source: { uri: string };
    onLoad?: () => void;
    onDisplay?: () => void;
    transition?: number;
  }) => {
    native.events.push({ uri: source.uri, load: onLoad, display: onDisplay, transition });
    return createElement('img', { src: source.uri });
  },
}));
vi.mock('../../lib/app-visibility', () => ({ useIsAppBackgrounded: () => native.hidden }));
vi.mock('../board-art-visibility-context', () => ({ useBoardArtVisible: () => true }));
import { LayeredClimbImage } from '../LayeredClimbImage';

function latest(uri: string) {
  return native.events.filter((event) => event.uri === uri).at(-1)!;
}

describe('native artwork display handoff', () => {
  beforeEach(() => {
    native.events.length = 0;
    native.hidden = false;
  });
  it('keeps a current display received in a parent layout effect before passive resets', () => {
    function CachedMarker({ loadKey }: { loadKey: string }) {
      useLayoutEffect(() => latest('file:///cached-marker.png').display?.(), [loadKey]);
      return createElement(LayeredClimbImage, {
        overlayUri: 'file:///cached-marker.png',
        overlayLoadKey: loadKey,
        backgroundPaths: [],
        overlayTestID: 'cached-marker',
      });
    }
    const { queryByTestId, rerender } = render(createElement(CachedMarker, { loadKey: 'first:0' }));
    expect(queryByTestId('cached-marker')).not.toBeNull();
    rerender(createElement(CachedMarker, { loadKey: 'second:0' }));
    expect(queryByTestId('cached-marker')).not.toBeNull();
  });

  it.each(['overlayUri', 'overlayLoadKey', 'recyclingKey'] as const)(
    'requires a fresh display when %s cycles A to undisplayed B and back to A',
    (physicalIdentity) => {
      const props = {
        overlayUri: 'file:///returning-a.png',
        overlayLoadKey: 'a:0',
        recyclingKey: 'first',
        backgroundPaths: [],
        overlayTestID: 'returning-overlay',
      };
      const { queryByTestId, rerender } = render(createElement(LayeredClimbImage, props));
      const originalA = latest(props.overlayUri);
      act(() => originalA.display?.());
      expect(queryByTestId(props.overlayTestID)).not.toBeNull();
      const resolvePhysicalIdentity = () => {
        if (physicalIdentity === 'overlayUri') {
          return 'file:///undisplayed-b.png' as const;
        }
        if (physicalIdentity === 'overlayLoadKey') {
          return 'b:0' as const;
        }
        return 'second' as const;
      };
      rerender(
        createElement(LayeredClimbImage, {
          ...props,
          [physicalIdentity]: resolvePhysicalIdentity(),
        }),
      );
      expect(queryByTestId(props.overlayTestID)).toBeNull();
      rerender(createElement(LayeredClimbImage, props));
      expect(queryByTestId(props.overlayTestID)).toBeNull();
      act(() => originalA.display?.());
      expect(queryByTestId(props.overlayTestID)).toBeNull();
      act(() => latest(props.overlayUri).display?.());
      expect(queryByTestId(props.overlayTestID)).not.toBeNull();
    },
  );

  it('preserves committed A when a suspended B render is abandoned without another display', async () => {
    const suspended = new Promise<void>(() => {});
    const attemptedB = vi.fn();
    const displayed = vi.fn();
    function PendingSibling({ pending }: { pending: boolean }) {
      if (pending) {
        attemptedB();
        throw suspended;
      }
      return null;
    }
    function Board({ pending, revision = 0 }: { pending: boolean; revision?: number }) {
      return createElement(
        Suspense,
        { fallback: createElement('div', { 'data-testid': 'pending' }) },
        createElement(LayeredClimbImage, {
          overlayUri: pending ? 'file:///suspended-b.png' : 'file:///committed-a.png',
          overlayLoadKey: 'same-native-view:0',
          backgroundPaths: [],
          overlayTestID: 'committed-marker',
          displayIdentity: String(revision),
          onOverlayDisplay: displayed,
        }),
        createElement(PendingSibling, { pending }),
      );
    }
    const committedA = createElement(Board, { pending: false });
    const { container, queryByTestId, rerender } = render(committedA);
    act(() => latest('file:///committed-a.png').display?.());
    const originalImage = container.querySelector('img');
    expect(queryByTestId('committed-marker')).not.toBeNull();
    await act(async () => startTransition(() => rerender(createElement(Board, { pending: true }))));
    expect(attemptedB).toHaveBeenCalled();
    expect(queryByTestId('pending')).toBeNull();
    expect(queryByTestId('committed-marker')).not.toBeNull();
    // Force a metadata-only A render too; the abandoned attempt must not
    // become a new physical source just because React resumes this component.
    rerender(createElement(Board, { pending: false, revision: 1 }));
    expect(container.querySelector('img')).toBe(originalImage);
    expect(queryByTestId('committed-marker')).not.toBeNull();
    expect(displayed).toHaveBeenCalledExactlyOnceWith('same-native-view:0');
  });

  it.each(['retainPreviousOverlayFor', 'retainDisplayedOverlayFor'] as const)(
    'rejects a queued display for the previous %s when the native source is unchanged',
    (retentionIdentity) => {
      const displayed = vi.fn();
      const initial = {
        overlayUri: 'file:///shared-retention.png',
        overlayLoadKey: 'same:0',
        backgroundPaths: [],
        overlayTestID: 'retention-marker',
        onOverlayDisplay: displayed,
        [retentionIdentity]: 'board-a',
      };
      const { queryByTestId, rerender } = render(createElement(LayeredClimbImage, initial));
      const oldOverlay = latest(initial.overlayUri);
      rerender(createElement(LayeredClimbImage, { ...initial, [retentionIdentity]: 'board-b' }));
      act(() => oldOverlay.display?.());
      expect(queryByTestId(initial.overlayTestID)).toBeNull();
      expect(displayed).not.toHaveBeenCalled();
      act(() => latest(initial.overlayUri).display?.());
      expect(queryByTestId(initial.overlayTestID)).not.toBeNull();
      expect(displayed).toHaveBeenCalledExactlyOnceWith('same:0');
    },
  );

  it('requires native display of both backgrounds and holds before declaring a cold neighbour ready', () => {
    const readiness = vi.fn();
    const props = {
      overlayUri: 'file:///ready-holds.png',
      overlayLoadKey: 'ready:0',
      backgroundPaths: ['/ready-board.webp'],
      onArtReadinessChange: readiness,
    };
    const { rerender, unmount } = render(createElement(LayeredClimbImage, props));
    expect(readiness).toHaveBeenLastCalledWith(false);
    act(() => {
      latest('file:///ready-board.webp').load?.();
      latest(props.overlayUri).load?.();
      latest('file:///ready-board.webp').display?.();
    });
    expect(readiness).not.toHaveBeenCalledWith(true);
    act(() => latest(props.overlayUri).display?.());
    expect(readiness).toHaveBeenLastCalledWith(true);
    const stale = latest(props.overlayUri);
    rerender(createElement(LayeredClimbImage, { ...props, overlayLoadKey: 'ready:1' }));
    expect(readiness).toHaveBeenLastCalledWith(false);
    act(() => stale.display?.());
    expect(readiness).toHaveBeenLastCalledWith(false);
    act(() => latest(props.overlayUri).display?.());
    expect(readiness).toHaveBeenLastCalledWith(true);
    native.hidden = true;
    rerender(createElement(LayeredClimbImage, props));
    expect(readiness).toHaveBeenLastCalledWith(false);
    native.hidden = false;
    rerender(createElement(LayeredClimbImage, props));
    expect(readiness).toHaveBeenLastCalledWith(false);
    unmount();
    act(() => stale.display?.());
    expect(readiness).toHaveBeenLastCalledWith(false);
  });

  it('still waits for native backgrounds when the holds are explicitly unavailable', () => {
    const readiness = vi.fn();
    render(
      createElement(LayeredClimbImage, {
        overlayUri: null,
        overlayRequired: false,
        backgroundPaths: ['/fallback-board.webp'],
        onArtReadinessChange: readiness,
      }),
    );
    expect(readiness).toHaveBeenLastCalledWith(false);
    act(() => latest('file:///fallback-board.webp').load?.());
    expect(readiness).toHaveBeenLastCalledWith(false);
    act(() => latest('file:///fallback-board.webp').display?.());
    expect(readiness).toHaveBeenLastCalledWith(true);
  });

  it('restores displayed readiness after layout effects replay around retained native images', () => {
    const readiness = vi.fn();
    const props = {
      overlayUri: 'file:///retained-native-holds.png',
      overlayLoadKey: 'retained:0',
      overlayTestID: 'retained-native-marker',
      backgroundPaths: ['/retained-native-board.webp'],
      onArtReadinessChange: readiness,
    };
    const board = createElement(LayeredClimbImage, props);
    const { container, queryByTestId, rerender } = render(
      createElement(Activity, { mode: 'visible', children: board }),
    );
    act(() => {
      latest('file:///retained-native-board.webp').display?.();
      latest(props.overlayUri).display?.();
    });
    expect(readiness).toHaveBeenLastCalledWith(true);
    expect(queryByTestId(props.overlayTestID)).not.toBeNull();
    const originalImages = Array.from(container.querySelectorAll('img'));

    // Activity disconnects effects while retaining the native image instances,
    // reproducing the ownership replay without inventing another display event.
    rerender(createElement(Activity, { mode: 'hidden', children: board }));
    expect(readiness).toHaveBeenLastCalledWith(false);
    rerender(createElement(Activity, { mode: 'visible', children: board }));

    const revealedImages = Array.from(container.querySelectorAll('img'));
    expect(revealedImages).toHaveLength(originalImages.length);
    for (const [imageIndex, originalImage] of originalImages.entries()) {
      expect(revealedImages[imageIndex]).toBe(originalImage);
    }
    expect(readiness).toHaveBeenLastCalledWith(true);
    expect(queryByTestId(props.overlayTestID)).not.toBeNull();

    rerender(
      createElement(Activity, {
        mode: 'visible',
        children: createElement(LayeredClimbImage, { ...props, overlayLoadKey: 'retained:1' }),
      }),
    );
    expect(queryByTestId(props.overlayTestID)).toBeNull();
    act(() => latest(props.overlayUri).display?.());
    expect(queryByTestId(props.overlayTestID)).not.toBeNull();
  });

  it.each([true, false])('refuses an unresolved background layer when overlayRequired is %s', (overlayRequired) => {
    const readiness = vi.fn();
    const props = {
      overlayUri: overlayRequired ? 'file:///incomplete-holds.png' : null,
      overlayLoadKey: overlayRequired ? 'incomplete:0' : null,
      overlayRequired,
      backgroundPaths: ['/available-board.webp'],
      missingBackgroundCount: 1,
      onArtReadinessChange: readiness,
    };
    const { rerender } = render(createElement(LayeredClimbImage, props));
    act(() => {
      latest('file:///available-board.webp').display?.();
      if (props.overlayUri) {
        latest(props.overlayUri).display?.();
      }
    });
    expect(readiness).not.toHaveBeenCalledWith(true);

    // The resolved layer list was already displayed; clearing the missing-layer
    // barrier must publish readiness without requiring duplicate native events.
    rerender(createElement(LayeredClimbImage, { ...props, missingBackgroundCount: 0 }));
    expect(readiness).toHaveBeenLastCalledWith(true);
  });

  it.each([true, false])('waits for an actual background when overlayRequired is %s', (overlayRequired) => {
    const readiness = vi.fn();
    const props = {
      overlayUri: overlayRequired ? 'file:///backgroundless-holds.png' : null,
      overlayLoadKey: overlayRequired ? 'backgroundless:0' : null,
      overlayRequired,
      backgroundPaths: [] as string[],
      onArtReadinessChange: readiness,
    };
    const { rerender } = render(createElement(LayeredClimbImage, props));
    act(() => {
      if (props.overlayUri) {
        latest(props.overlayUri).display?.();
      }
    });
    expect(readiness).not.toHaveBeenCalledWith(true);

    rerender(createElement(LayeredClimbImage, { ...props, backgroundPaths: ['/resolved-board.webp'] }));
    expect(readiness).toHaveBeenLastCalledWith(false);
    act(() => latest('file:///resolved-board.webp').display?.());
    expect(readiness).toHaveBeenLastCalledWith(true);
  });

  it('waits for the first-paint reveal commit after native display', () => {
    const readiness = vi.fn();
    render(
      createElement(LayeredClimbImage, {
        overlayUri: 'file:///concealed-holds.png',
        overlayLoadKey: 'concealed:0',
        backgroundPaths: ['/concealed-board.webp'],
        revealWithOverlay: 'first-paint',
        onArtReadinessChange: readiness,
      }),
    );
    act(() => {
      latest('file:///concealed-board.webp').display?.();
      latest('file:///concealed-holds.png').display?.();
    });
    expect(readiness).not.toHaveBeenCalledWith(true);
    act(() => latest('file:///concealed-holds.png').load?.());
    expect(readiness).toHaveBeenLastCalledWith(true);
  });

  it('retains only this climb’s displayed holds while new-size artwork renders and decodes', () => {
    const props = {
      overlayUri: 'file:///old-width.png',
      overlayLoadKey: 'width:0',
      backgroundPaths: ['/board.webp'],
      retainDisplayedOverlayFor: 'board-and-climb-a',
    };
    const { container, rerender } = render(createElement(LayeredClimbImage, props));
    act(() => latest(props.overlayUri).display?.());
    rerender(createElement(LayeredClimbImage, { ...props, overlayUri: null }));
    expect(container.querySelector('img[src="file:///old-width.png"]')).not.toBeNull();
    const replacement = { ...props, overlayUri: 'file:///new-width.png', overlayLoadKey: 'width:1' };
    rerender(createElement(LayeredClimbImage, replacement));
    expect(latest(replacement.overlayUri).transition).toBe(0);
    act(() => latest(replacement.overlayUri).load?.());
    expect(container.querySelector('img[src="file:///old-width.png"]')).not.toBeNull();
    act(() => latest(replacement.overlayUri).display?.());
    expect(container.querySelector('img[src="file:///old-width.png"]')).toBeNull();
    rerender(
      createElement(LayeredClimbImage, {
        ...replacement,
        overlayUri: null,
        retainDisplayedOverlayFor: 'board-and-climb-b',
      }),
    );
    expect(container.querySelector('img[src="file:///new-width.png"]')).toBeNull();
  });

  it('preserves a cached display received before passive identity-reset effects', () => {
    function CachedBoard({ uri }: { uri: string | null }) {
      useLayoutEffect(() => {
        if (uri) {
          latest(uri).display?.();
        }
      }, [uri]);
      return createElement(LayeredClimbImage, {
        overlayUri: uri,
        overlayLoadKey: uri,
        backgroundPaths: ['/board.webp'],
        retainDisplayedOverlayFor: 'same-climb',
      });
    }
    const { container, rerender } = render(createElement(CachedBoard, { uri: 'file:///cached-width.png' }));
    rerender(createElement(CachedBoard, { uri: null }));
    expect(container.querySelector('img[src="file:///cached-width.png"]')).not.toBeNull();
  });
  it.each(['displayIdentity', 'paintedTestID', 'mirrored'] as const)(
    'accepts the real queued overlay display after only %s changes and reports the current capture',
    (metadata) => {
      const originalDisplayed = vi.fn();
      const currentDisplayed = vi.fn();
      const initial = {
        overlayUri: 'file:///holds.png',
        overlayLoadKey: '1:0',
        recyclingKey: 'same-native-image',
        backgroundPaths: ['/board.webp'],
        displayIdentity: 'opening-art',
        paintedTestID: metadata === 'displayIdentity' ? undefined : 'cpp-climb-painted-old',
        mirrored: false,
        onArtDisplayed: originalDisplayed,
      };
      const { rerender, queryByTestId } = render(createElement(LayeredClimbImage, initial));
      const actualQueuedOverlay = latest(initial.overlayUri);
      act(() => latest('file:///board.webp').display?.());
      const selected = {
        ...initial,
        displayIdentity: metadata === 'displayIdentity' ? 'visible-art' : initial.displayIdentity,
        paintedTestID: metadata === 'mirrored' ? 'cpp-climb-painted-current-mirrored' : 'cpp-climb-painted-current',
        mirrored: metadata === 'mirrored',
        onArtDisplayed: currentDisplayed,
      };
      rerender(createElement(LayeredClimbImage, selected));
      expect(queryByTestId(selected.paintedTestID)).toBeNull();
      act(() => actualQueuedOverlay.display?.());
      expect(queryByTestId(selected.paintedTestID)).not.toBeNull();
      expect(originalDisplayed).not.toHaveBeenCalled();
      expect(currentDisplayed).toHaveBeenCalledExactlyOnceWith('1:0');
    },
  );
  it('preserves genuine display of a still-mounted background when another required layer arrives', () => {
    const displayed = vi.fn();
    const initial = {
      overlayUri: 'file:///holds.png',
      overlayLoadKey: '1:0',
      backgroundPaths: ['/board.webp'],
      missingBackgroundCount: 1,
      paintedTestID: 'cpp-climb-painted-complete',
      onArtDisplayed: displayed,
    };
    const { rerender, queryByTestId } = render(createElement(LayeredClimbImage, initial));
    act(() => {
      latest('file:///board.webp').display?.();
      latest('file:///holds.png').display?.();
    });
    expect(queryByTestId(initial.paintedTestID)).toBeNull();
    expect(displayed).not.toHaveBeenCalled();
    rerender(
      createElement(LayeredClimbImage, {
        ...initial,
        backgroundPaths: ['/board.webp', '/kick.webp'],
        missingBackgroundCount: 0,
      }),
    );
    expect(queryByTestId(initial.paintedTestID)).toBeNull();
    act(() => latest('file:///kick.webp').load?.());
    expect(queryByTestId(initial.paintedTestID)).toBeNull();
    act(() => latest('file:///kick.webp').display?.());
    expect(queryByTestId(initial.paintedTestID)).not.toBeNull();
    expect(displayed).toHaveBeenCalledExactlyOnceWith('1:0');
  });
  it('accepts a queued background display from the same mounted image after the layer list expands', () => {
    const displayed = vi.fn();
    const initial = {
      overlayUri: 'file:///holds.png',
      overlayLoadKey: '1:0',
      backgroundPaths: ['/board.webp'],
      missingBackgroundCount: 1,
      paintedTestID: 'cpp-climb-painted-late-background',
      onArtDisplayed: displayed,
    };
    const { rerender, queryByTestId } = render(createElement(LayeredClimbImage, initial));
    const queuedBackground = latest('file:///board.webp');
    act(() => latest('file:///holds.png').display?.());
    rerender(
      createElement(LayeredClimbImage, {
        ...initial,
        backgroundPaths: ['/board.webp', '/kick.webp'],
        missingBackgroundCount: 0,
      }),
    );
    act(() => latest('file:///kick.webp').display?.());
    expect(queryByTestId(initial.paintedTestID)).toBeNull();
    act(() => queuedBackground.display?.());
    expect(queryByTestId(initial.paintedTestID)).not.toBeNull();
    expect(displayed).toHaveBeenCalledExactlyOnceWith('1:0');
  });
  it('rejects removed/readded background callbacks and requires display of the newly mounted same path', () => {
    const displayed = vi.fn();
    const initial = {
      overlayUri: 'file:///holds.png',
      overlayLoadKey: '1:0',
      backgroundPaths: ['/board.webp'],
      paintedTestID: 'cpp-climb-painted-remounted-background',
      onArtDisplayed: displayed,
    };
    const { rerender, queryByTestId } = render(createElement(LayeredClimbImage, initial));
    const removedBackground = latest('file:///board.webp');
    act(() => {
      removedBackground.display?.();
      latest('file:///holds.png').display?.();
    });
    expect(queryByTestId(initial.paintedTestID)).not.toBeNull();
    rerender(createElement(LayeredClimbImage, { ...initial, backgroundPaths: [], missingBackgroundCount: 1 }));
    rerender(createElement(LayeredClimbImage, initial));
    expect(queryByTestId(initial.paintedTestID)).toBeNull();
    act(() => removedBackground.display?.());
    expect(queryByTestId(initial.paintedTestID)).toBeNull();
    expect(displayed).toHaveBeenCalledTimes(1);
    act(() => latest('file:///board.webp').display?.());
    expect(queryByTestId(initial.paintedTestID)).not.toBeNull();
    expect(displayed).toHaveBeenCalledTimes(2);
  });
  it('requires a new actual overlay display after the same URI and load key unmount and remount', () => {
    const displayed = vi.fn();
    const props = {
      overlayUri: 'file:///holds.png',
      overlayLoadKey: '1:0',
      backgroundPaths: ['/board.webp'],
      paintedTestID: 'cpp-climb-painted-remounted-overlay',
      overlayTestID: 'cpp-climb-painted-remounted-overlay-overlay',
      onArtDisplayed: displayed,
    };
    const { rerender, queryByTestId } = render(createElement(LayeredClimbImage, props));
    const removedOverlay = latest(props.overlayUri);
    act(() => {
      latest('file:///board.webp').display?.();
      removedOverlay.display?.();
    });
    expect(queryByTestId(props.paintedTestID)).not.toBeNull();
    expect(queryByTestId(props.overlayTestID)).not.toBeNull();
    rerender(createElement(LayeredClimbImage, { ...props, overlayUri: null }));
    rerender(createElement(LayeredClimbImage, props));
    expect(queryByTestId(props.paintedTestID)).toBeNull();
    expect(queryByTestId(props.overlayTestID)).toBeNull();
    act(() => removedOverlay.display?.());
    expect(queryByTestId(props.paintedTestID)).toBeNull();
    expect(queryByTestId(props.overlayTestID)).toBeNull();
    expect(displayed).toHaveBeenCalledTimes(1);
    act(() => latest(props.overlayUri).display?.());
    expect(queryByTestId(props.paintedTestID)).not.toBeNull();
    expect(queryByTestId(props.overlayTestID)).not.toBeNull();
    expect(displayed).toHaveBeenCalledTimes(2);
  });
  it.each(['overlayLoadKey', 'recyclingKey'] as const)(
    'rejects queued display after actual %s changes at the same URI',
    (physicalIdentity) => {
      const displayed = vi.fn();
      const props = {
        overlayUri: 'file:///holds.png',
        overlayLoadKey: '1:0',
        recyclingKey: 'first',
        backgroundPaths: ['/board.webp'],
        paintedTestID: 'cpp-climb-painted-new-attempt',
        overlayTestID: 'cpp-climb-painted-new-attempt-overlay',
        onArtDisplayed: displayed,
      };
      const { rerender, queryByTestId } = render(createElement(LayeredClimbImage, props));
      const staleOverlay = latest(props.overlayUri);
      act(() => latest('file:///board.webp').display?.());
      rerender(
        createElement(LayeredClimbImage, {
          ...props,
          [physicalIdentity]: physicalIdentity === 'overlayLoadKey' ? '2:0' : 'second',
        }),
      );
      act(() => staleOverlay.display?.());
      expect(queryByTestId(props.paintedTestID)).toBeNull();
      expect(queryByTestId(props.overlayTestID)).toBeNull();
      expect(displayed).not.toHaveBeenCalled();
      act(() => latest(props.overlayUri).display?.());
      expect(queryByTestId(props.paintedTestID)).not.toBeNull();
      expect(queryByTestId(props.overlayTestID)).not.toBeNull();
      expect(displayed).toHaveBeenCalledExactlyOnceWith(physicalIdentity === 'overlayLoadKey' ? '2:0' : '1:0');
    },
  );
  it('rechecks unchanged genuinely displayed images only when the missing-layer barrier clears', () => {
    const displayed = vi.fn();
    const props = {
      overlayUri: 'file:///holds.png',
      overlayLoadKey: '1:0',
      backgroundPaths: ['/board.webp'],
      paintedTestID: 'cpp-climb-painted-no-missing-layer',
      onArtDisplayed: displayed,
    };
    const { rerender, queryByTestId } = render(
      createElement(LayeredClimbImage, { ...props, missingBackgroundCount: 1 }),
    );
    act(() => {
      latest('file:///board.webp').display?.();
      latest(props.overlayUri).display?.();
    });
    expect(queryByTestId(props.paintedTestID)).toBeNull();
    expect(displayed).not.toHaveBeenCalled();
    rerender(createElement(LayeredClimbImage, { ...props, missingBackgroundCount: 0 }));
    expect(queryByTestId(props.paintedTestID)).not.toBeNull();
    expect(displayed).toHaveBeenCalledExactlyOnceWith('1:0');
    rerender(createElement(LayeredClimbImage, { ...props, missingBackgroundCount: 0 }));
    expect(displayed).toHaveBeenCalledTimes(1);
  });
  it('exposes a selected-climb marker only after every current native image displays, and rejects stale callbacks after replacement', () => {
    const initial = {
      overlayUri: 'file:///first.png',
      overlayLoadKey: '1:0',
      backgroundPaths: ['/board.webp'],
      paintedTestID: 'cpp-climb-painted-owned-first',
    };
    const { rerender, queryByTestId } = render(createElement(LayeredClimbImage, initial));
    const stale = latest('file:///first.png');
    act(() => {
      latest('file:///first.png').load?.();
      latest('file:///board.webp').load?.();
    });
    expect(queryByTestId(initial.paintedTestID)).toBeNull();
    act(() => latest('file:///first.png').display?.());
    expect(queryByTestId(initial.paintedTestID)).toBeNull();
    act(() => latest('file:///board.webp').display?.());
    expect(queryByTestId(initial.paintedTestID)).not.toBeNull();
    const next = {
      ...initial,
      overlayUri: 'file:///second.png',
      overlayLoadKey: '2:0',
      paintedTestID: 'cpp-climb-painted-owned-second',
    };
    rerender(createElement(LayeredClimbImage, next));
    expect(queryByTestId(initial.paintedTestID)).toBeNull();
    expect(queryByTestId(next.paintedTestID)).toBeNull();
    act(() => stale.display?.());
    expect(queryByTestId(next.paintedTestID)).toBeNull();
    act(() => latest('file:///second.png').display?.());
    expect(queryByTestId(next.paintedTestID)).not.toBeNull();
    native.hidden = true;
    rerender(createElement(LayeredClimbImage, { ...next, displayIdentity: 'hidden' }));
    expect(queryByTestId(next.paintedTestID)).toBeNull();
    native.hidden = false;
    rerender(createElement(LayeredClimbImage, { ...next, displayIdentity: 'shown' }));
    expect(queryByTestId(next.paintedTestID)).toBeNull();
  });
  it('does not label missing or backgroundless artwork as a painted board', () => {
    const props = {
      overlayUri: 'file:///holds.png',
      overlayLoadKey: '1:0',
      backgroundPaths: [],
      paintedTestID: 'cpp-climb-painted-incomplete',
    };
    const { rerender, queryByTestId } = render(createElement(LayeredClimbImage, props));
    act(() => latest('file:///holds.png').display?.());
    expect(queryByTestId(props.paintedTestID)).toBeNull();
    rerender(
      createElement(LayeredClimbImage, { ...props, backgroundPaths: ['/board.webp'], missingBackgroundCount: 1 }),
    );
    act(() => latest('file:///board.webp').display?.());
    expect(queryByTestId(props.paintedTestID)).toBeNull();
  });
  it('binds mirror readiness to the actual transformed stack and reuses genuinely unchanged decoded images', () => {
    const base = {
      overlayUri: 'file:///holds.png',
      overlayLoadKey: '1:0',
      backgroundPaths: ['/board.webp'],
      paintedTestID: 'cpp-climb-painted-owned-climb',
      paintedExtraTestID: 'cpp-climb-local-mirror-owned-climb',
    };
    const { rerender, queryByTestId } = render(createElement(LayeredClimbImage, { ...base, mirrored: false }));
    act(() => {
      latest('file:///holds.png').display?.();
      latest('file:///board.webp').display?.();
    });
    expect(queryByTestId(base.paintedTestID)).not.toBeNull();
    expect(queryByTestId(base.paintedExtraTestID)).not.toBeNull();
    rerender(
      createElement(LayeredClimbImage, { ...base, mirrored: true, paintedTestID: `${base.paintedTestID}-mirrored` }),
    );
    expect(queryByTestId(base.paintedTestID)).toBeNull();
    expect(queryByTestId(`${base.paintedTestID}-mirrored`)).not.toBeNull();
    rerender(
      createElement(LayeredClimbImage, {
        ...base,
        mirrored: true,
        paintedTestID: `${base.paintedTestID}-mirrored`,
        paintedExtraTestID: undefined,
      }),
    );
    expect(queryByTestId(base.paintedExtraTestID)).toBeNull();
    expect(queryByTestId(`${base.paintedTestID}-mirrored`)).not.toBeNull();
  });
  it('keeps normal mirror changes on the original display identity without duplicate image reports', () => {
    const displayed = vi.fn();
    const props = {
      overlayUri: 'file:///holds.png',
      overlayLoadKey: '1:0',
      backgroundPaths: ['/board.webp'],
      displayIdentity: 'ordinary-art',
      onArtDisplayed: displayed,
    };
    const { rerender } = render(createElement(LayeredClimbImage, { ...props, mirrored: false }));
    act(() => {
      latest('file:///holds.png').display?.();
      latest('file:///board.webp').display?.();
    });
    expect(displayed).toHaveBeenCalledExactlyOnceWith('1:0');
    rerender(createElement(LayeredClimbImage, { ...props, mirrored: true }));
    act(() => {
      latest('file:///holds.png').display?.();
      latest('file:///board.webp').display?.();
    });
    expect(displayed).toHaveBeenCalledTimes(1);
    rerender(createElement(LayeredClimbImage, { ...props, mirrored: false }));
    expect(displayed).toHaveBeenCalledTimes(1);
  });
  it('requires display, not load, of every background and the exact overlay', () => {
    const displayed = vi.fn();
    render(
      createElement(LayeredClimbImage, {
        overlayUri: 'file:///holds.png',
        overlayLoadKey: '1:0',
        backgroundPaths: ['/board.webp', '/kick.webp'],
        onArtDisplayed: displayed,
      }),
    );
    act(() => {
      for (const event of native.events) {
        event.load?.();
      }
    });
    expect(displayed).not.toHaveBeenCalled();
    act(() => {
      latest('file:///holds.png').display?.();
      latest('file:///board.webp').display?.();
    });
    expect(displayed).not.toHaveBeenCalled();
    act(() => latest('file:///kick.webp').display?.());
    expect(displayed).toHaveBeenCalledExactlyOnceWith('1:0');
  });
  it('carries displayed unchanged backgrounds across recycled climbs, rejecting old overlay callbacks', () => {
    const displayed = vi.fn();
    const initial = {
      overlayUri: 'file:///same.png',
      overlayLoadKey: '1:0',
      backgroundPaths: ['/board.webp'],
      recyclingKey: 'first',
      onArtDisplayed: displayed,
    };
    const { rerender } = render(createElement(LayeredClimbImage, initial));
    const oldOverlay = latest('file:///same.png');
    act(() => latest('file:///board.webp').display?.());
    rerender(createElement(LayeredClimbImage, { ...initial, overlayLoadKey: '2:0', recyclingKey: 'second' }));
    act(() => oldOverlay.display?.());
    expect(displayed).not.toHaveBeenCalled();
    act(() => latest('file:///same.png').display?.());
    expect(displayed).toHaveBeenCalledExactlyOnceWith('2:0');
  });
  it('does not accept queued pre-hide display events when the same images remount', () => {
    const displayed = vi.fn();
    const props = {
      overlayUri: 'file:///holds.png',
      overlayLoadKey: '1:0',
      backgroundPaths: ['/board.webp'],
      onArtDisplayed: displayed,
    };
    const { rerender } = render(createElement(LayeredClimbImage, props));
    const stale = [...native.events];
    native.hidden = true;
    rerender(createElement(LayeredClimbImage, { ...props, displayIdentity: 'hidden' }));
    native.hidden = false;
    rerender(createElement(LayeredClimbImage, { ...props, displayIdentity: 'shown' }));
    act(() => {
      for (const event of stale) {
        event.display?.();
      }
    });
    expect(displayed).not.toHaveBeenCalled();
    act(() => {
      latest('file:///board.webp').display?.();
      latest('file:///holds.png').display?.();
    });
    expect(displayed).toHaveBeenCalledExactlyOnceWith('1:0');
  });
  it('retargets identical displayed images to a new climb without waiting for native events again', () => {
    const first = vi.fn();
    const second = vi.fn();
    const props = { overlayUri: 'file:///holds.png', overlayLoadKey: '1:0', backgroundPaths: ['/board.webp'] };
    const { rerender } = render(
      createElement(LayeredClimbImage, { ...props, displayIdentity: 'uuid-1', onArtDisplayed: first }),
    );
    act(() => {
      latest('file:///board.webp').display?.();
      latest('file:///holds.png').display?.();
    });
    expect(first).toHaveBeenCalledExactlyOnceWith('1:0');
    rerender(createElement(LayeredClimbImage, { ...props, displayIdentity: 'uuid-2', onArtDisplayed: second }));
    expect(second).toHaveBeenCalledExactlyOnceWith('1:0');
  });
});
