import { useEffect, useMemo, useState } from 'react';
import type { Comp, MyCompEntry } from '@boardsesh/graphql/operations';
import { useAuth } from '../../providers/auth-provider';
import { buildCompViewerModel } from './comp-viewer-model';
import type { CompViewerModel } from './comp-viewer-types';
import { useBoardComp } from './use-comp-snapshots';
import { useGymCompsEnabled } from './use-gym-comps-enabled';
import { useMyCompEntries, usePublicComp } from './use-my-comp-entries';

export type CompViewerState = {
  model: CompViewerModel | null;
  /** The public comp the model was built from: the live snapshot's copy when there is one. */
  comp: Comp | null;
  /** The signed-in climber's entries in this comp. */
  myEntries: readonly MyCompEntry[];
  /** True until the first answer. */
  isLoading: boolean;
  /** Settled with nothing to show: a draft, a comp the climber can't see, or the flag off. */
  notFound: boolean;
  isAuthenticated: boolean;
  refetch: () => void;
};

/**
 * Everything the Comp screen draws for one comp: the public comp, its board's
 * public live stream while the screen is open (used only when that board's
 * comp is this one), and the climber's own entries when signed in. The model
 * is rebuilt when a call's 6 seconds run out, on the server's clock.
 */
export function useCompViewer(compUuid: string | null, options: { boardUuid?: string | null } = {}): CompViewerState {
  const enabled = useGymCompsEnabled();
  const { isAuthenticated } = useAuth();
  const publicQuery = usePublicComp(compUuid, { enabled });
  const boardUuid = options.boardUuid ?? publicQuery.data?.boardUuid ?? null;
  const live = useBoardComp(boardUuid, { enabled: enabled && Boolean(compUuid) });
  const snapshot = live.snapshot?.comp.uuid === compUuid ? live.snapshot : null;
  const mine = useMyCompEntries(compUuid, { enabled: enabled && isAuthenticated });
  const [clock, setClock] = useState(live.serverNow);
  const model = useMemo(
    () =>
      buildCompViewerModel({
        comp: publicQuery.data ?? null,
        snapshot,
        myEntries: mine.entries,
        nowMs: clock,
      }),
    [publicQuery.data, snapshot, mine.entries, clock],
  );
  // A new snapshot reads the clock again, and a call clears itself when its time is up.
  useEffect(() => {
    setClock(live.serverNow());
  }, [snapshot, live]);
  const callExpiresAt = model?.call?.expiresAt ?? null;
  useEffect(() => {
    if (callExpiresAt === null) {
      return undefined;
    }
    const timer = setTimeout(() => setClock(live.serverNow()), Math.max(0, callExpiresAt - live.serverNow()) + 50);
    return () => clearTimeout(timer);
  }, [callExpiresAt, live]);

  const { refetch: refetchComp } = publicQuery;
  const { refetch: refetchEntries } = mine;
  const isLoading = enabled && publicQuery.isLoading && snapshot === null;
  const comp = snapshot?.comp ?? publicQuery.data ?? null;
  return useMemo(
    () => ({
      model,
      comp,
      myEntries: mine.entries,
      isLoading,
      notFound: !isLoading && model === null,
      isAuthenticated,
      refetch: () => {
        void refetchComp();
        void refetchEntries();
      },
    }),
    [model, comp, mine.entries, isLoading, isAuthenticated, refetchComp, refetchEntries],
  );
}
