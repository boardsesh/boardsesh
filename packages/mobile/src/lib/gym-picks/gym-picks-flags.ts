import { useFeatureFlag } from '../../providers/feature-flag-context';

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

/**
 * Whether the picks editor opens on this phone: the shelf isn't killed and
 * staff authoring is on. The gym page's "New here?" lists row reads both
 * flags, the same pair the editor route checks, so the row never leads to a
 * screen that won't open.
 */
export function useGymPicksEditorOpen(): boolean {
  const enabled = useGymPicksEnabled();
  const editingEnabled = useGymPicksEditingEnabled();
  return enabled && editingEnabled;
}
