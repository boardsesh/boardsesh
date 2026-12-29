// @vitest-environment jsdom
import { detect, type Point } from '@boardsesh/active-holds';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LineUp } from '../../../lib/which-climb/board-line-up';
import { lightGuide } from '../../../lib/which-climb/light-guide';
import type { LitHoldTarget } from '../../../lib/which-climb/lit-targets';
import { scanLineUp } from '../../../lib/which-climb/scan-line-up';
import type { VideoGridFrame } from '../../../lib/which-climb/video-grid-frame';
import type { BoardOverVideoProps } from '../holds/BoardOverVideo';
import { FrameTitleContext, type Caption } from '../frame-title-context';
import { LightGrid } from '../LightGrid';

const app = vi.hoisted(() => ({ grid: null as BoardOverVideoProps | null, imageStyle: undefined as unknown }));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('expo-image', () => ({
  Image: ({ style }: { style: unknown }) => {
    app.imageStyle = style;
    return <i data-testid="decoded-frame" />;
  },
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children: ReactNode }) => <div data-testid="mask">{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../ReadableColumn', () => ({ ReadableColumn: ({ children }: { children: ReactNode }) => children }));
vi.mock('../../Button', async () => (await import('../../share-video/__tests__/fake-app')).controls.Button);
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../lib/hold-color-overrides', () => ({ useHoldColorOverrides: () => ({ overrides: {} }) }));
vi.mock('../holds/BoardOverVideo', () => ({
  BoardOverVideo: (props: BoardOverVideoProps) => {
    app.grid = props;
    return <div aria-label={props.label}>{props.children}</div>;
  },
}));

afterEach(cleanup);

const board = {
  key: 'mini',
  name: 'Mini',
  config: {
    boardName: 'moonboard',
    layoutId: 6,
    sizeId: 1,
    setIds: '1',
    angle: 40,
  },
} as const;

function mini(ids: number[]): LitHoldTarget {
  const lattice = Array.from({ length: 132 }, (_, index) => index + 1).map((id) => ({
    id,
    cx: 20 + ((id - 1) % 11) * 40,
    cy: 460 - Math.floor((id - 1) / 11) * 40,
    r: 14,
  }));
  return {
    board,
    label: board.name,
    generation: 1,
    rows: 12,
    lattice,
    allowedIds: new Set(ids),
    geometry: {
      family: 'moonboard',
      boardWidth: 440,
      boardHeight: 480,
      edgeLeft: 0,
      edgeRight: 440,
      edgeTop: 480,
      edgeBottom: 0,
      holdTargets: lattice.filter(({ id }) => ids.includes(id)),
    },
  };
}

function scan(ids: number[], emitters: number[], offset = 0, allowPair = false, caption: Caption | null = null) {
  const width = 440;
  const height = 780;
  const data = new Uint8ClampedArray(width * height * 4).fill(100);
  for (const { cx, cy } of mini(emitters).geometry.holdTargets) {
    data.set([255, 255, 255, 255], 4 * (width * (cy + 180) + cx + offset));
  }
  const frame = { width, height, data } as VideoGridFrame;
  // The outermost holds are cropped. A 180-pixel offset puts the lower taps past y = 1.
  const corners: LineUp['board'] = [
    [60, 60],
    [380, 60],
    [380, 420],
    [60, 420],
  ];
  const lineUp: LineUp = { board: corners, frame: corners.map(([x, y]) => [x / width, (y + 180) / width]) };
  const target = mini(ids);
  const show = (allowed: boolean, manual = false) => (
    <FrameTitleContext.Provider value={caption}>
      <LightGrid
        manualDirection={manual}
        target={target}
        scan={{ lineUp, frame }}
        allowPair={allowed}
        suggestions={() => <p>Frame suggestions</p>}
      >
        {(selected, evidence) => (
          <p data-testid="mode" data-mode={evidence ? 'scan' : 'manual'}>
            {selected.join(',')}
          </p>
        )}
      </LightGrid>
    </FrameTitleContext.Provider>
  );
  const view = render(show(allowPair));
  return {
    lineUp,
    chooseDirection: (manual: boolean) => view.rerender(show(allowPair, manual)),
    changeHistory: (allowed: boolean) => view.rerender(show(allowed)),
  };
}

const tap = (id: number) => act(() => app.grid!.onHold(id));

const reader = () => ({ pick: vi.fn(), inspect: vi.fn(), clear: vi.fn(), renderClimb: vi.fn() });

it('brings screenshot matching back when undo removes the direction controls', () => {
  const caption = reader();
  const editor = scan([1, 13, 25, 122], [], 0, false, caption);
  const action = () => screen.queryByText('Read screenshot');
  expect(action()).toBeTruthy();
  tap(1);
  tap(13);
  tap(25);
  editor.chooseDirection(true);
  expect(action()).toBeNull();
  for (let count = 0; count < 3; count++) {
    fireEvent.click(screen.getByText('Undo'));
  }
  fireEvent.click(screen.getByText('Read screenshot'));
  expect(caption.pick).toHaveBeenCalledOnce();
});

it('keeps manual directions and dim scans separate from title matching', () => {
  const editor = scan([1, 13, 25, 122], [1, 25, 122], 0, false, reader());
  editor.chooseDirection(true);
  expect(screen.queryByText('Read screenshot')).toBeNull();
  editor.chooseDirection(false);
  expect(screen.getByText('Read screenshot')).toBeTruthy();
  fireEvent.click(screen.getByText('Look for dim lights'));
  expect(screen.queryByText('Read screenshot')).toBeNull();
});

it('suggests only on untouched empty scans and restores suggestions after undo', () => {
  scan(
    Array.from({ length: 30 }, (_, index) => index + 1),
    [],
  );
  const suggestions = () => screen.queryByText('Frame suggestions');
  expect(suggestions()).toBeTruthy();
  fireEvent.click(screen.getByText('Look for dim lights'));
  expect(suggestions()).toBeNull();
  fireEvent.click(screen.getByText(/normal/i));
  expect(suggestions()).toBeTruthy();
  tap(1);
  expect(suggestions()).toBeNull();
  tap(1);
  expect(suggestions()).toBeNull();
  fireEvent.click(screen.getByText('Undo'));
  fireEvent.click(screen.getByText('Undo'));
  expect(suggestions()).toBeTruthy();
});

it('offers a strong pair to history only and drops that exception on a hand edit', () => {
  scan([1, 13, 25, 122], [1, 25], 0, true);
  expect(screen.queryByText('Frame suggestions')).toBeNull();
  expect(screen.getByTestId('mode').textContent).toBe('1,25');
  tap(13);
  expect(screen.getByTestId('mode').getAttribute('data-mode')).toBe('manual');
  tap(25);
  expect(screen.queryByTestId('mode')).toBeNull();
  expect(screen.getByText('Pick at least three holds to search.')).toBeTruthy();
});

it('keeps manual picks unchanged if history arrives before the last tap', () => {
  const { changeHistory } = scan([1, 13, 25, 122, 36], [1, 25]);
  tap(13);
  changeHistory(true);
  tap(122);
  tap(36);
  expect(screen.getByTestId('mode').textContent).toBe('13,36,122');
  for (let i = 0; i < 3; i++) {
    fireEvent.click(screen.getByText('Undo'));
  }
  expect(screen.getByTestId('mode').textContent).toBe('1,25');
});

it('keeps the corrected pair if history disappears until the last edit is undone', () => {
  const { changeHistory } = scan([1, 13, 25, 122], [1, 25], 0, true);
  tap(13);
  changeHistory(false);
  expect(screen.getByTestId('mode').textContent).toBe('1,13,25');
  expect(screen.getByTestId('mode').getAttribute('data-mode')).toBe('manual');
  fireEvent.click(screen.getByText('Undo'));
  expect(screen.queryByTestId('mode')).toBeNull();
});

it('scores the drawn projection on a portrait frame and lets the climber override and undo', () => {
  const { lineUp } = scan([1, 13, 25, 122], [1, 25, 122]);
  expect(app.grid!.lineUp).toBe(lineUp);
  const { fit, frameHeight } = app.grid!;
  expect(fit.left).toBeGreaterThan(0);
  expect(app.imageStyle).toEqual({
    position: 'absolute',
    left: fit.left,
    top: fit.top,
    width: fit.scale,
    height: fit.scale * frameHeight,
  });
  expect(screen.getByTestId('mask').contains(screen.getByTestId('decoded-frame'))).toBe(true);
  expect(screen.getByText('1,25,122')).toBeTruthy();
  expect(screen.getByTestId('mode').getAttribute('data-mode')).toBe('scan');
  expect(app.grid!.layers[0].spots).toHaveLength(9);
  tap(1);
  expect(screen.queryByText('1,25,122')).toBeNull();
  tap(13);
  fireEvent.click(screen.getByText('Look for dim lights'));
  expect(screen.getByText('13,25,122')).toBeTruthy();
  expect(screen.getByTestId('mode').getAttribute('data-mode')).toBe('manual');
  fireEvent.click(screen.getByText('Undo'));
  expect(screen.queryByText('13,25,122')).toBeNull();
  fireEvent.click(screen.getByText('Undo'));
  expect(screen.getByText('1,25,122')).toBeTruthy();
  expect(screen.getByTestId('mode').getAttribute('data-mode')).toBe('scan');
});

it('leaves an uninstalled cell out of both the threshold and the correction grid', () => {
  scan([13, 25, 122], [1, 25, 122]);
  expect(screen.getByText(/No clear lights/)).toBeTruthy();
  expect(app.grid!.holds.map(({ id }) => id)).toEqual([13, 25, 122]);
  expect(app.grid!.layers).toEqual([]);
});

it('does not expand the 40-pixel MoonBoard pitch around holes from missing kits', () => {
  // The 15-pixel reflections are outside a true window (10.8px), but inside a sparse one.
  scan([1, 25, 122], [1, 25, 122], 15);
  expect(screen.getByText(/No clear lights/)).toBeTruthy();
  expect(app.grid!.layers).toEqual([]);
});

it('uses the smaller pitch just beyond the top row on a steep wall', () => {
  const width = 820;
  const height = 1024;
  const data = new Uint8ClampedArray(width * height * 4).fill(95);
  // The reflection is ten pixels from F12, inside the window towards row 11 but outside the true pitch.
  data.set([255, 255, 255, 255], 4 * (width * 100 + 420));
  const image = { width, height, data };
  const anchors: Point[] = [
    [210, 100],
    [610, 100],
    [810, 900],
    [10, 900],
  ];
  const lineUp: LineUp = {
    board: [
      [20, 20],
      [420, 20],
      [420, 460],
      [20, 460],
    ],
    frame: anchors.map(([x, y]) => [x / width, y / width]),
  };
  const reference = detect(image, anchors, 12, 12, 1).find(({ holdId }) => holdId === 127)!;
  const first = scanLineUp(image, mini([127, 116, 126, 128]), lineUp).find(({ holdId }) => holdId === 127)!;
  expect(first.holdId).toBe(127);
  expect(first.score).toBeCloseTo(reference.score, 6);
});

it('allows hand picks on an unlit frame', () => {
  scan([13, 25, 122], []);
  expect(screen.getByText(/No clear lights/)).toBeTruthy();
  tap(13);
  tap(122);
  tap(25);
  expect(screen.getByText('13,25,122')).toBeTruthy();
});

it('uses the same tappable grid directly on a sparse board with no frame', () => {
  render(<LightGrid target={mini([13, 25, 122])}>{(ids) => <p>{ids.join(',')}</p>}</LightGrid>);
  expect(screen.queryByTestId('decoded-frame')).toBeNull();
  expect(screen.getByLabelText('Board map')).toBeTruthy();
  expect(screen.queryByText('Look for dim lights')).toBeNull();
  tap(13);
  tap(122);
  tap(25);
  expect(screen.getByText('13,25,122')).toBeTruthy();
});

it.each([
  ['moonboard', 6, 'below'],
  ['kilter', 1, 'centre'],
  ['kilter', 8, 'centre'],
  ['tension', 9, 'below'],
  ['tension', 10, 'inset'],
  ['tension', 11, 'inset'],
  ['soill', 1, 'centre'],
  ['woods', 1, 'led'],
] as const)('guides the alignment tap for %s layout %i', (boardName, layoutId, hint) => {
  expect(lightGuide({ boardName, layoutId })).toBe(hint);
});
