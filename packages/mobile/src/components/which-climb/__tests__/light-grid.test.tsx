// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { VideoGridFrame } from '../../../lib/which-climb/video-grid-frame';
import { LightGrid } from '../LightGrid';

type TouchProps = {
  onPress: (event: { nativeEvent: { locationX: number; locationY: number } }) => void;
  onLayout: (event: { nativeEvent: { layout: { width: number; height: number } } }) => void;
};

vi.mock('react-native', async () => ({
  ...(await import('../../video-post/__tests__/fake-native')).reactNative,
  Pressable: function Touch({ onLayout, onPress }: TouchProps) {
    useEffect(() => onLayout({ nativeEvent: { layout: { width: 440, height: 480 } } }), []);
    return (
      <button
        data-testid="grid"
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
const tap = (x: number, y: number) => fireEvent.click(screen.getByTestId('grid'), { clientX: x, clientY: y });
function align(firstRow: number) {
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
    <LightGrid firstRow={firstRow} rows={12} frame={frame}>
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
