import { useLocalSearchParams } from 'expo-router';
import { GymPicksEditorClosed, GymPicksEditorScreen } from '../../src/components/gym-picks-editor/GymPicksEditorScreen';
import { GYM_PICKS_ADD_PARAM } from '../../src/components/gym-page/gym-page-route';
import { useGymPicksEditingEnabled, useGymPicksEnabled } from '../../src/lib/gym-picks/gym-picks-flags';

/**
 * The staff editor for a gym's picks ("New here?"). `gymUuid` names the gym;
 * `add=1` opens the add sheet on arrival, for the gym page's "Pick a list" card.
 * A deep link while the kill switch is on, or before staff authoring is open
 * to this account, lands on the closed state instead.
 */
export default function GymPicksRoute() {
  const { gymUuid, add } = useLocalSearchParams<{ gymUuid?: string; add?: string }>();
  const enabled = useGymPicksEnabled();
  const editingEnabled = useGymPicksEditingEnabled();
  if (!enabled || !editingEnabled) {
    return <GymPicksEditorClosed />;
  }
  return <GymPicksEditorScreen gymUuid={gymUuid ?? ''} openAddOnArrival={add === GYM_PICKS_ADD_PARAM} />;
}
