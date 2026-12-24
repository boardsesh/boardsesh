import { useIsAdmin } from '../../lib/graphql/hooks/use-is-admin';
import { useClimbModerationEnabled } from '../../providers/feature-flags-provider';

/**
 * Whether the menu shows the way in. Off with the kill switch for the community's reports, but reports on
 * videos have no switch, so the admins who answer those always keep it.
 */
export function useHasModeration(): boolean {
  const isEnabled = useClimbModerationEnabled();
  // Only asked when it matters: with the switch on, everyone has the way in.
  const { isAdmin } = useIsAdmin({ enabled: !isEnabled });
  return isEnabled || isAdmin;
}
