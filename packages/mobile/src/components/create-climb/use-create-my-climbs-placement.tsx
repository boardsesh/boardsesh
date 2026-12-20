import { useCallback, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { CreateMyClimbsStatusLine } from './CreateMyClimbsShelf';
import { myClimbsRowFits, myClimbsShelfReserve, type BoardBudget } from './create-drawer-layout';
import type { CreatorMyClimbs } from './use-creator-my-climbs';

type ScrollToEnd = { scrollToEnd: (options?: { animated?: boolean }) => void };

export type CreateMyClimbsPlacement = {
  /** What the closed row takes from the board's height budget. */
  myClimbsHeight: number;
  /** "My climbs · N" for the action bar's status line, when the row does not fit under the tools. */
  statusLine: ReactNode;
  /** The shelf's measuring and reveal callbacks. */
  onRowHeight: (height: number) => void;
  onToggled: (expanded: boolean) => void;
  onLayout: () => void;
};

/**
 * Where "My climbs" sits on step 1. The closed row is in the board's budget, so
 * step 1 still fits without a scroll. Opening it grows the page, which then
 * scrolls, and a tap that opens it brings the list into view (never a
 * persisted open on mount: that would scroll the board away the moment the
 * editor appears).
 *
 * The row is reserved under the tools only where it fits without pushing the
 * board onto its floor. Where it does not (a route on a small phone), "My
 * climbs · N" moves into the action bar's status line, which is on screen
 * already, and the row itself waits below the fold.
 */
export function useCreateMyClimbsPlacement(
  myClimbs: CreatorMyClimbs,
  boardBudget: Omit<BoardBudget, 'myClimbsHeight'>,
  scrollRef: RefObject<ScrollToEnd | null>,
): CreateMyClimbsPlacement {
  const [rowHeight, setRowHeight] = useState<number | undefined>(undefined);
  const onRowHeight = useCallback((height: number) => {
    setRowHeight((previous) => (previous === height ? previous : height));
  }, []);
  const revealRef = useRef(false);
  const onToggled = useCallback((expanded: boolean) => {
    revealRef.current = expanded;
  }, []);
  const loading = myClimbs.body.kind === 'loading';
  const onLayout = useCallback(() => {
    if (!revealRef.current) {
      return;
    }
    // Keep following while the list is still arriving: its rows grow the shelf.
    if (!loading) {
      revealRef.current = false;
    }
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  }, [loading, scrollRef]);

  const reserve = myClimbsShelfReserve(myClimbs.visible, rowHeight);
  const rowInline = myClimbsRowFits(boardBudget, reserve);
  const { expanded, toggle, visible, draftCount } = myClimbs;
  const reveal = useCallback(() => {
    if (expanded) {
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
      return;
    }
    // The open grows the shelf, and its layout scrolls it into view.
    revealRef.current = true;
    toggle();
  }, [expanded, toggle, scrollRef]);
  const statusLine = useMemo(
    () => (visible && !rowInline ? <CreateMyClimbsStatusLine draftCount={draftCount} onPress={reveal} /> : null),
    [visible, draftCount, rowInline, reveal],
  );

  return { myClimbsHeight: rowInline ? reserve : 0, statusLine, onRowHeight, onToggled, onLayout };
}
