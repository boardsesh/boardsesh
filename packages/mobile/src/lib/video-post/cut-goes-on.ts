// Whether a cut carries on with the app in the background. Only while the system keeps the app running in a way that
// keeps a cut going (`background-work`): iOS 26 with the GPU on a phone that can, or Android 14's job. Everywhere else
// the cut stops when the climber leaves and starts over when they are back, as it always did (`cut-again.ts`).

import { useSyncExternalStore } from 'react';
import { isRunning, keepsCutGoing, onRunningChange } from '../../../modules/background-work/src/index';

export const cutGoesOnAway = (): boolean => isRunning() && keepsCutGoing();

export const subscribeCutGoesOn = onRunningChange;

/** While it is true, nothing has to tell the climber to keep Boardsesh open. */
export const useCutGoesOnAway = (): boolean => useSyncExternalStore(subscribeCutGoesOn, cutGoesOnAway, cutGoesOnAway);
