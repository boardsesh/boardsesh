import type { SyncResult } from '@boardsesh/shared-schema';
import type { RawRow } from './row-normalize';

/**
 * Favourites name the climb a row is a duplicate of only on a duplicate's row:
 * shipped apps report every column they do not know.
 */
export function namingDuplicatesOnly<Request extends unknown[]>(
  pullFavorites: (...request: Request) => Promise<SyncResult>,
): (...request: Request) => Promise<SyncResult> {
  return async (...request) => {
    const page = await pullFavorites(...request);
    return {
      ...page,
      documents: (page.documents as RawRow[]).map(({ canonical_climb_uuid: canonicalUuid, ...favorite }) =>
        canonicalUuid === null ? favorite : { ...favorite, canonical_climb_uuid: canonicalUuid },
      ),
    };
  };
}
