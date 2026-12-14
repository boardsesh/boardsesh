import { LogbookImportScreen } from '../src/components/logbook-import/LogbookImportScreen';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';

function ImportLogbookRoute() {
  return <LogbookImportScreen />;
}

// iOS presents this route as a native modal, above the launch update
// placeholder, and a URL can open it on a cold start. Held until launch is
// ready so a gate reload cannot land mid-tap (#6006).
export default holdUntilLaunchReady(ImportLogbookRoute);
