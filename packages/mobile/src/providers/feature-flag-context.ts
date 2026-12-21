import { createContext, useContext } from 'react';

// Readers outside the main app tree (e.g. standalone share surfaces) only
// need the flag bag. Keep analytics and native settings in the provider.
export type FeatureFlags = Record<string, boolean | string | undefined>;
export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {};
export const FeatureFlagsContext = createContext<FeatureFlags>(DEFAULT_FEATURE_FLAGS);

export function useFeatureFlags(): FeatureFlags {
  return useContext(FeatureFlagsContext);
}

export function useFeatureFlag<K extends keyof FeatureFlags>(key: K): FeatureFlags[K] {
  return useFeatureFlags()[key];
}
