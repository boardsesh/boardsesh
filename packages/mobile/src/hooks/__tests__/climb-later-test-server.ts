import type { GraphQLFetch } from '@boardsesh/offline-sync';

export const EARLIER = '2026-12-01T10:00:00.000Z';
export const LATER = '2026-12-02T10:00:00.000Z';

type Favorite = { angle: number; createdAt: string; canonical?: string };

/** Another phone and this one share it. It keeps one favourite per climb and dates each itself. */
export function createServer() {
  const favorites = new Map<string, Favorite>();
  const deletions: { tableName: string; recordId: string; deletedAt: string }[] = [];
  let ticks: Record<string, unknown>[] = [];
  let revision = 0;
  const remove = (climbUuid: string) => {
    const favorite = favorites.get(climbUuid);
    if (favorite && favorites.delete(climbUuid)) {
      const recordId = `kilter:${climbUuid}:${favorite.angle}`;
      deletions.push({ tableName: 'user_favorites', recordId, deletedAt: LATER });
    }
  };
  const fetchGraphql = (async (query: string, variables: { input?: { climbUuid: string; angle: number } } = {}) => {
    const { input } = variables;
    if (query.includes('addFavorite') && input) {
      if (!favorites.has(input.climbUuid)) {
        favorites.set(input.climbUuid, { angle: input.angle, createdAt: LATER });
      }
      return {};
    }
    if (query.includes('removeFavorite') && input) {
      const canonical = favorites.get(input.climbUuid)?.canonical ?? input.climbUuid;
      [...favorites].filter(([uuid, row]) => (row.canonical ?? uuid) === canonical).forEach(([uuid]) => remove(uuid));
      return {};
    }
    revision += 1;
    const cursor = { updatedAt: EARLIER, syncSeq: String(revision) };
    if (query.includes('syncDeletions')) {
      return { syncDeletions: { deletions, cursor, hasMore: false } };
    }
    const queryName = /\b(sync[A-Z]\w*)\(/.exec(query.slice(query.indexOf('{')))?.[1] ?? '';
    const pages: Record<string, Record<string, unknown>[]> = {
      syncTicks: ticks,
      syncFavorites: [...favorites].map(([climbUuid, { angle, createdAt, canonical }]) => ({
        board_name: 'kilter',
        climb_uuid: climbUuid,
        angle,
        user_id: 'viewer',
        created_at: createdAt,
        updated_at: createdAt,
        canonical_climb_uuid: canonical ?? climbUuid,
      })),
    };
    return { [queryName]: { documents: pages[queryName] ?? [], cursor, hasMore: false } };
  }) as unknown as GraphQLFetch;
  return { favorites, remove, fetchGraphql, setTicks: (next: Record<string, unknown>[]) => (ticks = next) };
}
