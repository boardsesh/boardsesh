// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { KILTER, climbsFor, preview, resetPreview, searchResults } from './no-board-preview-harness';
import { SEARCH_QUERY_DEBOUNCE_MS } from '../../../hooks/use-debounced-search-query';

beforeEach(resetPreview);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('keeps the inline field focused when results replace the board and clears back to the hero', () => {
  vi.useFakeTimers();
  searchResults.byName.pin = climbsFor(['Pinch Me']);
  render(preview([KILTER], true, undefined, true));
  const field = screen.getByRole('textbox');
  field.focus();
  fireEvent.change(field, { target: { value: 'pin' } });
  expect(screen.getByText('Jwb')).toBeTruthy();
  act(() => {
    vi.advanceTimersByTime(SEARCH_QUERY_DEBOUNCE_MS);
  });
  expect(screen.getByText('Climbs matching "pin"')).toBeTruthy();
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: '' } });
  expect(screen.getByText('Jwb')).toBeTruthy();
});

it('leaves search to the tab bar when available', () => {
  render(preview([KILTER], true, ''));
  expect(screen.queryByRole('textbox')).toBeNull();
});
