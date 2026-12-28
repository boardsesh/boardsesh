// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { lightGuide } from '../../../lib/which-climb/light-guide';
import type { VideoGridFrame } from '../../../lib/which-climb/video-grid-frame';
import { LightGrid } from '../LightGrid';

type TouchProps = {
  testID: string;
  onPress: (event: { nativeEvent: { locationX: number; locationY: number } }) => void;
  onLayout: (event: { nativeEvent: { layout: { width: number; height: number } } }) => void;
};

vi.mock('react-native', async () => ({
  ...(await import('../../video-post/__tests__/fake-native')).reactNative,
  Pressable: function Touch({ onLayout, onPress, testID }: TouchProps) {
    useEffect(() => onLayout({ nativeEvent: { layout: { width: 440, height: 480 } } }), []);
    return (
      <button
        data-testid={testID}
        onClick={(event) => onPress({ nativeEvent: { locationX: event.clientX, locationY: event.clientY } })}
      />
    );
  },
}));
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('react-native-svg', () => ({ default: () => null, Circle: () => null }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../Button', async () => (await import('../../share-video/__tests__/fake-app')).controls.Button);
vi.mock('../../Stepper', () => ({ Stepper: () => null }));

afterEach(cleanup);
const tap = (x: number, y: number) => fireEvent.click(screen.getByTestId('light-grid'), { clientX: x, clientY: y });
function align(firstRow: number, allowedIds?: ReadonlySet<number>) {
  const data = new Uint8ClampedArray(440 * 480 * 4);
  for (let index = 0; index < data.length; index += 4) {
    data.set([100, 100, 100, 255], index);
  }
  for (const [x, y] of [
    [20, 20],
    [100, 380],
    [20, 460],
  ]) {
    data.set([255, 255, 255, 255], 4 * (440 * y + x));
  }
  const frame = { width: 440, height: 480, data } as VideoGridFrame;
  render(
    <LightGrid allowedIds={allowedIds} firstRow={firstRow} rows={12} frame={frame}>
      {(ids) => <p>{ids.join(',')}</p>}
    </LightGrid>,
  );
  const bottom = firstRow === 2 ? 420 : 460;
  tap(20, 20);
  tap(420, 20);
  tap(420, bottom);
  tap(20, bottom);
}

it('ignores row one on the 2020 Mini and allows manual picks after abstaining', () => {
  align(2);
  expect(screen.getByText(/No clear lights/)).toBeTruthy();
  tap(20, 460);
  tap(20, 20);
  tap(100, 380);
  expect(screen.queryByText('1,25,122')).toBeNull();
  tap(60, 420);
  expect(screen.getByText('13,25,122')).toBeTruthy();
  fireEvent.click(screen.getByText('Undo'));
  expect(screen.queryByText('13,25,122')).toBeNull();
});

it('includes row one on the 2025 Mini and resets alignment for manual mode', () => {
  align(1);
  expect(screen.getByText('1,25,122')).toBeTruthy();
  fireEvent.click(screen.getByText('No LEDs? Pick holds by hand'));
  expect(screen.getByText(/Tap A12/)).toBeTruthy();
  expect(screen.queryByText('1,25,122')).toBeNull();
});

it('drops uninstalled holds before counting lights and during corrections', () => {
  align(1, new Set([1, 25, 50]));
  expect(screen.getByText(/No clear lights/)).toBeTruthy();
  tap(20, 20);
  expect(screen.queryByText(/Selected holds/)).toBeNull();
});

const geometry = {
  boardWidth: 400,
  boardHeight: 440,
  edgeTop: 144,
  edgeBottom: 0,
  holdTargets: [
    { id: 0, cx: 20, cy: 20 },
    { id: 1400, cx: 380, cy: 20 },
    { id: 600, cx: 380, cy: 420 },
    { id: 13, cx: 20, cy: 420 },
    { id: 233, cx: 210, cy: 220 },
  ],
};
const frame = { width: 440, height: 480, data: new Uint8ClampedArray(440 * 480 * 4) } as VideoGridFrame;
const mapTap = (x: number, y: number) =>
  fireEvent.click(screen.getByTestId('light-reference'), { clientX: x, clientY: y });

it('uses a small unlit spray map directly when there are too few reference holds', () => {
  const sparse = { ...geometry, holdTargets: geometry.holdTargets.slice(0, 3) };
  render(
    <LightGrid geometry={sparse} guide={lightGuide({ boardName: 'spray', layoutId: 9 }, sparse)} frame={frame}>
      {(ids) => <p>{ids.join(',')}</p>}
    </LightGrid>,
  );
  expect(screen.getByText('Tap at least three holds to find the climb.')).toBeTruthy();
  mapTap(40, 40);
  mapTap(400, 40);
  mapTap(400, 440);
  expect(screen.getByText('0,600,1400')).toBeTruthy();
  fireEvent.click(screen.getByText('Undo'));
  expect(screen.queryByText('0,600,1400')).toBeNull();
});

it.each([
  ['kilter', 1, 'Tap the centre of the marked hold.'],
  ['kilter', 8, 'Tap the centre of the marked hold.'],
  ['tension', 9, 'Tap the LED hole below the marked hold.'],
  ['tension', 10, 'Tap the LED in the marked hold.'],
  ['tension', 11, 'Tap the LED in the marked hold.'],
  ['grasshopper', 1, 'Tap the LED for the marked hold.'],
] as const)('guides the alignment tap for %s layout %i', (boardName, layoutId, hint) => {
  const wall = { ...geometry, edgeBottom: 16 };
  render(
    <LightGrid geometry={wall} guide={lightGuide({ boardName, layoutId }, wall)} frame={frame}>
      {() => null}
    </LightGrid>,
  );
  expect(screen.getByText(hint)).toBeTruthy();
  fireEvent.click(screen.getByText('No LEDs? Pick holds by hand'));
  expect(screen.queryByText(hint)).toBeNull();
});

it('allows different corners and keeps explicit edits when changing sensitivity', () => {
  render(
    <LightGrid geometry={geometry} guide={lightGuide({ boardName: 'kilter', layoutId: 8 }, geometry)} frame={frame}>
      {(ids) => <p>{ids.join(',')}</p>}
    </LightGrid>,
  );
  fireEvent.click(screen.getByText('Choose different corners'));
  mapTap(40, 40);
  mapTap(400, 40);
  mapTap(400, 440);
  mapTap(40, 440);
  tap(40, 40);
  tap(400, 40);
  tap(400, 440);
  tap(40, 440);
  expect(screen.getByText(/No clear lights/)).toBeTruthy();
  tap(230, 240);
  tap(40, 40);
  tap(40, 440);
  fireEvent.click(screen.getByText('Look for dim lights'));
  expect(screen.getByText('0,13,233')).toBeTruthy();
  fireEvent.click(screen.getByText('No LEDs? Pick holds by hand'));
  expect(screen.queryByText('0,13,233')).toBeNull();
  expect(screen.getByTestId('light-reference')).toBeTruthy();
});
