import { useCallback, useRef } from 'react';
import type { ViewInstance } from 'react-native';
import type { FlashListRef } from '@shopify/flash-list';
import type { PreviewListRow } from './workout-preview-sections';

/**
 * Scrolls a block card that was just added or opened until its bottom clears
 * the Start capsule and the tab bar, without pushing its header off the top.
 */
export function useRevealBlock(insets: { top: number; bottom: number }) {
  const listRef = useRef<FlashListRef<PreviewListRow>>(null);
  const screenRef = useRef<ViewInstance>(null);
  const headerRef = useRef<ViewInstance>(null);
  const insetsRef = useRef(insets);
  insetsRef.current = insets;

  const revealBlock = useCallback((cardView: ViewInstance) => {
    const header = headerRef.current;
    screenRef.current?.measureInWindow((_screenX, screenY, _screenWidth, screenHeight) => {
      header?.measureInWindow((_headerX, headerY) => {
        cardView.measureInWindow((_cardX, cardY, _cardWidth, cardHeight) => {
          const { top, bottom } = insetsRef.current;
          const hiddenBelow = cardY + cardHeight - (screenY + screenHeight - bottom);
          const roomAbove = cardY - (screenY + top);
          const scrollBy = Math.min(hiddenBelow, roomAbove);
          if (scrollBy <= 0) {
            return;
          }
          // Measured, because FlashList's `getAbsoluteLastScrollOffset()` is wrong
          // before the first scroll event and whenever the header changes height.
          const scrollOffset = screenY + top - headerY;
          listRef.current?.scrollToOffset({ offset: scrollOffset + scrollBy, animated: true });
        });
      });
    });
  }, []);

  return { listRef, screenRef, headerRef, revealBlock };
}
