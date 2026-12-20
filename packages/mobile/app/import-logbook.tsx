import { Stack, useLocalSearchParams } from 'expo-router';
import { LogbookImportScreen } from '../src/components/logbook-import/LogbookImportScreen';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { parseLogbookBeforePickMode } from '../src/lib/onboarding/logbook-before-pick';

function ImportLogbookRoute() {
  const { onboarding } = useLocalSearchParams<{ onboarding?: string }>();
  // From the logbook step before the first board pick every way out leads on
  // to the pick (LogbookImportScreen), so a swipe down must not skip it.
  const fromOnboarding = parseLogbookBeforePickMode(onboarding) !== null;
  return (
    <>
      {fromOnboarding ? <Stack.Screen options={{ gestureEnabled: false }} /> : null}
      <LogbookImportScreen />
    </>
  );
}

// iOS presents this route as a native modal, above the launch update
// placeholder, and a URL can open it on a cold start. Held until launch is
// ready so a gate reload cannot land mid-tap (#6006).
export default holdUntilLaunchReady(ImportLogbookRoute);
