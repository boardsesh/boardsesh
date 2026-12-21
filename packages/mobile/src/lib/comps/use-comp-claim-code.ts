import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CREATE_COMP_ENTRY_CLAIM_TOKEN,
  type CreateCompEntryClaimTokenMutationResponse,
  type CreateCompEntryClaimTokenMutationVariables,
} from '@boardsesh/graphql/operations';
import { getHttpClient } from '../graphql/client';
import { extractGraphqlCode } from '../graphql/extract-error-message';
import { compClaimCode, compClaimCodeClock, compClaimCodeState, type CompClaimCodeState } from './comp-claim-code';
import { compSetupQueryKey } from './comp-query-keys';

/** Past the minute boundary, so the tick lands on the new value. */
const TICK_SLACK_MS = 50;

export async function createCompClaimCode(entrantUuid: string, compUuid: string | null | undefined) {
  const requestedAtMs = Date.now();
  const variables: CreateCompEntryClaimTokenMutationVariables = { entrantUuid };
  const response = await getHttpClient().request<CreateCompEntryClaimTokenMutationResponse>(
    CREATE_COMP_ENTRY_CLAIM_TOKEN,
    variables,
  );
  return compClaimCode(response.createCompEntryClaimToken, compUuid, requestedAtMs);
}

export type UseCompClaimCodeInput = {
  entrantUuid: string;
  compUuid: string | null | undefined;
  /** The roster's word on the entry: true once someone claimed or joined it. */
  hasAccount: boolean;
};

/**
 * A claim code for one entrant, made as the sheet opens: counts its minutes
 * down and says when it ran out, and `renew` makes a fresh one. A CONFLICT
 * means the entry has an account already: the roster is refreshed so its menu
 * stops offering a code. Mount it only while the sheet is open.
 */
export function useCompClaimCode({ entrantUuid, compUuid, hasAccount }: UseCompClaimCodeInput): {
  state: CompClaimCodeState;
  renew: () => void;
} {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => createCompClaimCode(entrantUuid, compUuid),
    onError: (error) => {
      if (extractGraphqlCode(error) === 'CONFLICT') {
        void queryClient.invalidateQueries({ queryKey: compSetupQueryKey(compUuid) });
      }
    },
  });
  const { mutate } = mutation;
  const code = mutation.data ?? null;
  const [nowMs, setNowMs] = useState(Date.now);

  const started = useRef(false);
  useEffect(() => {
    if (started.current || hasAccount) {
      return;
    }
    started.current = true;
    mutate();
  }, [mutate, hasAccount]);

  // The roster has no live feed: read it again as the sheet goes away, so a
  // climber who just claimed stops being offered a code.
  useEffect(
    () => () => {
      void queryClient.invalidateQueries({ queryKey: compSetupQueryKey(compUuid) });
    },
    [queryClient, compUuid],
  );

  // A new code starts its count from now, not from when the sheet opened.
  useEffect(() => {
    setNowMs(Date.now());
  }, [code]);

  // Tick when the minutes left change, the last time as the code runs out.
  useEffect(() => {
    if (!code) {
      return undefined;
    }
    const clock = compClaimCodeClock(code.expiresAtMs, nowMs);
    if (clock.expired) {
      return undefined;
    }
    const timer = setTimeout(() => setNowMs(Date.now()), clock.nextChangeInMs + TICK_SLACK_MS);
    return () => clearTimeout(timer);
  }, [code, nowMs]);

  let failure: 'linked' | 'failed' | null = null;
  if (mutation.isError) {
    failure = extractGraphqlCode(mutation.error) === 'CONFLICT' ? 'linked' : 'failed';
  }
  const state = compClaimCodeState({ hasAccount, pending: mutation.isPending, failure, code, nowMs });
  const renew = useCallback(() => mutate(), [mutate]);
  return { state, renew };
}
