import { createContext, useContext } from 'react';

// The flag bag's context and its readers, apart from the provider so small flag
// modules (queue-flags.ts) can read a flag without importing the provider that
// re-exports them. FeatureFlagsProvider in feature-flags-provider.tsx fills it.

export type FeatureFlags = Record<string, boolean | string | undefined>;

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {};

export const FeatureFlagsContext = createContext<FeatureFlags>(DEFAULT_FEATURE_FLAGS);

export function useFeatureFlags(): FeatureFlags {
  return useContext(FeatureFlagsContext);
}

export function useFeatureFlag<K extends keyof FeatureFlags>(key: K): FeatureFlags[K] {
  return useFeatureFlags()[key];
}
