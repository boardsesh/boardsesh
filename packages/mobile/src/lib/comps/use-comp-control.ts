import { useCallback, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { CompLiveCategory, CompLiveSnapshot } from '@boardsesh/graphql/operations/comp-live';
import { getHttpClient } from '../graphql/client';
import { extractGraphqlMessage } from '../graphql/extract-error-message';
import { hapticSelection } from '../haptics';
import { compSetupQueryKey } from './comp-query-keys';
import { runCompControl, type CompControlMove } from './comp-console-model';

/** The line after a move that didn't go through. `id` is new each time, so a repeat is read out again. */
export type CompControlNotice = { id: number; kind: 'conflict' } | { id: number; kind: 'error'; message: string };

/** The move in flight and the category it moves. */
export type CompControlPending = { move: CompControlMove; categoryUuid: string };

/**
 * The console's control moves for one comp: one at a time, each with the
 * revision on screen. `notice` is the line after a move that didn't go
 * through: the conflict sentence after someone else moved first, or why it
 * failed. It stays until a move goes through or the host dismisses it.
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
  const noticeCount = useRef(0);

  const run = useCallback(
    async (move: CompControlMove, category: Pick<CompLiveCategory, 'categoryUuid' | 'revision'>) => {
      if (inFlight.current) {
        return;
      }
      inFlight.current = true;
      hapticSelection();
      setPending({ move, categoryUuid: category.categoryUuid });
      try {
        const outcome = await runCompControl(
          {
            request: (document, variables) => getHttpClient().request(document, variables),
            applySnapshot: (snapshot) => applySnapshot(snapshot, Date.now()),
          },
          move,
          category,
        );
        // The line stays until a move goes through; a repeat conflict is a new line.
        if (outcome === 'conflict') {
          noticeCount.current += 1;
          setNotice({ id: noticeCount.current, kind: 'conflict' });
        } else {
          setNotice(null);
        }
        // The setup view shows category status and the ladder's states too.
        void queryClient.invalidateQueries({ queryKey: compSetupQueryKey(compUuid) });
      } catch (error) {
        noticeCount.current += 1;
        setNotice({
          id: noticeCount.current,
          kind: 'error',
          message: extractGraphqlMessage(error) ?? t('errors.generic'),
        });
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
