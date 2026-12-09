import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../providers/auth-provider';
import { useMoonBoardLogbookImportEnabled } from '../../providers/feature-flags-provider';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import type { MoonBoardImportStatus } from '../../lib/moonboard-import/moonboard-import-api';
import {
  hasMoonBoardImportUnderWay,
  recordMoonBoardImportUnderWay,
} from '../../lib/moonboard-import/moonboard-import-under-way';
import {
  isMoonBoardImportUnderWay,
  MOONBOARD_IMPORT_STATUS_QUERY_KEY,
  moonBoardImportStatusQueryOptions,
  useMoonBoardImportStatusPoll,
} from '../../lib/moonboard-import/use-moonboard-import-status';

/**
 * Follows a MoonBoard import that is under way after its screen is closed, so the
 * logbook refreshes when the copy finishes even if the climber went straight to
 * the You tab. Renders nothing.
 *
 * Flag off or signed out, it mounts nothing else, like the invite gate. Signed in,
 * it polls only while the cached status is under way and the app is in the
 * foreground (`useMoonBoardImportStatusPoll`).
 *
 * The cache starts empty on every launch and sign-in, so it also remembers which
 * accounts had an import under way (`moonboard-import-under-way.ts`). For a listed
 * account it reads the status once at launch or sign-in, and the poll takes over
 * from there. An account that is not listed sends no request.
 */
export function MoonBoardImportStatusPoller() {
  const enabled = useMoonBoardLogbookImportEnabled();
  const { isAuthenticated } = useAuth();
  if (!enabled || !isAuthenticated) {
    return null;
  }
  return <MoonBoardImportStatusPoll />;
}

function MoonBoardImportStatusPoll() {
  const queryClient = useQueryClient();
  const { userId } = useStoredUserId(true);
  useMoonBoardImportStatusPoll();

  // Once per account per mount (a launch or a sign-in). Follows the status cache
  // directly rather than through a render, so the record keeps up with every
  // read: the poll's, the screen's and the card's. The cache only ever holds the
  // signed-in account's status: sign-out clears it, and the screen drops
  // answers for an account that left.
  useEffect(() => {
    if (userId === undefined) {
      return;
    }
    let listed = hasMoonBoardImportUnderWay(userId);
    const follow = (status: MoonBoardImportStatus | undefined) => {
      if (status === undefined) {
        return;
      }
      const underWay = isMoonBoardImportUnderWay(status);
      if (underWay === listed) {
        return;
      }
      listed = underWay;
      recordMoonBoardImportUnderWay(userId, underWay);
    };
    const unsubscribe = queryClient.getQueryCache().subscribe(({ query }) => {
      if (query.queryKey.length !== 1 || query.queryKey[0] !== MOONBOARD_IMPORT_STATUS_QUERY_KEY[0]) {
        return;
      }
      follow(query.state.data as MoonBoardImportStatus | undefined);
    });
    const cached = queryClient.getQueryData<MoonBoardImportStatus>(MOONBOARD_IMPORT_STATUS_QUERY_KEY);
    if (cached !== undefined) {
      follow(cached);
    }
    // A copy still running when the app last saw it: read once, and the poll
    // takes over. Never throws; a failed read leaves the account listed.
    else if (listed) {
      void queryClient.prefetchQuery(moonBoardImportStatusQueryOptions());
    }
    return unsubscribe;
  }, [queryClient, userId]);

  return null;
}
