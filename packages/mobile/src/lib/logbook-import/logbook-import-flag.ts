import { useEffect } from 'react';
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

// The flag's current value for work that outlives its screen: a file import or
// a MoonBoard copy request that ends after the climber left the list. Off until
// LogbookImportFlagSync (mounted at the app root) has read it, and off again
// once it unmounts.
let liveFlag = false;

/** The flag as it stands now, outside React. Fail-closed like the hook. */
export function isLogbookImportOnboardingLive(): boolean {
  return liveFlag;
}

/** Null render at the app root (ImportInviteGates): publishes the flag to the reader above. */
export function LogbookImportFlagSync(): null {
  const enabled = useLogbookImportOnboardingEnabled();
  useEffect(() => {
    liveFlag = enabled;
    return () => {
      liveFlag = false;
    };
  }, [enabled]);
  return null;
}
