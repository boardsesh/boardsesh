import { useClimbLogs } from '../../../lib/graphql/hooks/use-climb-logs';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { countOtherClimbers } from './climber-log-model';

/**
 * How many other climbers logged the climb, from the answer the card already
 * has. Never asks: a folded card, or a header drawn before the card's body has
 * mounted, shows no number rather than sending a request for one.
 */
export function useClimberCount(boardName: string, climbUuid: string | null, isAuthenticated: boolean): number | null {
  const { userId } = useStoredUserId(isAuthenticated);
  const { data } = useClimbLogs({
    boardName,
    climbUuid,
    withNotes: false,
    sendsOnly: false,
    isAuthenticated,
    enabled: false,
  });
  return countOtherClimbers(data?.pages[0], isAuthenticated ? userId : undefined);
}
