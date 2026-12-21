import { useFeatureFlag } from '../../providers/feature-flags-context';

/**
 * The "New here?" lists (epic #8915) behind the `gym-picks-kill` kill switch.
 * Read `!== true`: unresolved means shown, so the shelf never pops in a beat
 * after the gym page draws. On, every surface drops the shelf and skips the read.
 */
export function useGymPicksEnabled(): boolean {
  return useFeatureFlag('gym-picks-kill') !== true;
}

/**
 * Staff authoring (the + card and Edit), behind `gym-picks`. Positive and
 * fail-closed like the backend's flag of the same name, which refuses the list
 * options and the save while it is off.
 */
export function useGymPicksEditingEnabled(): boolean {
  return useFeatureFlag('gym-picks') === true;
}
