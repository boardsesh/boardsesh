import { useLocalSearchParams } from 'expo-router';
import { GymPicksEditorScreen } from '../../src/components/gym-picks-editor/GymPicksEditorScreen';
import { GYM_PICKS_ADD_PARAM } from '../../src/components/gym-page/gym-page-route';

/**
 * The staff editor for a gym's picks ("New here?"). `gymUuid` names the gym;
 * `add=1` opens the add sheet on arrival, for the gym page's "Pick a list" card.
 */
export default function GymPicksRoute() {
  const { gymUuid, add } = useLocalSearchParams<{ gymUuid?: string; add?: string }>();
  return <GymPicksEditorScreen gymUuid={gymUuid ?? ''} openAddOnArrival={add === GYM_PICKS_ADD_PARAM} />;
}
