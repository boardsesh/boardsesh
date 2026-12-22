// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { createElement, createRef, forwardRef, useImperativeHandle, type Ref } from 'react';

type NativeProps = Record<string, unknown> & { cameraPosition: { zoom: number } };
const native = vi.hoisted(() => ({
  platform: 'ios' as 'ios' | 'android',
  props: null as NativeProps | null,
  setCameraPosition: vi.fn(),
}));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return native.platform;
    },
  },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('../../gym-directory/GymMap', () => ({
  MapErrorBoundary: ({ children }: { children: unknown }) => children,
}));
vi.mock('../../gym-directory/native-maps', () => {
  const NativeView = forwardRef(function NativeView(props: Record<string, unknown>, ref: Ref<unknown>) {
    native.props = props as NativeProps;
    useImperativeHandle(ref, () => ({ setCameraPosition: native.setCameraPosition }));
    return createElement('div');
  });
  return { nativeMaps: { AppleMaps: { View: NativeView }, GoogleMaps: { View: NativeView } } };
});

import { GymMapCanvas, type GymMapCanvasHandle } from '../GymMapCanvas';
import { MAP_LOAD_TIMEOUT_MS } from '../../../lib/gym-map/native-camera';
import type { MapViewport } from '../../../lib/gym-map/map-viewport';

const WIDTH = 402;
// log2(402 / 256): how far Apple Maps' zoom sits below the 256-pt tile maths.
const IOS_OFFSET = Math.log2(WIDTH / 256);

function renderCanvas(overrides: { onSettle?: (viewport: MapViewport) => void; onUnavailable?: () => void } = {}) {
  const ref = createRef<GymMapCanvasHandle>();
  const onSettle = overrides.onSettle ?? vi.fn();
  const onUnavailable = overrides.onUnavailable ?? vi.fn();
  render(
    <GymMapCanvas
      ref={ref}
      initialCamera={{ latitude: 51.5, longitude: -0.12, zoom: 12 }}
      mapWidth={WIDTH}
      pins={[]}
      showsUserLocation={false}
      onSettle={onSettle}
      onPinPress={vi.fn()}
      onUnavailable={onUnavailable}
    />,
  );
  return { ref, onSettle, onUnavailable };
}

function moveEvent(zoom: number) {
  return { coordinates: { latitude: 51.5, longitude: -0.12 }, zoom, latitudeDelta: 0.05, longitudeDelta: 0.08 };
}

describe('GymMapCanvas on iOS: Apple Maps zoom is across the view width', () => {
  beforeEach(() => {
    native.platform = 'ios';
    native.setCameraPosition.mockClear();
  });

  it('opens Apple Maps at our zoom less log2(width / 256)', () => {
    renderCanvas();
    expect(native.props?.cameraPosition.zoom).toBeCloseTo(12 - IOS_OFFSET, 6);
    expect(native.props?.cameraPosition.zoom).not.toBeCloseTo(12, 2);
  });

  it('flies Apple Maps at our zoom less the offset', () => {
    const { ref } = renderCanvas();
    ref.current?.setCamera({ latitude: 51.52, longitude: -0.13, zoom: 14 });
    expect(native.setCameraPosition).toHaveBeenCalledWith({
      coordinates: { latitude: 51.52, longitude: -0.13 },
      zoom: expect.closeTo(14 - IOS_OFFSET, 6),
    });
  });

  it('reads Apple Maps settles back in our zoom', () => {
    const { onSettle } = renderCanvas();
    const onCameraMove = native.props?.onCameraMove as (event: unknown) => void;
    act(() => onCameraMove(moveEvent(11)));
    const viewport = vi.mocked(onSettle).mock.calls[0]?.[0];
    expect(viewport?.zoom).toBeCloseTo(11 + IOS_OFFSET, 6);
  });
});

describe('GymMapCanvas on Android: Google Maps loads late', () => {
  beforeEach(() => {
    native.platform = 'android';
    native.setCameraPosition.mockClear();
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps zoom as is: Google Maps uses 256 dp tiles', () => {
    const { ref } = renderCanvas();
    expect(native.props?.cameraPosition.zoom).toBe(12);
    ref.current?.setCamera({ latitude: 51.52, longitude: -0.13, zoom: 14 });
    expect(native.setCameraPosition).toHaveBeenLastCalledWith({
      coordinates: { latitude: 51.52, longitude: -0.13 },
      zoom: 14,
    });
  });

  it('replays the last camera move once the map has loaded', () => {
    const { ref } = renderCanvas();
    ref.current?.setCamera({ latitude: 1, longitude: 2, zoom: 5 });
    ref.current?.setCamera({ latitude: 51.52, longitude: -0.13, zoom: 14 });
    native.setCameraPosition.mockClear();
    act(() => (native.props?.onMapLoaded as () => void)());
    expect(native.setCameraPosition).toHaveBeenCalledTimes(1);
    expect(native.setCameraPosition).toHaveBeenCalledWith({
      coordinates: { latitude: 51.52, longitude: -0.13 },
      zoom: 14,
    });
  });

  it('gives up on a map that never loads and shows the list only', () => {
    const { onUnavailable } = renderCanvas();
    act(() => vi.advanceTimersByTime(MAP_LOAD_TIMEOUT_MS - 1));
    expect(onUnavailable).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onUnavailable).toHaveBeenCalledTimes(1);
  });

  it('keeps the map when it loads in time', () => {
    const { onUnavailable } = renderCanvas();
    act(() => (native.props?.onMapLoaded as () => void)());
    act(() => vi.advanceTimersByTime(MAP_LOAD_TIMEOUT_MS * 2));
    expect(onUnavailable).not.toHaveBeenCalled();
  });
});
