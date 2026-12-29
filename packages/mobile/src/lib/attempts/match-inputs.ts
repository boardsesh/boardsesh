import { tickTimeMs } from '@boardsesh/profile-stats';
import type { VideoTick } from '../../db/queries/video-ticks-local';
import { sessionsToName, withNames, type NamedLog } from './log-names';
import {
  createReviewMatcher,
  type LoggedSend,
  type LoggedTick,
  type ReviewCandidate,
  type ReviewMatch,
  type WallDisplay,
} from './match-clips';
import { wallRetentionMs } from './match-wall';
import type { FiledLog, ReviewClip } from './review';
import type { ReviewSession } from './review-session';
import { suggestOutcomes, type OutcomeSuggestion } from './suggest-outcome';

/** The part of an ascent feed page that matching reads. */
export type LogFeedPage = {
  userAscentsFeed: {
    hasMore: boolean;
    items: readonly (Omit<VideoTick, 'layoutId'> & { layoutId?: number | null })[];
  };
};

/** What the matcher is built from. */
export type MatcherSources = {
  ticks: readonly VideoTick[];
  displays: readonly WallDisplay[];
  session?: ReviewSession;
};

export type MatchInputs = MatcherSources & {
  /** Undefined when what was filed is not known, and then nothing is labelled. */
  filed: ReadonlyMap<string, FiledLog> | undefined;
  /** The logs on hand are complete from here on. */
  since: number;
};

export type MatchResult = {
  matches: ReadonlyMap<string, ReviewMatch>;
  recent: readonly ReviewCandidate[];
  logs: ReadonlyMap<string, LoggedTick>;
  sends: readonly LoggedSend[];
  outcomes: ReadonlyMap<string, OutcomeSuggestion>;
};

/** The phone's logbook over the newest logs from the server, without the ones being deleted. */
export function mergeTicks(
  local: readonly VideoTick[] | null | undefined,
  pages: readonly LogFeedPage[] | undefined,
  deleted: ReadonlySet<string>,
): VideoTick[] {
  const byUuid = new Map<string, VideoTick>();
  for (const page of pages ?? []) {
    for (const row of page.userAscentsFeed.items) {
      byUuid.set(row.uuid, { ...row, layoutId: row.layoutId ?? null });
    }
  }
  for (const row of local ?? []) {
    const remote = byUuid.get(row.uuid);
    if (remote && remote.boardType === row.boardType && remote.climbUuid === row.climbUuid) {
      byUuid.set(row.uuid, {
        ...row,
        boardId: remote.boardId,
        climbName: row.climbName || remote.climbName,
        layoutId: row.layoutId ?? remote.layoutId,
        sessionId: row.sessionId ?? remote.sessionId,
      });
    } else {
      byUuid.set(row.uuid, row);
    }
  }
  for (const uuid of deleted) {
    byUuid.delete(uuid);
  }
  return [...byUuid.values()];
}

/** Infinity when there is no logbook to go by, -Infinity when all of it is on hand. */
export function loggedSince(
  local: readonly VideoTick[] | null | undefined,
  pages: readonly LogFeedPage[] | undefined,
): number {
  if (local) {
    return -Infinity;
  }
  if (!pages?.at(-1)?.userAscentsFeed.hasMore) {
    return pages ? -Infinity : Infinity;
  }
  const times = pages.flatMap((page) => page.userAscentsFeed.items.map((row) => tickTimeMs(row.climbedAt)));
  return Math.min(...times.filter(Number.isFinite));
}

export function buildMatcher({ ticks, displays, session }: MatcherSources, now = Date.now()) {
  const cutoff = now - wallRetentionMs;
  return createReviewMatcher(
    ticks,
    displays.filter((entry) => entry.wallAt >= cutoff),
    session,
  );
}

/** Matches and suggested labels from a matcher that is already built, for a caller that keeps it. */
export function applyMatcher(
  match: ReturnType<typeof createReviewMatcher>,
  {
    filed,
    since,
    loading,
  }: Pick<MatchInputs, 'filed' | 'since'> & {
    /** True while names can still arrive. A caller of `loadMatchInputs` has waited for them. */
    loading?: boolean;
  },
  clips: readonly ReviewClip[],
): MatchResult {
  const found = match(clips);
  for (const { id, filmedMs } of clips) {
    const review = found.matches.get(id);
    // From before the first log on hand: one that the phone doesn't have can be closer, or be the next.
    if (review && filmedMs !== null && filmedMs < since) {
      found.matches.set(id, { ...review, next: undefined, nearest: undefined });
    }
  }
  if (loading) {
    // A save files the name that is on screen, so a climb waits for its own.
    for (const [id, review] of found.matches) {
      if (review.suggested && !review.suggested.project.climbName) {
        found.matches.set(id, { ...review, suggested: null });
      }
    }
  }
  const outcomes = filed
    ? suggestOutcomes(clips, found.matches, found.logs, filed)
    : new Map<string, OutcomeSuggestion>();
  return { ...found, outcomes };
}

export function matchClips(inputs: MatchInputs, clips: readonly ReviewClip[], now?: number): MatchResult {
  return applyMatcher(buildMatcher(inputs, now), inputs, clips);
}

export type MatchInputReaders = {
  userId: string;
  /** False once the account is gone. Nothing it read is handed on. */
  isCurrent: () => boolean;
  offline: boolean;
  /** When the recordings were made. Stays on the phone: it only picks which sessions need names. */
  filmedAt: readonly number[];
  session?: ReviewSession;
  readLocalTicks: () => Promise<readonly VideoTick[] | null>;
  /** The newest logs. Not asked for offline. */
  readFeedPages: () => Promise<readonly LogFeedPage[] | undefined>;
  /** Left out by a login without an archive, which has filed nothing. */
  readFiledOutcomes?: () => Promise<ReadonlyMap<string, FiledLog>>;
  readSessionLogNames: (sessionId: string) => Promise<readonly NamedLog[]>;
  readDisplays: () => readonly WallDisplay[] | Promise<readonly WallDisplay[]>;
  /** Logs whose deletion can still be undone. */
  deletedTicks?: ReadonlySet<string>;
};

/** A read that fails leaves its part out, the way the review screen carries on without it. */
async function orNothing<Answer>(read: () => Answer | Promise<Answer>): Promise<Answer | undefined> {
  try {
    return await read();
  } catch {
    return undefined;
  }
}

/** Everything `matchClips` needs, read once. Null when the account changed on the way. */
export async function loadMatchInputs(readers: MatchInputReaders): Promise<MatchInputs | null> {
  const { userId, isCurrent, offline, filmedAt, session, deletedTicks = new Set<string>() } = readers;
  if (!isCurrent()) {
    return null;
  }
  const [local, pages, filed, displays] = await Promise.all([
    orNothing(readers.readLocalTicks),
    offline ? undefined : orNothing(readers.readFeedPages),
    orNothing(async () => (await readers.readFiledOutcomes?.()) ?? new Map<string, FiledLog>()),
    orNothing(readers.readDisplays),
  ]);
  if (!isCurrent()) {
    return null;
  }
  const ticks = mergeTicks(local, pages, deletedTicks);
  const sessions = offline || !filmedAt.length ? [] : sessionsToName(ticks, filmedAt, userId);
  const names = await Promise.all(sessions.map((id) => orNothing(() => readers.readSessionLogNames(id))));
  if (!isCurrent()) {
    return null;
  }
  return {
    ticks: withNames(
      ticks,
      names.flatMap((answer) => answer ?? []),
    ),
    displays: displays ?? [],
    session,
    filed,
    since: loggedSince(local, pages),
  };
}
