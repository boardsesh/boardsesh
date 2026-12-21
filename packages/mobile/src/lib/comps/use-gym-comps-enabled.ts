import { useFeatureFlag } from '../../providers/feature-flags-provider';

/**
 * The mobile `gym-comps` flag: a POSITIVE rollout flag, so unresolved or off
 * hides every comp surface. The backend's own `gym-comps` flag still decides
 * whether the API answers.
 */
export function useGymCompsEnabled(): boolean {
  return useFeatureFlag('gym-comps') === true;
}
