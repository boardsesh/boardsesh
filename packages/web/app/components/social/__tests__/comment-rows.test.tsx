/** Where the reader goes on when the next comments come in above the button, or don't. */
import { describe, it, expect, vi } from 'vite-plus/test';
import { fireEvent, render, screen, within } from '@testing-library/react';
import React, { createRef, useLayoutEffect } from 'react';
import type { NextPage } from '../comment-reads';
import CommentRows from '../comment-rows';

const rowsRef = createRef<HTMLDivElement>();
const rows = (count: number, nextPage: NextPage, hasMore = true) => (
  <CommentRows
    hasMore={hasMore}
    nextPage={nextPage}
    rowsRef={rowsRef}
    onLoadMore={() => undefined}
    moreLabel="Show more"
  >
    {Array.from({ length: count }, (_, index) => (
      <p key={index}>{`Comment ${index + 1}`}</p>
    ))}
  </CommentRows>
);
const button = () => screen.getByText('Show more');
const focused = () => (document.activeElement === document.body ? 'nothing' : document.activeElement?.textContent);

describe.each([
  ['with more after it', true],
  ['that is the last one', false],
])('a page %s', (_name, hasMore) => {
  it('takes a reader on the button to the first new comment', () => {
    const { rerender } = render(rows(3, 'idle'));
    button().focus();
    rerender(rows(3, 'loading'));
    rerender(rows(5, 'came', hasMore));
    expect(focused()).toBe('Comment 4');
  });

  it('does the same for one who gets to the button while it is loading', () => {
    const { rerender } = render(rows(3, 'idle'));
    rerender(rows(3, 'loading'));
    button().focus();
    rerender(rows(5, 'came', hasMore));
    expect(focused()).toBe('Comment 4');
  });

  it('does the same for one who looks at another window in the meantime', () => {
    const { rerender } = render(rows(3, 'loading'));
    button().focus();
    // The browser tells the button, and leaves it the focus.
    fireEvent.blur(button());
    rerender(rows(5, 'came', hasMore));
    expect(focused()).toBe('Comment 4');
  });

  it('leaves somebody alone who never was on the button', () => {
    const { rerender } = render(rows(3, 'loading'));
    rerender(rows(5, 'came', hasMore));
    expect(focused()).toBe('nothing');
  });

  it('leaves somebody alone who has left the button', () => {
    const { rerender } = render(rows(3, 'idle'));
    button().focus();
    rerender(rows(3, 'loading'));
    button().blur();
    rerender(rows(5, 'came', hasMore));
    expect(focused()).toBe('nothing');
  });
});

it('a page that could not be read leaves the reader on the button', () => {
  const { rerender } = render(rows(3, 'loading'));
  button().focus();
  // A refresh has brought one more in the meantime.
  rerender(rows(4, 'loading'));
  rerender(rows(4, 'idle'));
  expect(focused()).toBe('Show more');
});

it('a page leaves somebody alone who went to a field when a refresh took the button away', () => {
  const withField = (list: React.ReactElement) => (
    <>
      <input aria-label="Your comment" />
      {list}
    </>
  );
  const { rerender } = render(withField(rows(3, 'loading')));
  button().focus();
  rerender(withField(rows(4, 'loading', false)));
  screen.getByLabelText('Your comment').focus();
  rerender(withField(rows(4, 'came', false)));
  expect(document.activeElement).toBe(screen.getByLabelText('Your comment'));
});

it('forgets the reader once the button has gone with the last page', () => {
  const { rerender } = render(rows(3, 'loading'));
  button().focus();
  rerender(rows(5, 'came', false));
  (document.activeElement as HTMLElement).blur();

  // New comments bring the button back, and the next page comes in by itself.
  rerender(rows(6, 'came'));
  rerender(rows(6, 'loading'));
  rerender(rows(8, 'came', false));
  expect(focused()).toBe('nothing');
});

it('has moved the focus before anything else happens on the page', () => {
  const seen: unknown[] = [];
  // Runs after the layout effects of what is in it, and before every other effect.
  function Around({ children }: { children: React.ReactNode }) {
    useLayoutEffect(() => {
      seen.push(focused());
    });
    return children;
  }
  const { rerender } = render(<Around>{rows(3, 'loading')}</Around>);
  button().focus();
  rerender(<Around>{rows(5, 'came', false)}</Around>);
  expect(seen).toEqual(['nothing', 'Comment 4']);
});

it('the button shows that a page is on its way, and is never disabled, which would take the focus off it', () => {
  const { rerender } = render(rows(3, 'idle'));
  expect(button().getAttribute('aria-busy')).toBe('false');
  expect(within(button()).queryByRole('progressbar')).toBeNull();

  rerender(rows(3, 'loading'));
  expect(button().getAttribute('aria-busy')).toBe('true');
  expect(within(button()).getByRole('progressbar')).toBeTruthy();
  expect(button()).toHaveProperty('disabled', false);
});

it('a page does not scroll when it moves the focus', () => {
  const { rerender } = render(rows(3, 'loading'));
  button().focus();
  const focus = vi.spyOn(HTMLElement.prototype, 'focus');
  rerender(rows(5, 'came'));
  expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
  focus.mockRestore();
});
