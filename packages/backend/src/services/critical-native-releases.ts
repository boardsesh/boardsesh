import type { MobileStorePlatform } from '@boardsesh/shared-schema/mobile-store-release';

/**
 * Add the first fixed native version when a critical fix requires a store update.
 * Availability is still checked independently; an unpublished version never prompts.
 * Keep older entries so installs missing an earlier fix also get immediate advice.
 */
export const criticalNativeVersions: Record<MobileStorePlatform, readonly string[]> = {
  ios: [],
  android: [],
};
