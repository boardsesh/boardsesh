import { useCallback, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { CompLiveCategory, CompLiveSnapshot } from '@boardsesh/graphql/operations/comp-live';
import { getHttpClient } from '../graphql/client';
import { extractGraphqlMessage } from '../graphql/extract-error-message';
import { hapticSelection } from '../haptics';
import { compSetupQueryKey } from './comp-query-keys';
import { runCompControl, type CompControlMove } from './comp-console-model';

export type CompControlNotice = { kind: 'conflict' } | { kind: 'error'; message: string };

/** The move in flight and the category it moves. */
export type CompControlPending = { move: CompControlMove; categoryUuid: string };

/**
 * The console's control moves for one comp: one at a time, each with the
 * revision on screen. `notice` is the one line under the controls: the
 * conflict sentence after someone else moved first, or why a move failed.
 */
export function useCompControl(
  compUuid: string | null,
  applySnapshot: (snapshot: CompLiveSnapshot, receivedAtMs?: number) => void,
) {
  const queryClient = useQueryClient();
  const { t } = useTranslation('comps');
  const [pending, setPending] = useState<CompControlPending | null>(null);
  const [notice, setNotice] = useState<CompControlNotice | null>(null);
  const inFlight = useRef(false);

  const run = useCallback(
    async (move: CompControlMove, category: Pick<CompLiveCategory, 'categoryUuid' | 'revision'>) => {
      if (inFlight.current) {
        return;
      }
      inFlight.current = true;
      hapticSelection();
      setPending({ move, categoryUuid: category.categoryUuid });
      setNotice(null);
      try {
        const outcome = await runCompControl(
          {
            request: (document, variables) => getHttpClient().request(document, variables),
            applySnapshot: (snapshot) => applySnapshot(snapshot, Date.now()),
          },
          move,
          category,
        );
        if (outcome === 'conflict') {
          setNotice({ kind: 'conflict' });
        }
        // The setup view shows category status and the ladder's states too.
        void queryClient.invalidateQueries({ queryKey: compSetupQueryKey(compUuid) });
      } catch (error) {
        setNotice({ kind: 'error', message: extractGraphqlMessage(error) ?? t('errors.generic') });
      } finally {
        inFlight.current = false;
        setPending(null);
      }
    },
    [applySnapshot, compUuid, queryClient, t],
  );

  const clearNotice = useCallback(() => setNotice(null), []);
  return useMemo(() => ({ run, pending, notice, clearNotice }), [run, pending, notice, clearNotice]);
}
