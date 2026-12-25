import { Stack } from 'expo-router';
import { holdUntilLaunchReady } from '../../../src/components/launch-update/hold-until-launch-ready';
import { modalClose } from '../../../src/components/moderation/ModerationHeader';
import SessionDetailScreen from '../../../src/components/session/SessionDetailScreen';
import { useStackScreenOptions } from '../../../src/hooks/use-stack-screen-options';

/**
 * A session over the queue of reported comments, so that closing it leads back to the card. `/session/[sessionId]`
 * would open it in Home, under the queue. The session sets its own title and share button.
 */
function ReportedSessionRoute() {
  const screenOptions = useStackScreenOptions();
  return (
    <>
      <Stack.Screen options={{ ...screenOptions, headerLeft: modalClose }} />
      <SessionDetailScreen />
    </>
  );
}

// Held for the reason app/moderation/spray-walls.tsx has.
export default holdUntilLaunchReady(ReportedSessionRoute, { header: 'visible' });
