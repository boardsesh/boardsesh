import { getAccountWipeEpoch, isSigningOut, OFFLINE_LOCAL_WRITE_BUDGET_MS } from '@boardsesh/offline-sync';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../lib/auth-store';

/** Capture once per tap, before queuing. A retry or a smaller fallback is still the same write. */
export function captureLocalWriteWindow() {
  const deadlineMs = Date.now() + OFFLINE_LOCAL_WRITE_BUDGET_MS;
  const generation = captureAuthCredentialGeneration();
  const accountEpoch = getAccountWipeEpoch();
  const assertCurrent = () => {
    if (isSigningOut() || getAccountWipeEpoch() !== accountEpoch || !isAuthCredentialGenerationCurrent(generation)) {
      throw new Error('Account changed while saving locally');
    }
  };
  assertCurrent();
  return { deadlineMs, assertCurrent };
}

export type LocalWriteWindow = ReturnType<typeof captureLocalWriteWindow>;
