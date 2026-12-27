// Whether a cut carries on with the app in the background. iOS stops one that has no GPU there, so it counts only
// while the system keeps the app running with the GPU (iOS 26, a phone that can, `background-work`). Everywhere else
// the cut stops when the climber leaves and starts over when they are back, as it always did (`cut-again.ts`).

import { useSyncExternalStore } from 'react';
import { canUseGpu, isRunning, onRunningChange } from '../../../modules/background-work/src/index';

export const cutGoesOnAway = (): boolean => isRunning() && canUseGpu();

export const subscribeCutGoesOn = onRunningChange;

/** While it is true, nothing has to tell the climber to keep Boardsesh open. */
export const useCutGoesOnAway = (): boolean => useSyncExternalStore(subscribeCutGoesOn, cutGoesOnAway, cutGoesOnAway);
