import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { Gesture, type GestureType } from 'react-native-gesture-handler';
import { runOnJS, useAnimatedStyle, useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { clampViewportPan, focalZoomPan } from './tnut-corner-viewport';

/** At any zoom the photo can move a quarter of the frame, so two fingers can pan it before a pinch. */
export const SPRAY_PHOTO_MIN_PAN_TRAVEL = 0.25;

/** The detector remains untransformed: focal coordinates never feed back through the image. */
export function useSprayPhotoViewport(
  width: number,
  height: number,
  onInteractionChange?: (active: boolean) => void,
  panEnabled = true,
  failures: readonly MutableRefObject<GestureType | undefined>[] = [],
) {
  const zoom = useSharedValue(1);
  // Store the pan as a fraction of the image. A resize can render the photo,
  // overlays and hit targets at their new size in the same update without
  // borrowing one frame's pan in pixels from the previous orientation.
  const panFractionX = useSharedValue(0);
  const panFractionY = useSharedValue(0);
  const panX = useDerivedValue(() => panFractionX.value * width);
  const panY = useDerivedValue(() => panFractionY.value * height);
  const isPinching = useSharedValue(false),
    pinchStarted = useSharedValue(false),
    interactions = useSharedValue(0);
  const callback = useRef(onInteractionChange);
  callback.current = onInteractionChange;
  const mounted = useRef(true);
  const reportInteraction = useCallback((active: boolean) => {
    if (mounted.current) {
      callback.current?.(active);
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      callback.current?.(false);
    };
  }, []);
  const pointerCount = useSharedValue(0);
  useLayoutEffect(() => {
    pointerCount.value = 0;
  }, [width, height, pointerCount]);
  const pinchRef = useRef<GestureType | undefined>(undefined);
  const startZoom = useSharedValue(1),
    startScale = useSharedValue(1),
    startX = useSharedValue(0),
    startY = useSharedValue(0),
    focalX = useSharedValue(0),
    focalY = useSharedValue(0);
  const lastX = useSharedValue(0),
    lastY = useSharedValue(0),
    panning = useSharedValue(false);
  const lastTwoX = useSharedValue(0),
    lastTwoY = useSharedValue(0),
    twoFingerPanning = useSharedValue(false);
  const viewportGesture = useMemo(() => {
    const releasePinch = () => {
      'worklet';
      if (!isPinching.value) {
        return;
      }
      isPinching.value = false;
      interactions.value--;
      if (interactions.value === 0) {
        runOnJS(reportInteraction)(false);
      }
    };
    const pinch = Gesture.Pinch()
      .withRef(pinchRef)
      .onTouchesDown((event) => {
        if (event.numberOfTouches < 2 || isPinching.value) {
          return;
        }
        isPinching.value = true;
        interactions.value++;
        if (interactions.value === 1) {
          runOnJS(reportInteraction)(true);
        }
      })
      // iOS never begins a two-finger tap that doesn't pinch, so no onFinalize
      // comes to return the lock taken above.
      .onTouchesUp((event) => {
        if (event.numberOfTouches === 0 && !pinchStarted.value) {
          releasePinch();
        }
      })
      // A cancel covers every touch, though iOS still reports the count from before it.
      .onTouchesCancelled(() => {
        if (!pinchStarted.value) {
          releasePinch();
        }
      })
      .onStart((event) => {
        pinchStarted.value = true;
        if (!isPinching.value) {
          isPinching.value = true;
          interactions.value++;
          if (interactions.value === 1) {
            runOnJS(reportInteraction)(true);
          }
        }
        pointerCount.value = event.numberOfPointers;
        startZoom.value = zoom.value;
        startScale.value = event.scale || 1;
        startX.value = panFractionX.value * width;
        startY.value = panFractionY.value * height;
        focalX.value = event.focalX;
        focalY.value = event.focalY;
      })
      .onUpdate((event) => {
        // Android keeps pinch ACTIVE until the final finger lifts. Its focal then
        // jumps to the remaining finger; that is not a request to move the photo.
        const count = event.numberOfPointers;
        if (count < 2) {
          pointerCount.value = count;
          return;
        }
        if (count !== pointerCount.value) {
          pointerCount.value = count;
          startZoom.value = zoom.value;
          startScale.value = event.scale || 1;
          startX.value = panFractionX.value * width;
          startY.value = panFractionY.value * height;
          focalX.value = event.focalX;
          focalY.value = event.focalY;
          return;
        }
        const next = Math.max(1, Math.min(6, (startZoom.value * event.scale) / startScale.value));
        panFractionX.value =
          focalZoomPan(
            focalX.value,
            event.focalX,
            width,
            startZoom.value,
            next,
            startX.value,
            SPRAY_PHOTO_MIN_PAN_TRAVEL,
          ) / width;
        panFractionY.value =
          focalZoomPan(
            focalY.value,
            event.focalY,
            height,
            startZoom.value,
            next,
            startY.value,
            SPRAY_PHOTO_MIN_PAN_TRAVEL,
          ) / height;
        zoom.value = next;
      })
      .onFinalize(() => {
        pinchStarted.value = false;
        releasePinch();
      });
    const pan = Gesture.Pan()
      .maxPointers(1)
      .manualActivation(true)
      .onTouchesMove((_event, manager) => {
        if (panEnabled && zoom.value > 1 && !isPinching.value) {
          manager.activate();
        } else {
          manager.fail();
        }
      })
      .onStart((event) => {
        lastX.value = event.translationX;
        lastY.value = event.translationY;
        panning.value = true;
        interactions.value++;
        if (interactions.value === 1) {
          runOnJS(reportInteraction)(true);
        }
      })
      .onUpdate((event) => {
        const dx = event.translationX - lastX.value,
          dy = event.translationY - lastY.value;
        lastX.value = event.translationX;
        lastY.value = event.translationY;
        if (isPinching.value) {
          return;
        }
        panFractionX.value =
          clampViewportPan(panFractionX.value * width + dx, width, zoom.value, SPRAY_PHOTO_MIN_PAN_TRAVEL) / width;
        panFractionY.value =
          clampViewportPan(panFractionY.value * height + dy, height, zoom.value, SPRAY_PHOTO_MIN_PAN_TRAVEL) / height;
      })
      .onFinalize(() => {
        if (!panning.value) {
          return;
        }
        panning.value = false;
        interactions.value--;
        if (interactions.value === 0) {
          runOnJS(reportInteraction)(false);
        }
      });
    if (failures.length) {
      pan.requireExternalGestureToFail(...failures);
    }
    // A pinch only starts once the fingers spread or close, so a plain two-finger
    // drag would not move the photo. In the editors one finger draws or taps, which
    // leaves two fingers as the only way to pan. Once the pinch runs, it owns the pan.
    const twoFingerPan = Gesture.Pan()
      .minPointers(2)
      .maxPointers(2)
      .averageTouches(true)
      .onStart((event) => {
        lastTwoX.value = event.translationX;
        lastTwoY.value = event.translationY;
        twoFingerPanning.value = true;
        interactions.value++;
        if (interactions.value === 1) {
          runOnJS(reportInteraction)(true);
        }
      })
      .onUpdate((event) => {
        const dx = event.translationX - lastTwoX.value,
          dy = event.translationY - lastTwoY.value;
        lastTwoX.value = event.translationX;
        lastTwoY.value = event.translationY;
        if (!panEnabled || pinchStarted.value) {
          return;
        }
        panFractionX.value =
          clampViewportPan(panFractionX.value * width + dx, width, zoom.value, SPRAY_PHOTO_MIN_PAN_TRAVEL) / width;
        panFractionY.value =
          clampViewportPan(panFractionY.value * height + dy, height, zoom.value, SPRAY_PHOTO_MIN_PAN_TRAVEL) / height;
      })
      .onFinalize(() => {
        if (!twoFingerPanning.value) {
          return;
        }
        twoFingerPanning.value = false;
        interactions.value--;
        if (interactions.value === 0) {
          runOnJS(reportInteraction)(false);
        }
      });
    return Gesture.Simultaneous(pinch, pan, twoFingerPan);
  }, [
    width,
    height,
    panEnabled,
    failures,
    zoom,
    panFractionX,
    panFractionY,
    isPinching,
    pinchStarted,
    interactions,
    reportInteraction,
    startZoom,
    startScale,
    startX,
    startY,
    focalX,
    focalY,
    lastX,
    lastY,
    panning,
    pointerCount,
    lastTwoX,
    lastTwoY,
    twoFingerPanning,
  ]);
  const imageTransform = useAnimatedStyle(() => ({
    transform: [
      { translateX: panFractionX.value * width },
      { translateY: panFractionY.value * height },
      { scale: zoom.value },
    ],
  }));
  /** Back to the whole photo. */
  const resetViewport = useCallback(() => {
    zoom.value = 1;
    panFractionX.value = 0;
    panFractionY.value = 0;
  }, [zoom, panFractionX, panFractionY]);
  return {
    zoom,
    panX,
    panY,
    isPinching,
    interactions,
    reportInteraction,
    pinchRef,
    viewportGesture,
    imageTransform,
    resetViewport,
  };
}
