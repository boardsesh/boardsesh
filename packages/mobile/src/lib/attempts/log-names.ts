import { tickTimeMs } from '@boardsesh/profile-stats';
import type { GetSessionLogNamesQueryResponse } from '@boardsesh/graphql/operations/activity-feed';
import type { VideoTick } from '../../db/queries/video-ticks-local';
import { maxNearestGap, maxNextGap } from './match-clips';
import { sessionMargin } from './review-session';

export type NamedLog = NonNullable<GetSessionLogNamesQueryResponse['sessionDetail']>['ticks'][number];

const isNameless = ({ climbName, layoutId }: VideoTick) => !climbName || layoutId === null;

type DatedTick = { tick: VideoTick; at: number };

/** The log closest to each recording, which is offered however far away it is within that half day. */
function closestLogs(logs: readonly DatedTick[], filmedAt: readonly number[]): ReadonlyMap<number, VideoTick> {
  const found = new Map<number, VideoTick>();
  for (const filmedMs of filmedAt) {
    let distance = maxNearestGap;
    for (const { tick, at } of logs) {
      const away = Math.abs(at - filmedMs);
      if (away <= distance) {
        found.set(filmedMs, tick);
        distance = away;
      }
    }
  }
  return found;
}

/**
 * The sessions whose logs a match can offer for these recordings and the phone has no name for, the closest
 * to a recording first. A log without a session is on the card of its day, which the server keeps in UTC.
 */
export function sessionsToName(ticks: readonly VideoTick[], filmedAt: readonly number[], owner: string): string[] {
  const logs = ticks
    .map((tick): DatedTick => ({ tick, at: tickTimeMs(tick.climbedAt) }))
    .filter(({ at }) => Number.isFinite(at));
  const nearest = closestLogs(logs, filmedAt);
  const closest = new Map<string, number>();
  for (const { tick, at } of logs) {
    if (!isNameless(tick)) {
      continue;
    }
    const near = filmedAt.filter(
      (filmedMs) => (at >= filmedMs - sessionMargin && at <= filmedMs + maxNextGap) || nearest.get(filmedMs) === tick,
    );
    if (near.length) {
      const id = tick.sessionId ?? `daily:${owner}:${new Date(at).toISOString().slice(0, 10)}`;
      closest.set(id, Math.min(closest.get(id) ?? Infinity, ...near.map((filmedMs) => Math.abs(at - filmedMs))));
    }
  }
  return [...closest].sort(([, left], [, right]) => left - right).map(([id]) => id);
}

/** What the phone knows itself stays. Only the gaps are filled. */
export function withNames(ticks: readonly VideoTick[], names: readonly NamedLog[]): readonly VideoTick[] {
  if (!names.length) {
    return ticks;
  }
  const byLog = new Map(names.map((name) => [name.uuid, name]));
  return ticks.map((tick) => {
    const name = isNameless(tick) ? byLog.get(tick.uuid) : undefined;
    if (!name || name.boardType !== tick.boardType || name.climbUuid !== tick.climbUuid) {
      return tick;
    }
    return {
      ...tick,
      climbName: tick.climbName || (name.climbName ?? null),
      layoutId: tick.layoutId ?? name.layoutId ?? null,
    };
  });
}
