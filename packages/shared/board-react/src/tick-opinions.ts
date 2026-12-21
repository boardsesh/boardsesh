import type { QueryClient } from '@tanstack/react-query';
import {
  GET_MY_CLIMB_OPINION,
  type GetMyClimbOpinionQueryResponse,
  type UpdateTickInput,
  type UpdateTickResponse,
} from '@boardsesh/graphql/operations';
import type { ExecuteHttp } from './adapter';
import type { LogbookEntry } from './logbook-keys';

// The tick has committed. An unavailable follow-up read must never block the
// sheet or the outbox indefinitely, and a late response must not apply writes.
export async function awaitTickOpinionRead<Result>(request: Promise<Result>): Promise<Result> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Tick opinion read timed out')), 2500);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

type Opinion = NonNullable<LogbookEntry['currentOpinion']>;

// PostgreSQL revisions can be separated by less than a millisecond. Date.parse
// handles time zone offsets, but discards the final three fractional digits.
function micros(timestamp?: string | null) {
  if (!timestamp) {
    return -Infinity;
  }
  const fraction = /\.(\d+)/.exec(timestamp)?.[1] ?? '';
  return Date.parse(timestamp) * 1000 + Number(fraction.padEnd(6, '0').slice(3, 6));
}

function mergeDecision(cached: Opinion, incoming: Opinion): Opinion {
  // A newer server revision can withdraw a vote without changing either
  // decision clock. Only compare row revisions when both came from the server.
  if (cached.updatedAt && incoming.updatedAt) {
    return micros(cached.updatedAt) > micros(incoming.updatedAt) ? cached : incoming;
  }
  const stars = micros(cached.ratingUpdatedAt) > micros(incoming.ratingUpdatedAt) ? cached : incoming;
  const grade = micros(cached.difficultyUpdatedAt) > micros(incoming.difficultyUpdatedAt) ? cached : incoming;
  if (stars === grade) {
    return stars;
  }
  // A blend has no authoritative server revision of its own.
  return {
    ...incoming,
    updatedAt: undefined,
    quality: stars.quality,
    ratingUpdatedAt: stars.ratingUpdatedAt,
    difficulty: grade.difficulty,
    difficultyUpdatedAt: grade.difficultyUpdatedAt,
  };
}

// The query may have changed while the confirmation was in flight. Resolve
// the whole destination before copying one opinion onto its historical ticks.
export function reconcileOpinion(entries: readonly LogbookEntry[], edited: LogbookEntry): LogbookEntry {
  let opinion = edited.currentOpinion;
  if (!opinion || opinion.partial) {
    return edited;
  }
  for (const row of entries) {
    if (
      row.angle !== edited.angle ||
      row.climb_uuid !== edited.climb_uuid ||
      !row.currentOpinion ||
      row.currentOpinion.partial
    ) {
      continue;
    }
    opinion = mergeDecision(row.currentOpinion, opinion);
  }
  return opinion === edited.currentOpinion ? edited : { ...edited, currentOpinion: opinion };
}

/** A direct mutation returns a historical snapshot. When there is no device
 * mirror, refresh the current vote for any logbook already showing this tick. */
export async function directEditOpinion(
  queryClient: QueryClient,
  executeHttp: ExecuteHttp,
  tick: UpdateTickResponse['updateTick'],
  input: UpdateTickInput,
): Promise<LogbookEntry['currentOpinion']> {
  if (!input.qualityEdited && !input.difficultyEdited && input.angle === undefined) {
    return;
  }
  for (const [queryKey, entries] of queryClient.getQueriesData<LogbookEntry[]>({
    queryKey: ['logbook'],
    predicate: ({ queryKey }) => queryKey[2] === 'accumulated' || queryKey[2] === 'fetch',
  })) {
    const boardType = queryKey[1];
    const entry = entries?.find((row) => row.uuid === tick.uuid);
    if (!entry || typeof boardType !== 'string') {
      continue;
    }
    const key = { boardType, climbUuid: entry.climb_uuid, angle: tick.angle };
    try {
      const { getMyClimbOpinion: opinion } = await awaitTickOpinionRead(
        executeHttp<GetMyClimbOpinionQueryResponse>(GET_MY_CLIMB_OPINION, key),
      );
      if (opinion === null || (opinion?.boardType === boardType && opinion.angle === key.angle)) {
        return opinion;
      }
    } catch {
      // Offline or a legacy API. Only project explicit decisions. An untouched
      // historical field must never become the current opinion on a move.
    }
    const prior = entry.angle === tick.angle ? entry.currentOpinion : undefined;
    const decidedAt = input.opinionAt ?? tick.updatedAt;
    const ratingAt =
      input.qualityOpinionAt && micros(input.qualityOpinionAt) < micros(decidedAt) ? input.qualityOpinionAt : decidedAt;
    const fallback: Opinion = {
      ...key,
      partial: prior ? prior.partial : true,
      quality: input.qualityEdited ? tick.quality : (prior?.quality ?? null),
      ratingUpdatedAt: input.qualityEdited ? ratingAt : (prior?.ratingUpdatedAt ?? null),
      difficulty: input.difficultyEdited ? tick.difficulty : (prior?.difficulty ?? null),
      difficultyUpdatedAt: input.difficultyEdited ? decidedAt : (prior?.difficultyUpdatedAt ?? null),
    };
    return prior ? mergeDecision(prior, fallback) : fallback;
  }
}
