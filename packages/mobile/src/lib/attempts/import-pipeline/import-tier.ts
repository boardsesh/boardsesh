import type { Tier } from '@boardsesh/long-tasks';
import { importWork } from '../../background-work/shared-work';

const keepsGoing: Tier = { is: 'keeps-going', via: 'foreground-service' };
const needsApp: Tier = { is: 'needs-app-open' };

/**
 * Whether they can leave the app while videos come in. Yes only while Android's foreground service really runs for the
 * import: not while it is asked for, and not when it was refused. Always the app on an iPhone, which never asks. It
 * changes during a run, so follow `subscribeImportTier`. Notifications can be off: never promise that one shows.
 */
export const importTier = (): Tier => (importWork.isOnCard() ? keepsGoing : needsApp);
/** Hears when `importTier` may have changed. */
export const subscribeImportTier = importWork.onCardChange;
