// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

// UIKit drops a present that starts while another sheet is still on its way out, and nothing asks again.

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../lib/sheet-visibility-store', () => ({ publishSheetVisibility: vi.fn() }));

import { publishSheetVisibility } from '../../lib/sheet-visibility-store';
import { SheetPresentationProvider, useSheetPresentation, type SheetCoordinator } from '../sheet-presentation-provider';
import { LATE_DISMISS_HOLD_MS, SHEET_SETTLE_MS } from '../sheet-settle';

let sheets: SheetCoordinator;
function Capture() {
  sheets = useSheetPresentation();
  return null;
}
const sheet = (id: string) => {
  const made = { present: vi.fn(), dismiss: vi.fn(), onFullyDismissed: vi.fn() };
  return { ...made, unregister: sheets.register({ id, group: 'root', ...made }) };
};
const open = (id: string) => {
  sheets.setDesiredOpen(id, true);
  vi.advanceTimersByTime(SHEET_SETTLE_MS);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('__DEV__', false);
  render(
    <SheetPresentationProvider>
      <Capture />
    </SheetPresentationProvider>,
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('opens the next sheet only when a slow dismiss is really over', async () => {
  const [first, next] = [sheet('first'), sheet('next')];
  open('first');
  sheets.setDesiredOpen('next', true);
  const shown = vi.fn();
  void sheets.waitForPresentation('next').then(shown);
  vi.advanceTimersByTime(SHEET_SETTLE_MS + 100);
  // Who waits for the first one goes on at the ceiling, as before.
  expect(first.onFullyDismissed).toHaveBeenCalledOnce();
  expect(next.present).not.toHaveBeenCalled();
  sheets.notifyFullyDismissed('first');
  expect(next.present).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(SHEET_SETTLE_MS);
  expect(shown).toHaveBeenCalledWith({ status: 'presented' });
  await vi.advanceTimersByTimeAsync(LATE_DISMISS_HOLD_MS * 2);
  expect(next.present).toHaveBeenCalledOnce();
  expect(first.onFullyDismissed).toHaveBeenCalledOnce();
});

it('opens the same sheet again after its own slow dismiss', () => {
  const only = sheet('only');
  open('only');
  sheets.notifyClosed('only');
  vi.advanceTimersByTime(SHEET_SETTLE_MS);
  sheets.setDesiredOpen('only', true);
  expect(only.present).toHaveBeenCalledOnce();
  sheets.notifyFullyDismissed('only');
  expect(only.present).toHaveBeenCalledTimes(2);
});

it('opens anyway when the native signal never comes, also after the slow sheet unmounted', () => {
  const first = sheet('first');
  const next = sheet('next');
  open('first');
  sheets.setDesiredOpen('first', false);
  vi.advanceTimersByTime(SHEET_SETTLE_MS);
  first.unregister();
  sheets.setDesiredOpen('next', true);
  vi.advanceTimersByTime(LATE_DISMISS_HOLD_MS - 1);
  expect(next.present).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(next.present).toHaveBeenCalledOnce();
});

it('does not wait when the dismiss was on time', () => {
  sheet('first');
  const next = sheet('next');
  open('first');
  sheets.setDesiredOpen('next', true);
  sheets.notifyFullyDismissed('first');
  expect(next.present).toHaveBeenCalledOnce();
});

it('runs what has to wait for the sheet when it is gone, before the next one opens', () => {
  const steps: string[] = [];
  const first = sheet('first');
  first.onFullyDismissed.mockImplementation(() => {
    steps.push('settled');
    sheets.whenGone(() => steps.push('gone'));
  });
  const next = sheet('next');
  next.present.mockImplementation(() => steps.push('next'));
  open('first');
  sheets.setDesiredOpen('next', true);
  vi.advanceTimersByTime(SHEET_SETTLE_MS);
  expect(steps).toEqual(['settled']);
  vi.advanceTimersByTime(LATE_DISMISS_HOLD_MS);
  expect(steps).toEqual(['settled', 'gone', 'next']);
});

it('runs it at once when the dismiss was on time', () => {
  const gone = vi.fn();
  const first = sheet('first');
  first.onFullyDismissed.mockImplementation(() => sheets.whenGone(gone));
  open('first');
  sheets.setDesiredOpen('first', false);
  sheets.notifyFullyDismissed('first');
  expect(gone).toHaveBeenCalledOnce();
});

it('says a sheet is on the screen until a slow dismiss is over', () => {
  sheet('only');
  open('only');
  sheets.setDesiredOpen('only', false);
  vi.advanceTimersByTime(SHEET_SETTLE_MS);
  expect(publishSheetVisibility).toHaveBeenLastCalledWith(true);
  sheets.notifyFullyDismissed('only');
  expect(publishSheetVisibility).toHaveBeenLastCalledWith(false);
});

it('opens the next sheet also when what waited for this one throws', () => {
  const first = sheet('first');
  first.onFullyDismissed.mockImplementation(() =>
    sheets.whenGone(() => {
      throw new Error('broken');
    }),
  );
  const next = sheet('next');
  open('first');
  sheets.setDesiredOpen('next', true);
  vi.advanceTimersByTime(SHEET_SETTLE_MS);
  expect(() => vi.advanceTimersByTime(LATE_DISMISS_HOLD_MS)).toThrow('broken');
  expect(next.present).toHaveBeenCalledOnce();
});
