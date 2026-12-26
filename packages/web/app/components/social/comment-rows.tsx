'use client';

import React, { useLayoutEffect, useRef } from 'react';
import Box from '@mui/material/Box';
import MuiButton from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import type { NextPage } from './comment-reads';

type CommentRowsProps = {
  /** One element per comment, keyed by it. */
  children: React.ReactNode;
  hasMore: boolean;
  nextPage: NextPage;
  /** On the element around the rows, for the list that has them. */
  rowsRef: React.RefObject<HTMLDivElement | null>;
  onLoadMore: () => void;
  moreLabel: string;
  /** On the box around the button, for a list that loads more by itself when the reader gets there. */
  markerRef?: React.Ref<HTMLDivElement>;
};

/** Comments or replies, and under them the button for the next ones. */
export default function CommentRows({
  children,
  hasMore,
  nextPage,
  rowsRef,
  onLoadMore,
  moreLabel,
  markerRef,
}: CommentRowsProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const lastRowRef = useRef<Element | null>(null);
  const wasOnButtonRef = useRef(false);

  // The new comments come in above the button, and with the last page the button goes.
  // Somebody who is on it then reads on at the first new comment. Anybody else stays where they are.
  // A layout effect, so the focus is there as soon as the comments are.
  useLayoutEffect(() => {
    if (nextPage === 'loading') {
      lastRowRef.current = rowsRef.current?.lastElementChild ?? null;
    }
    if (nextPage !== 'came') {
      return;
    }
    const firstNewRow = lastRowRef.current?.nextElementSibling;
    // A button that goes leaves the focus on the body.
    const isOnButton =
      wasOnButtonRef.current &&
      (document.activeElement === buttonRef.current || document.activeElement === document.body);
    if (isOnButton && firstNewRow instanceof HTMLElement) {
      firstNewRow.tabIndex = -1;
      firstNewRow.focus({ preventScroll: true });
    }
    if (!buttonRef.current) {
      wasOnButtonRef.current = false;
    }
  }, [nextPage, rowsRef]);

  return (
    <>
      <Box ref={rowsRef}>{children}</Box>
      {hasMore && (
        <Box ref={markerRef}>
          {/* Never disabled: that would take the focus away from it. */}
          <MuiButton
            ref={buttonRef}
            size="small"
            onClick={onLoadMore}
            onFocus={() => {
              wasOnButtonRef.current = true;
            }}
            onBlur={() => {
              // Another window in front doesn't count: the button still has the focus when the reader is back.
              wasOnButtonRef.current = document.activeElement === buttonRef.current;
            }}
            aria-busy={nextPage === 'loading'}
            endIcon={nextPage === 'loading' ? <CircularProgress size={16} color="inherit" /> : undefined}
            sx={{ textTransform: 'none', minHeight: 44, ml: -0.5 }}
          >
            {moreLabel}
          </MuiButton>
        </Box>
      )}
    </>
  );
}
