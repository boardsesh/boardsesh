import { useCallback, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useIsFocused, useNavigation } from 'expo-router';
import { newExposureId } from './nudge-exposure-id';
import {
  captureAuthCredentialGeneration,
  isAuthCredentialGenerationCurrent,
  subscribeAuthCredentialGenerationChanges,
} from '../auth-store';
import type { NudgeEventContext } from './nudge-analytics';
import { useViewportExposure } from './use-viewport-exposure';

type Exposure = { offerKey: string; generation: number; nudgeExposureId?: string };

// A route owns its offers. Re-rendering or remounting a deferred drawer section
// for another climb on the same board is still the same opportunity.
const screens = new WeakMap<object, Map<string, Exposure>>();

export function useNudgeExposure(context: NudgeEventContext | null, onShown: (context: NudgeEventContext) => void) {
  const route = useNavigation();
  const focused = useIsFocused();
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

  const { viewRef, onLayout } = useViewportExposure(context !== null && focused, expose);

  return { viewRef, onLayout, expose, current };
}
