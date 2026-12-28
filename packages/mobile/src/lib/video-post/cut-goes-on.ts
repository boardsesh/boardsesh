// Whether a cut carries on with the app in the background. Only while the system keeps the app running in a way that
// keeps a cut going (`background-work`): iOS 26 with the GPU on a phone that can, or Android 14's job. Everywhere else
// the cut stops when the climber leaves and starts over when they are back, as it always did (`cut-again.ts`). Only
// while posting is on the shared card: a task that only checks videos ends with that check, cut or not.

import { useSyncExternalStore } from 'react';
import { keepsCutGoing } from '../../../modules/background-work/src/index';
import { postingWork } from '../background-work/shared-work';

export const cutGoesOnAway = (): boolean => postingWork.isOnCard() && keepsCutGoing();

export const subscribeCutGoesOn = postingWork.onCardChange;

/** While it is true, nothing has to tell the climber to keep Boardsesh open. */
export const useCutGoesOnAway = (): boolean => useSyncExternalStore(subscribeCutGoesOn, cutGoesOnAway, cutGoesOnAway);
