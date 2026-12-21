// @vitest-environment jsdom
import { useRef } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NudgeEventContext } from '../nudge-analytics';
import { NudgeViewport, useNudgeViewport } from '../nudge-viewport';
import { useNudgeExposure } from '../use-nudge-exposure';

type ReportBounds = (x: number, y: number, width: number, height: number) => void;
const native = vi.hoisted(() => ({
  focused: true,
  active: true,
  generation: 1,
  route: {},
  scroll: () => {},
  foreground: () => {},
  measure: vi.fn<(report: ReportBounds) => void>(),
}));

vi.mock('expo-router', () => ({ useIsFocused: () => native.focused, useNavigation: () => native.route }));
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return native.active ? 'active' : 'background';
    },
    addEventListener: (_event: string, run: () => void) => {
      native.foreground = run;
      return { remove: vi.fn() };
    },
  },
  Dimensions: { get: () => ({ width: 320, height: 650 }) },
}));
vi.mock('../../auth-store', () => ({
  subscribeAuthCredentialGenerationChanges: () => () => {},
  captureAuthCredentialGeneration: () => native.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => native.generation === generation,
}));

const context: NudgeEventContext = {
  surface: 'similar_climbs',
  primaryAction: 'single_board',
  offersAllBoards: false,
  layoutId: 1,
  boardType: 'kilter',
  scopeKey: 'kilter:1:10',
  downloadedBoardCount: 0,
};
const shown = vi.fn();
function Offer({ offer = context }: { offer?: NudgeEventContext }) {
  const exposure = useNudgeExposure(offer, shown);
  return (
    <div
      ref={(element) => {
        exposure.viewRef.current = element
          ? ({ measureInWindow: native.measure } as unknown as typeof exposure.viewRef.current)
          : null;
      }}
    />
  );
}

function Drawer() {
  const bounds = useRef({ measureInWindow: (report: ReportBounds) => report(0, 200, 320, 300) });
  const viewport = useNudgeViewport(bounds as unknown as Parameters<typeof useNudgeViewport>[0]);
  native.scroll = viewport.onScroll;
  return (
    <NudgeViewport.Provider value={viewport}>
      <Offer />
    </NudgeViewport.Provider>
  );
}

beforeEach(() => {
  native.route = {};
  native.generation = 1;
  native.focused = true;
  native.active = true;
  native.measure.mockReset();
  shown.mockClear();
});
afterEach(cleanup);

describe('Similar Climbs exposure', () => {
  it('waits for drawer visibility and deduplicates remounts on the route', () => {
    native.measure.mockImplementation((report) => report(0, 470, 300, 100));
    render(<Drawer />);
    expect(shown).not.toHaveBeenCalled();
    native.measure.mockImplementation((report) => report(0, 400, 300, 100));
    act(native.scroll);
    act(native.scroll);
    expect(native.measure).toHaveBeenCalledTimes(2);
    cleanup();
    render(<Drawer />);
    expect(shown).toHaveBeenCalledTimes(1);
    cleanup();
    native.route = {};
    render(<Drawer />);
    expect(shown).toHaveBeenCalledTimes(2);
  });

  it('counts a different board and the return of online confirmation on the same route', () => {
    native.measure.mockImplementation((report) => report(0, 300, 300, 100));
    const { rerender } = render(<Offer />);
    const second = { ...context, scopeKey: 'kilter:1:19', primaryAction: 'armed' } as const;
    rerender(<Offer offer={second} />);
    rerender(<Offer offer={{ ...second, primaryAction: 'single_board' }} />);
    expect(shown.mock.calls.map(([offer]) => [offer.scopeKey, offer.primaryAction])).toEqual([
      ['kilter:1:10', 'single_board'],
      ['kilter:1:19', 'armed'],
      ['kilter:1:19', 'single_board'],
    ]);
    expect(new Set(shown.mock.calls.map(([offer]) => offer.nudgeExposureId)).size).toBe(3);
  });

  it('ignores stale callbacks after scrolling, foreground changes, account changes and unmount', () => {
    const reports: ReportBounds[] = [];
    native.measure.mockImplementation((report) => reports.push(report));
    const first = render(<Drawer />);
    act(native.scroll);
    reports[0](0, 300, 300, 100);
    native.active = false;
    reports[1](0, 300, 300, 100);
    native.active = true;
    act(native.foreground);
    native.generation += 1;
    reports[2](0, 300, 300, 100);
    first.rerender(<Drawer />);
    first.unmount();
    reports[3](0, 300, 300, 100);
    expect(shown).not.toHaveBeenCalled();
  });
});
