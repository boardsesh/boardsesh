import type { QueryClient } from '@tanstack/react-query';
import type { GetBulkVoteSummariesQueryResponse } from '@boardsesh/graphql/operations';
import type { SocialEntityType } from '@boardsesh/shared-schema';
import { patchQueries } from './patch-query-data';

export type BulkVoteSummaries = GetBulkVoteSummariesQueryResponse['bulkVoteSummaries'];

export const BULK_VOTE_SUMMARIES_QUERY_KEY = 'bulkVoteSummaries';

/** Write a vote's answer into every list of summaries that holds the entity, and those still loading. */
export function patchVoteSummary(queryClient: QueryClient, summary: BulkVoteSummaries[number]): void {
  patchQueries(queryClient, [BULK_VOTE_SUMMARIES_QUERY_KEY], (cached) => {
    const summaries = cached as BulkVoteSummaries;
    return summaries.some((entry) => entry.entityId === summary.entityId)
      ? summaries.map((entry) => (entry.entityId === summary.entityId ? summary : entry))
      : summaries;
  });
}

/** The same for a like that has no answer yet, or that came from another place with the same likes. */
export function patchVoteOnRecord(
  queryClient: QueryClient,
  entityId: string,
  onRecord: { upvotes: number; userVote: number },
): void {
  patchQueries(queryClient, [BULK_VOTE_SUMMARIES_QUERY_KEY], (cached) => {
    const summaries = cached as BulkVoteSummaries;
    return summaries.some((entry) => entry.entityId === entityId)
      ? summaries.map((entry) =>
          entry.entityId === entityId
            ? { ...entry, ...onRecord, voteScore: onRecord.upvotes - entry.downvotes }
            : entry,
        )
      : summaries;
  });
}

/**
 * What the phone already knows about these entities, whichever request it came
 * with. A feed that grows by a page asks for a longer list of ids, which is a new
 * request with no answer yet: without this every heart on it would go blank until
 * the answer lands, and stay blank if it never does.
 */
export function knownVoteSummaries(
  queryClient: QueryClient,
  entityType: SocialEntityType,
  entityIds: readonly string[],
): BulkVoteSummaries {
  const byEntity = new Map<string, { summary: BulkVoteSummaries[number]; readAt: number }>();
  const queries = queryClient.getQueryCache().findAll({ queryKey: [BULK_VOTE_SUMMARIES_QUERY_KEY, entityType] });
  for (const query of queries) {
    const readAt = query.state.dataUpdatedAt;
    for (const summary of (query.state.data as BulkVoteSummaries | undefined) ?? []) {
      const earlier = byEntity.get(summary.entityId);
      if (!earlier || earlier.readAt < readAt) {
        byEntity.set(summary.entityId, { summary, readAt });
      }
    }
  }
  return entityIds.flatMap((entityId) => byEntity.get(entityId)?.summary ?? []);
}
