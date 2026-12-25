import { useSyncExternalStore } from 'react';
import { captureAuthCredentialGeneration, subscribeAuthCredentialGenerationChanges } from '../lib/auth-store';

/** Counts the accounts this phone has had. In a query key, so the next account never inherits an answer. */
export const useAuthGeneration = () =>
  useSyncExternalStore(subscribeAuthCredentialGenerationChanges, captureAuthCredentialGeneration);
