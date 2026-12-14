import { LogbookArrivalScreen } from '../src/components/logbook-arrival/LogbookArrivalScreen';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';

function LogbookArrivalRoute() {
  return <LogbookArrivalScreen />;
}

// iOS presents this route as a native modal, above the launch update
// placeholder, and the arrival push can open it on a cold start. Held until
// launch is ready so a gate reload cannot land mid-tap (#6006).
export default holdUntilLaunchReady(LogbookArrivalRoute);
