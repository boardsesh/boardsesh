import { useAuth } from '../../providers/auth-provider';
import { useMoonBoardLogbookImportEnabled } from '../../providers/feature-flags-provider';
import { useMoonBoardImportStatusPoll } from '../../lib/moonboard-import/use-moonboard-import-status';

/**
 * Follows a MoonBoard import that is under way after its screen is closed, so the
 * logbook refreshes when the copy finishes even if the climber went straight to
 * the You tab. Renders nothing.
 *
 * Flag off or signed out, it mounts nothing else, like the invite gate. Signed in,
 * it polls only while the cached status is under way and the app is in the
 * foreground (`useMoonBoardImportStatusPoll`).
 */
export function MoonBoardImportStatusPoller() {
  const enabled = useMoonBoardLogbookImportEnabled();
  const { isAuthenticated } = useAuth();
  if (!enabled || !isAuthenticated) return null;
  return <MoonBoardImportStatusPoll />;
}

function MoonBoardImportStatusPoll() {
  useMoonBoardImportStatusPoll();
  return null;
}
