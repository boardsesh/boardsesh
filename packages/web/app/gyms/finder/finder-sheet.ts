'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The phone sheet's snap points, and the little JS WebKit needs around a CSS
 * scroll-snap sheet (spike 3, about 30 lines in the prototype):
 *
 * 1. Mark the scroller `data-snap="full"` at full, so the rows scroll there and
 *    move the sheet below it (the CSS reads the attribute).
 * 2. Re-apply the snap the climber chose after a resize. WebKit does not re-snap
 *    when the scroller grows (keyboard closing, rotation), and leaves the sheet
 *    between two snaps.
 * 3. Jump to full, instantly, when the search field takes focus. Otherwise iOS
 *    scrolls the locked document to show the field and it ends up above the screen.
 * 4. If iOS scrolled the document anyway, put it back once the keyboard settles.
 *
 * Everything here is a no-op in the floating-panel layout (desktop, or a phone on
 * its side): the scroller has no snap type there.
 */

export type SheetSnap = 'peek' | 'half' | 'full';

const SNAPS: readonly SheetSnap[] = ['peek', 'half', 'full'];
const SNAP_TOLERANCE_PX = 2;
/** A settle this soon after a resize is the resize's own scroll, not the climber's choice. */
const RESIZE_QUIET_MS = 800;
const SETTLE_MS = 150;

export const NEXT_SNAP: Readonly<Record<SheetSnap, SheetSnap>> = { peek: 'half', half: 'full', full: 'peek' };

export type SnapOffsets = Record<SheetSnap, number>;

/** The snap a scroll offset sits on, or null between two. */
export function snapAt(scrollTop: number, offsets: SnapOffsets): SheetSnap | null {
  return SNAPS.find((snap) => Math.abs(scrollTop - offsets[snap]) <= SNAP_TOLERANCE_PX) ?? null;
}

function isSheetLayout(scroller: HTMLElement): boolean {
  return getComputedStyle(scroller).scrollSnapType.includes('mandatory');
}

function readOffsets(scroller: HTMLElement): SnapOffsets {
  const offsetOf = (snap: SheetSnap) =>
    scroller.querySelector<HTMLElement>(`[data-snap-point="${snap}"]`)?.offsetTop ?? 0;
  return { peek: offsetOf('peek'), half: offsetOf('half'), full: offsetOf('full') };
}

export type FinderSheet = {
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  /** The snap the sheet rests on, for the handle's label. */
  snap: SheetSnap;
  /** The handle: peek → half → full → peek. */
  step: () => void;
  /** A pin tap at peek raises the sheet to half; it never pulls the sheet down. */
  raiseToHalf: () => void;
  /** A gym picked from the list: half from any snap, so its pin shows above the card. */
  settleAtHalf: () => void;
  /** The search field's focus handler (fix 3 above). */
  jumpToFull: () => void;
  /** Map pixels the sheet covers from the bottom; 0 in the floating-panel layout. */
  coveredHeight: () => number;
};

export function useFinderSheet(): FinderSheet {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const chosenSnap = useRef<SheetSnap>('peek');
  const lastResizeAt = useRef(0);
  const [snap, setSnap] = useState<SheetSnap>('peek');

  const moveTo = useCallback((target: SheetSnap, behavior: ScrollBehavior) => {
    const scroller = scrollerRef.current;
    if (!scroller || !isSheetLayout(scroller)) {
      return;
    }
    chosenSnap.current = target;
    scroller.scrollTo({ top: readOffsets(scroller)[target], behavior });
  }, []);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      const resting = snapAt(scroller.scrollTop, readOffsets(scroller));
      if (resting && Date.now() - lastResizeAt.current > RESIZE_QUIET_MS) {
        chosenSnap.current = resting;
        setSnap(resting);
      }
    };
    const onScroll = () => {
      const resting = snapAt(scroller.scrollTop, readOffsets(scroller));
      scroller.dataset.snap = resting ?? 'between';
      clearTimeout(settleTimer);
      settleTimer = setTimeout(settle, SETTLE_MS);
    };
    const resnap = () => {
      lastResizeAt.current = Date.now();
      requestAnimationFrame(() => {
        if (isSheetLayout(scroller)) {
          scroller.scrollTo({ top: readOffsets(scroller)[chosenSnap.current], behavior: 'instant' });
          scroller.dataset.snap = chosenSnap.current;
        }
      });
    };
    const restoreDocument = () => {
      if (window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
    };
    scroller.dataset.snap = 'peek';
    scroller.addEventListener('scroll', onScroll, { passive: true });
    const observer = new ResizeObserver(resnap);
    observer.observe(scroller);
    window.visualViewport?.addEventListener('resize', restoreDocument);
    return () => {
      clearTimeout(settleTimer);
      scroller.removeEventListener('scroll', onScroll);
      observer.disconnect();
      window.visualViewport?.removeEventListener('resize', restoreDocument);
    };
  }, []);

  const step = useCallback(() => moveTo(NEXT_SNAP[chosenSnap.current], 'smooth'), [moveTo]);
  const raiseToHalf = useCallback(() => {
    if (chosenSnap.current === 'peek') {
      moveTo('half', 'smooth');
    }
  }, [moveTo]);
  const settleAtHalf = useCallback(() => {
    if (chosenSnap.current !== 'half') {
      moveTo('half', 'smooth');
    }
  }, [moveTo]);
  const jumpToFull = useCallback(() => moveTo('full', 'instant'), [moveTo]);
  const coveredHeight = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !isSheetLayout(scroller)) {
      return 0;
    }
    const panel = scroller.querySelector<HTMLElement>('[data-finder-panel]');
    if (!panel) {
      return 0;
    }
    // Measured where the sheet is heading, so a camera move made while it
    // glides to half frames the gym for half, not for the snap it is leaving.
    const stillToScroll = readOffsets(scroller)[chosenSnap.current] - scroller.scrollTop;
    const coveredNow = scroller.getBoundingClientRect().bottom - panel.getBoundingClientRect().top;
    return Math.max(0, coveredNow + stillToScroll);
  }, []);

  return { scrollerRef, snap, step, raiseToHalf, settleAtHalf, jumpToFull, coveredHeight };
}
