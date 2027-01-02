// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

// Android and web never say when a sheet has gone, so the ceiling is how every dismiss ends there. Waiting longer for a
// signal that never comes would slow each step from one sheet to the next.

const platform = vi.hoisted(() => ({ OS: 'android' }));
vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('../../lib/sheet-visibility-store', () => ({ publishSheetVisibility: vi.fn() }));

import { publishSheetVisibility } from '../../lib/sheet-visibility-store';
import { SheetPresentationProvider, useSheetPresentation, type SheetCoordinator } from '../sheet-presentation-provider';
import { SHEET_SETTLE_MS } from '../sheet-settle';

let sheets: SheetCoordinator;
function Capture() {
  sheets = useSheetPresentation();
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('__DEV__', false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(['android', 'web'])('does not wait longer after the ceiling on %s', (os) => {
  platform.OS = os;
  render(
    <SheetPresentationProvider>
      <Capture />
    </SheetPresentationProvider>,
  );
  const gone = vi.fn();
  const next = { present: vi.fn(), dismiss: vi.fn() };
  const first = { present: vi.fn(), dismiss: vi.fn(), onFullyDismissed: () => sheets.whenGone(gone) };
  sheets.register({ id: 'first', group: 'root', ...first });
  sheets.register({ id: 'next', group: 'root', ...next });
  const open = (id: string, isOpen: boolean) => {
    sheets.setDesiredOpen(id, isOpen);
    vi.advanceTimersByTime(SHEET_SETTLE_MS);
  };

  open('first', true);
  sheets.setDesiredOpen('next', true);
  vi.advanceTimersByTime(SHEET_SETTLE_MS - 1);
  expect(next.present).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(gone).toHaveBeenCalledOnce();
  expect(next.present).toHaveBeenCalledOnce();

  vi.advanceTimersByTime(SHEET_SETTLE_MS);
  open('next', false);
  expect(publishSheetVisibility).toHaveBeenLastCalledWith(false);
});
