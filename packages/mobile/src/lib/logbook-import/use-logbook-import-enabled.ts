import { useFeatureFlag } from '../../providers/feature-flags-provider';

/**
 * "Bring your logbook" (`/import-logbook` and the entry points that open it).
 * Positive and fail-closed: off, missing or unresolved is today's app, with
 * Connected apps and the link prompt as they were.
 */
export function useLogbookImportEnabled(): boolean {
  return useFeatureFlag('logbook-import-onboarding') === true;
}
