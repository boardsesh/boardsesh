// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

import {
  SheetPresentationProvider,
  SHEET_SETTLE_MS,
  useSheetPresentation,
  type SheetCoordinator,
} from '../sheet-presentation-provider';

let sheets: SheetCoordinator;
function Capture() {
  sheets = useSheetPresentation();
  return null;
}
const sheet = (id: string, group = 'root', parentId?: string) => {
  const made = { present: vi.fn(), dismiss: vi.fn(), onDisplaced: vi.fn() };
  sheets.register({ id, group, parentId, ...made });
  return made;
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

describe('closing every sheet, for a page that opens over the app', () => {
  it('goes on only when they are all gone, wherever they were opened from', async () => {
    const [one, two, shut] = [sheet('one'), sheet('two', 'player'), sheet('shut', 'other')];
    open('one');
    open('two');
    const done = vi.fn();
    void sheets.dismissAllAndWait().then(done);
    expect([one.dismiss, two.dismiss, shut.dismiss].map(({ mock }) => mock.calls.length)).toEqual([1, 1, 0]);
    sheets.notifyFullyDismissed('one');
    await vi.advanceTimersByTimeAsync(0);
    expect(done).not.toHaveBeenCalled();
    sheets.notifyFullyDismissed('two');
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledOnce();
    // Or whoever opened them thinks they are up, and they come back later.
    expect([one.onDisplaced, two.onDisplaced, shut.onDisplaced].map(({ mock }) => mock.calls.length)).toEqual([
      1, 1, 0,
    ]);
    await vi.advanceTimersByTimeAsync(SHEET_SETTLE_MS * 3);
    expect([one.present, two.present].map(({ mock }) => mock.calls.length)).toEqual([1, 1]);
  });

  it('takes the ones inside a sheet along with it', async () => {
    const parent = sheet('parent');
    sheet('child', 'inside', 'parent');
    open('parent');
    open('child');
    void sheets.dismissAllAndWait();
    await vi.advanceTimersByTimeAsync(SHEET_SETTLE_MS * 3);
    expect(parent.dismiss).toHaveBeenCalledOnce();
    expect([sheets.isPresented('parent'), sheets.isPresented('child')]).toEqual([false, false]);
  });

  it('is done at once when there are none', async () => {
    sheet('shut');
    const done = vi.fn();
    void sheets.dismissAllAndWait().then(done);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledOnce();
  });
});
