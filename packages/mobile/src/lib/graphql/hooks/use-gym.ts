// One gym, by uuid. In its own module, not in the `hooks` barrel, because the
// barrel can't be imported under Vitest (see use-gym-boards.ts).

import { useQuery } from '@tanstack/react-query';
import { GET_GYM, type GetGymQueryResponse } from '@boardsesh/graphql/operations/gyms';
import { getHttpClient } from '../client';

/** The query itself, for a read outside a component that shares its cache. */
export function gymQueryOptions(gymUuid: string | null) {
  return {
    queryKey: ['gym', gymUuid],
    queryFn: () => getHttpClient().request<GetGymQueryResponse>(GET_GYM, { gymUuid }),
  };
}

/**
 * A single gym by uuid, including the viewer's `canEdit` flag. Backs the
 * gym-edit screen (moderators reach it from the wall finder's edit affordance).
 * Disabled until a uuid resolves so the edit screen can pass `null` while routing.
 */
export function useGym(gymUuid: string | null) {
  return useQuery({
    ...gymQueryOptions(gymUuid),
    select: (data) => data.gym,
    enabled: !!gymUuid,
  });
}
