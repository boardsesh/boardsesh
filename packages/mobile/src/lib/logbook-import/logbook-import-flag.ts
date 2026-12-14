import { useFeatureFlag } from '../../providers/feature-flags-provider';

/**
 * "Bring your logbook" (the offer, the import list, the Home card and the
 * arrival replay). Positive and fail-closed: off, missing or unresolved is
 * today's app, because the backend refuses the same operations while its own
 * copy of the flag is off.
 */
export function useLogbookImportOnboardingEnabled(): boolean {
  return useFeatureFlag('logbook-import-onboarding') === true;
}
