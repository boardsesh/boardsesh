import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { nativeMaps as Maps } from '../gym-directory/native-maps';
import { MapErrorBoundary } from '../gym-directory/GymMap';
import type { NativeMapPin } from '../../lib/gym-map/map-pins';
import {
  cameraMoveInOurZoom,
  MAP_LOAD_TIMEOUT_MS,
  nativeZoomOffset,
  toNativeZoom,
} from '../../lib/gym-map/native-camera';
import {
  CAMERA_SETTLE_MS,
  viewportFromCamera,
  type CameraMove,
  type MapViewport,
} from '../../lib/gym-map/map-viewport';

export type MapCamera = { latitude: number; longitude: number; zoom: number };

export type GymMapCanvasHandle = {
  /** Fly the camera; the screen has already offset it for the panel. */
  setCamera: (camera: MapCamera) => void;
};

export type GymMapCanvasProps = {
  /** In our zoom units (256-pt tiles); the canvas converts for Apple Maps. */
  initialCamera: MapCamera;
  /** The map's width in points: Apple Maps' zoom depends on it. */
  mapWidth: number;
  pins: readonly NativeMapPin[];
  /** The blue dot, once location is allowed. The system locate button stays off: ⌖ is ours. */
  showsUserLocation: boolean;
  /** Where the camera settled: on iOS when it stops, on Android 300 ms after the last move. */
  onSettle: (viewport: MapViewport) => void;
  onPinPress: (id: string) => void;
  onUnavailable: () => void;
  style?: StyleProp<ViewStyle>;
};

type NativeCameraPosition = { coordinates: { latitude: number; longitude: number }; zoom: number };

type NativeMapHandle = {
  setCameraPosition?: (config: NativeCameraPosition) => void;
};

const NativeCanvas = forwardRef<GymMapCanvasHandle, GymMapCanvasProps>(function NativeCanvas(
  { initialCamera, mapWidth, pins, showsUserLocation, onSettle, onPinPress, onUnavailable, style },
  ref,
) {
  const nativeRef = useRef<NativeMapHandle | null>(null);
  const assignNativeRef = useCallback((instance: unknown) => {
    nativeRef.current = (instance as NativeMapHandle | null) ?? null;
  }, []);
  const zoomOffset = nativeZoomOffset(Platform.OS, mapWidth);
  const zoomOffsetRef = useRef(zoomOffset);
  zoomOffsetRef.current = zoomOffset;
  // Google Maps can drop a move sent before it has loaded: the load replays the last one.
  const requestedCamera = useRef<NativeCameraPosition | null>(null);
  useImperativeHandle(ref, () => ({
    setCamera: ({ latitude, longitude, zoom }) => {
      const position = { coordinates: { latitude, longitude }, zoom: toNativeZoom(zoom, zoomOffsetRef.current) };
      requestedCamera.current = position;
      nativeRef.current?.setCameraPosition?.(position);
    },
  }));

  const onSettleRef = useRef(onSettle);
  onSettleRef.current = onSettle;
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (settleTimer.current) {
        clearTimeout(settleTimer.current);
      }
    },
    [],
  );
  // iOS reports once the camera stops; Google Maps reports every frame of a
  // pan, so the list and clusters wait for it to be still (never per frame).
  const handleCameraMove = useCallback((event: CameraMove) => {
    const viewport = viewportFromCamera(cameraMoveInOurZoom(event, zoomOffsetRef.current));
    if (!viewport) {
      return;
    }
    if (Platform.OS === 'ios') {
      onSettleRef.current(viewport);
      return;
    }
    if (settleTimer.current) {
      clearTimeout(settleTimer.current);
    }
    settleTimer.current = setTimeout(() => onSettleRef.current(viewport), CAMERA_SETTLE_MS);
  }, []);
  const handlePinPress = useCallback(
    (event: { id?: string }) => {
      if (event.id) {
        onPinPress(event.id);
      }
    },
    [onPinPress],
  );

  const appleAnnotations = useMemo(
    () =>
      Platform.OS === 'ios'
        ? pins.map((pin) => ({
            id: pin.id,
            coordinates: pin.coordinates,
            text: pin.text,
            backgroundColor: pin.backgroundColor,
            textColor: pin.textColor,
          }))
        : [],
    [pins],
  );
  // Android: default markers titled with the gym's name or "9 gyms" until the
  // board-letter icons are checked on a Pixel (ANDROID_PIN_LABELS in map-pins.ts).
  const googleMarkers = useMemo(
    () =>
      Platform.OS === 'android'
        ? pins.map((pin) => ({
            id: pin.id,
            coordinates: pin.coordinates,
            title: pin.title,
            snippet: pin.text,
            zIndex: pin.zIndex,
          }))
        : [],
    [pins],
  );
  // The opening camera only: later moves go through `setCamera`.
  const [cameraPosition] = useState<NativeCameraPosition>(() => ({
    coordinates: { latitude: initialCamera.latitude, longitude: initialCamera.longitude },
    zoom: toNativeZoom(initialCamera.zoom, zoomOffset),
  }));

  const onUnavailableRef = useRef(onUnavailable);
  onUnavailableRef.current = onUnavailable;
  const loaded = useRef(false);
  const loadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasGoogleView = Platform.OS === 'android' && Boolean(Maps?.GoogleMaps?.View);
  useEffect(() => {
    if (!Maps) {
      onUnavailableRef.current();
      return;
    }
    // Apple Maps has no load event; only Google Maps gets the watchdog.
    if (!hasGoogleView || loaded.current) {
      return;
    }
    loadTimer.current = setTimeout(() => {
      loadTimer.current = null;
      console.warn('[gym-map] Google Maps did not finish loading; showing the list only');
      onUnavailableRef.current();
    }, MAP_LOAD_TIMEOUT_MS);
    return () => {
      if (loadTimer.current) {
        clearTimeout(loadTimer.current);
        loadTimer.current = null;
      }
    };
  }, [hasGoogleView]);
  const handleMapLoaded = useCallback(() => {
    if (loaded.current) {
      return;
    }
    loaded.current = true;
    if (loadTimer.current) {
      clearTimeout(loadTimer.current);
      loadTimer.current = null;
    }
    if (requestedCamera.current) {
      nativeRef.current?.setCameraPosition?.(requestedCamera.current);
    }
  }, []);

  if (Platform.OS === 'ios' && Maps?.AppleMaps?.View) {
    const AppleView = Maps.AppleMaps.View;
    return (
      <AppleView
        ref={assignNativeRef}
        style={[styles.map, style]}
        cameraPosition={cameraPosition}
        annotations={appleAnnotations}
        properties={{ isMyLocationEnabled: showsUserLocation }}
        uiSettings={{ myLocationButtonEnabled: false }}
        onCameraMove={handleCameraMove}
        onAnnotationClick={handlePinPress}
      />
    );
  }
  if (Platform.OS === 'android' && Maps?.GoogleMaps?.View) {
    const GoogleView = Maps.GoogleMaps.View;
    return (
      <GoogleView
        ref={assignNativeRef}
        style={[styles.map, style]}
        cameraPosition={cameraPosition}
        markers={googleMarkers}
        properties={{ isMyLocationEnabled: showsUserLocation }}
        uiSettings={{ myLocationButtonEnabled: false, mapToolbarEnabled: false }}
        onCameraMove={handleCameraMove}
        onMarkerClick={handlePinPress}
        onMapLoaded={handleMapLoaded}
      />
    );
  }
  return null;
});

/**
 * The full-screen map's native view: board-letter pins and count bubbles
 * (iOS `annotations`), the blue dot, and camera settles. A map that throws
 * reports `onUnavailable`, and the screen lays out list-only.
 */
export const GymMapCanvas = memo(
  forwardRef<GymMapCanvasHandle, GymMapCanvasProps>(function GymMapCanvas(props, ref) {
    return (
      <MapErrorBoundary onUnavailable={props.onUnavailable}>
        <NativeCanvas ref={ref} {...props} />
      </MapErrorBoundary>
    );
  }),
);

const styles = StyleSheet.create({
  map: {
    flex: 1,
  },
});
