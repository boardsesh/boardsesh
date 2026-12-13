import { CreateClimbRoute } from '../src/components/create-climb/CreateClimbRoute';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';

/**
 * New climb, a root-stack route (registered in src/application-root.tsx): full
 * screen on iPhone, the native editing card on iPad at regular width and the
 * Duo's inner display, the full-screen dialog on Android. The editor paints its
 * own opaque backing. `/(tabs)/climbs/create` redirects here so old links and
 * entry points keep working.
 */
function CreateClimbScreenRoute() {
  return <CreateClimbRoute />;
}

export default holdUntilLaunchReady(CreateClimbScreenRoute);
