import { Stack } from 'expo-router';
import GymPageScreen from '../../../src/components/gym-page/GymPageScreen';
import { holdUntilLaunchReady } from '../../../src/components/launch-update/hold-until-launch-ready';
import { modalClose } from '../../../src/components/moderation/ModerationHeader';

/**
 * A gym over the queue of reported comments, so that closing it leads back to the card. `/gyms/[gym]` pushed there
 * would be a page sheet with no button to leave it. The gym sets the rest of the bar itself.
 */
function ReportedGymRoute() {
  return (
    <>
      <Stack.Screen options={{ headerLeft: modalClose }} />
      <GymPageScreen />
    </>
  );
}

// Held for the reason app/moderation/spray-walls.tsx has.
export default holdUntilLaunchReady(ReportedGymRoute, { header: 'visible' });
