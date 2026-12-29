import { useEffect } from 'react';
import type { FeatureFlagKey } from '../../providers/feature-flag-catalog';
import { useFeatureFlag, useFeatureFlagsFresh } from '../../providers/feature-flags-provider';
import { useFeatureFlagOverrides } from '../feature-flag-overrides';
import type { createLaunchFlag } from './long-tasks-flag';

type LaunchFlag = Pick<ReturnType<typeof createLaunchFlag>, 'keepAnswer' | 'keepOverride'>;

/** Keeps the flag's answer for the next launch. Only a fresh one: a timeout or an old bag says nothing new. */
export function useKeepLaunchFlag(key: FeatureFlagKey, flag: LaunchFlag): void {
  const isEnabled = useFeatureFlag(key) === true;
  const isFresh = useFeatureFlagsFresh();
  const { overrides, loaded } = useFeatureFlagOverrides();
  const override = overrides[key];
  const pinned = typeof override === 'boolean' ? override : null;
  useEffect(() => {
    if (loaded) {
      flag.keepOverride(pinned);
    }
  }, [flag, loaded, pinned]);
  useEffect(() => {
    // While a tester has a switch set, the flag says what the switch says, not what PostHog does.
    if (loaded && pinned === null && isFresh) {
      flag.keepAnswer(isEnabled);
    }
  }, [flag, loaded, pinned, isFresh, isEnabled]);
}
