// React Query keys for gym comps. Every setup write answers the whole comp, so
// the setup hooks write that answer under `compSetupQueryKey` and refresh the
// gym's list; slices 6 and 7 read the same keys.

/** Root of every gym's comp list. */
export const GYM_COMPS_QUERY_ROOT = 'gymComps';

export const gymCompsQueryKey = (gymUuid: string | null | undefined) =>
  [GYM_COMPS_QUERY_ROOT, gymUuid ?? null] as const;

/** Root of every comp's staff view. */
export const COMP_SETUP_QUERY_ROOT = 'compSetup';

export const compSetupQueryKey = (compUuid: string | null | undefined) =>
  [COMP_SETUP_QUERY_ROOT, compUuid ?? null] as const;

export const boardCompQueryKey = (boardUuid: string | null | undefined) => ['boardComp', boardUuid ?? null] as const;

export const compLiveQueryKey = (compUuid: string | null | undefined) => ['compLive', compUuid ?? null] as const;

/** Root of the signed-in climber's own entries, per comp. Cleared on sign-out with the rest of the cache. */
export const MY_COMP_ENTRIES_QUERY_ROOT = 'myCompEntries';

export const myCompEntriesQueryKey = (compUuid: string | null | undefined) =>
  [MY_COMP_ENTRIES_QUERY_ROOT, compUuid ?? null] as const;

export const publicCompQueryKey = (compUuid: string | null | undefined) => ['publicComp', compUuid ?? null] as const;
