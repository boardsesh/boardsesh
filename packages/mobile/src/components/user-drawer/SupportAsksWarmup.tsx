import { useSupportAsksAllowed } from '../../lib/support-asks';
import { useAuth } from '../../providers/auth-provider';

/**
 * Draws nothing. Asks whether support asks are allowed (App Store storefront
 * and admin lookup) before Account opens, so its Support Boardsesh row is there
 * from the first frame. Its own component so an answer never re-renders the
 * provider. Signed in only: the admin lookup needs an account, and asking
 * earlier would cache a "no" for the climber who then signs in.
 */
export function SupportAsksWarmup() {
  const { isAuthenticated } = useAuth();
  return isAuthenticated ? <SupportAsksRead /> : null;
}

function SupportAsksRead() {
  useSupportAsksAllowed();
  return null;
}
