import { Stack } from 'expo-router';
import { holdUntilLaunchReady } from '../../../src/components/launch-update/hold-until-launch-ready';
import { modalClose } from '../../../src/components/moderation/ModerationHeader';
import PublicProfileRoute from '../../users/[userId]/index';

/**
 * A climber's profile over the queue of reported climbers, so that closing it leads back to the card.
 * `/users/[userId]` pushed there would be a page sheet with no button to leave it. The profile sets the
 * rest of the bar itself.
 */
function ReportedClimberRoute() {
  return (
    <>
      <Stack.Screen options={{ headerLeft: modalClose }} />
      <PublicProfileRoute />
    </>
  );
}

// Held for the reason app/moderation/spray-walls.tsx has.
export default holdUntilLaunchReady(ReportedClimberRoute, { header: 'visible' });
