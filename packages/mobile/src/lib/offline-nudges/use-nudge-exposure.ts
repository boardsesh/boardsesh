import { useCallback, useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState, Dimensions, type View } from 'react-native';
import { useIsFocused, useNavigation } from 'expo-router';
import { newExposureId } from './nudge-exposure-id';
import {
  captureAuthCredentialGeneration,
  isAuthCredentialGenerationCurrent,
  subscribeAuthCredentialGenerationChanges,
} from '../auth-store';
import type { NudgeEventContext } from './nudge-analytics';
import { NudgeViewport } from './nudge-viewport';

type Exposure = { offerKey: string; generation: number; nudgeExposureId?: string };

// A route owns its offers. Re-rendering or remounting a deferred drawer section
// for another climb on the same board is still the same opportunity.
const screens = new WeakMap<object, Map<string, Exposure>>();

export function useNudgeExposure(context: NudgeEventContext | null, onShown: (context: NudgeEventContext) => void) {
  const route = useNavigation();
  const focused = useIsFocused();
  const viewport = useContext(NudgeViewport);
  const viewRef = useRef<React.ComponentRef<typeof View>>(null);
  const generation = useSyncExternalStore(subscribeAuthCredentialGenerationChanges, captureAuthCredentialGeneration);
  const current = useCallback(() => isAuthCredentialGenerationCurrent(generation), [generation]);

  // A tap is direct evidence, including when native layout measurement has
  // not returned yet. Repeated callbacks recover the original exposure ID.
  const expose = useCallback(() => {
    if (!context || !focused || !current() || AppState.currentState !== 'active') {
      return undefined;
    }
    const offers = screens.get(route) ?? new Map<string, Exposure>();
    const previous = offers.get(context.surface);
    const offerKey = JSON.stringify([context.scopeKey, context.primaryAction, context.offersAllBoards]);
    if (previous?.offerKey === offerKey && previous.generation === generation) {
      return previous.nudgeExposureId;
    }
    const nudgeExposureId = newExposureId();
    offers.set(context.surface, { generation, offerKey, nudgeExposureId });
    screens.set(route, offers);
    onShown({ ...context, nudgeExposureId });
    return nudgeExposureId;
  }, [context, current, focused, generation, onShown, route]);

  const measureRef = useRef<(() => void) | null>(null);
  const onLayout = useCallback(() => measureRef.current?.(), []);
  useEffect(() => {
    if (!context || !focused) {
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
        viewRef.current?.measureInWindow((x, y, cardWidth, cardHeight) => {
          if (
            disposed ||
            ticket !== revision ||
            cardWidth <= 0 ||
            cardHeight <= 0 ||
            AppState.currentState !== 'active'
          ) {
            return;
          }
          const screen = Dimensions.get('window');
          const visibleWidth = Math.min(x + cardWidth, left + width, screen.width) - Math.max(x, left, 0);
          const visibleHeight = Math.min(y + cardHeight, top + height, screen.height) - Math.max(y, top, 0);
          if (visibleWidth >= cardWidth / 2 && visibleHeight >= cardHeight / 2) {
            expose();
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
  }, [context, expose, focused, viewport]);

  return { viewRef, onLayout, expose, current };
}
