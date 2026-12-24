import { useCallback, useContext, useEffect, useRef } from 'react';
import { AppState, Dimensions, type View } from 'react-native';
import { NudgeViewport } from './nudge-viewport';

/**
 * Calls `onExposed` once at least half of a view's width and height is on
 * screen, inside the scroll surface the nearest `NudgeViewport` describes (the
 * whole window without one). A view that mounts below the fold counts only when
 * the climber scrolls to it. Put `viewRef` and `onLayout` on the view.
 *
 * It fires once per `enabled` / `onExposed` pair and then stops measuring.
 */
export function useViewportExposure(enabled: boolean, onExposed: () => void) {
  const viewport = useContext(NudgeViewport);
  const viewRef = useRef<React.ComponentRef<typeof View>>(null);
  const measureRef = useRef<(() => void) | null>(null);
  const onLayout = useCallback(() => measureRef.current?.(), []);
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let disposed = false;
    let revision = 0;
    let unsubscribe: (() => void) | undefined;
    const measure = () => {
      const ticket = ++revision;
      if (disposed || AppState.currentState !== 'active') {
        return;
      }
      const check = (left: number, top: number, width: number, height: number) => {
        if (disposed || ticket !== revision) {
          return;
        }
        viewRef.current?.measureInWindow((x, y, viewWidth, viewHeight) => {
          if (
            disposed ||
            ticket !== revision ||
            viewWidth <= 0 ||
            viewHeight <= 0 ||
            AppState.currentState !== 'active'
          ) {
            return;
          }
          const screen = Dimensions.get('window');
          const visibleWidth = Math.min(x + viewWidth, left + width, screen.width) - Math.max(x, left, 0);
          const visibleHeight = Math.min(y + viewHeight, top + height, screen.height) - Math.max(y, top, 0);
          if (visibleWidth >= viewWidth / 2 && visibleHeight >= viewHeight / 2) {
            onExposed();
            unsubscribe?.();
            measureRef.current = null;
          }
        });
      };
      if (viewport?.bounds) {
        viewport.bounds.current?.measureInWindow(check);
      } else {
        const screen = Dimensions.get('window');
        check(0, 0, screen.width, screen.height);
      }
    };
    measureRef.current = measure;
    unsubscribe = viewport?.subscribe(measure);
    const subscription = AppState.addEventListener('change', measure);
    measure();
    return () => {
      disposed = true;
      measureRef.current = null;
      unsubscribe?.();
      subscription.remove();
    };
  }, [enabled, onExposed, viewport]);

  return { viewRef, onLayout };
}
