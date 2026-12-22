'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { EnterAction, PlacesStatus } from '@boardsesh/gym-finder';

/** Enter waits this long for towns, then acts on the rows as they stand. The app's `ENTER_WAIT_MS`. */
export const ENTER_WAIT_MS = 1500;

/**
 * The search field's Enter, which may have to wait for towns. `run` applies
 * `enterAction` for a places status and returns its action. When it says
 * `wait` (3+ characters, the town lookup still on its way), Enter is held for
 * that exact query: it runs again when the lookup answers or fails, or after
 * `ENTER_WAIT_MS` as if towns had failed. Any edit to the query drops it.
 */
export function useEnterWait<Gym>({
  query,
  placesStatus,
  run,
}: {
  query: string;
  placesStatus: PlacesStatus;
  run: (placesStatus: PlacesStatus) => EnterAction<Gym>;
}): () => void {
  const [heldFor, setHeldFor] = useState<string | null>(null);
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  }, [run]);

  // A keystroke drops it, even one the visitor then takes back.
  useEffect(() => {
    if (heldFor !== null && heldFor !== query) {
      setHeldFor(null);
    }
  }, [heldFor, query]);

  const held = heldFor !== null && heldFor === query;
  useEffect(() => {
    if (held && (placesStatus === 'ready' || placesStatus === 'error')) {
      setHeldFor(null);
      runRef.current(placesStatus);
    }
  }, [held, placesStatus]);
  useEffect(() => {
    if (!held) {
      return;
    }
    const timer = setTimeout(() => {
      setHeldFor(null);
      runRef.current('error');
    }, ENTER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [held]);

  return useCallback(() => {
    if (runRef.current(placesStatus).kind === 'wait') {
      setHeldFor(query);
    }
  }, [placesStatus, query]);
}
