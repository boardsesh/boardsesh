// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import type { ViewInstance } from 'react-native';
import type { FlashListRef } from '@shopify/flash-list';
import { describe, expect, it, vi } from 'vitest';
import type { PreviewListRow } from '../workout-preview-sections';
import { useRevealBlock } from '../use-reveal-block';

const SCREEN_HEIGHT = 800;
const INSETS = { top: 100, bottom: 200 };

/** A view at a window position, the way `measureInWindow` reports it. */
function viewAt(top: number, height: number): ViewInstance {
  const measureInWindow = (report: (x: number, y: number, width: number, height: number) => void) =>
    report(0, top, 360, height);
  return { measureInWindow } as unknown as ViewInstance;
}

/** Reveals a card that starts `cardTop` into the header of a list scrolled by `scrolled`. */
function reveal({ scrolled, cardTop, cardHeight }: { scrolled: number; cardTop: number; cardHeight: number }) {
  const scrollToOffset = vi.fn();
  // What FlashList reports after a card has grown the header: not where the list is.
  const getAbsoluteLastScrollOffset = () => scrolled + 900;
  const { result } = renderHook(() => useRevealBlock(INSETS));
  const headerTop = INSETS.top - scrolled;
  result.current.screenRef.current = viewAt(0, SCREEN_HEIGHT);
  result.current.headerRef.current = viewAt(headerTop, 2000);
  result.current.listRef.current = {
    scrollToOffset,
    getAbsoluteLastScrollOffset,
  } as unknown as FlashListRef<PreviewListRow>;
  result.current.revealBlock(viewAt(headerTop + cardTop, cardHeight));
  return scrollToOffset;
}

describe('useRevealBlock', () => {
  it('puts a tall card under the top bar from a list that has not scrolled', () => {
    const scrollToOffset = reveal({ scrolled: 0, cardTop: 450, cardHeight: 700 });
    expect(scrollToOffset).toHaveBeenCalledExactlyOnceWith({ offset: 450, animated: true });
  });

  it('puts a tall card under the top bar from a scrolled list', () => {
    const scrollToOffset = reveal({ scrolled: 250, cardTop: 450, cardHeight: 700 });
    expect(scrollToOffset).toHaveBeenCalledExactlyOnceWith({ offset: 450, animated: true });
  });

  it('scrolls a short card only until its bottom clears the bottom bar', () => {
    const scrollToOffset = reveal({ scrolled: 0, cardTop: 450, cardHeight: 100 });
    expect(scrollToOffset).toHaveBeenCalledExactlyOnceWith({ offset: 50, animated: true });
  });

  it('leaves a card that is already in view alone', () => {
    expect(reveal({ scrolled: 0, cardTop: 50, cardHeight: 100 })).not.toHaveBeenCalled();
  });
});
