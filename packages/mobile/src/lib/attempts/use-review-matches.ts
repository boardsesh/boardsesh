import { useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { tickTimeMs } from '@boardsesh/profile-stats';
import { BoardPresenceClientContext, isBoardReadDenied } from '@boardsesh/board-presence-react';
import { getDatabaseHandle } from '../../db';
import { useOfflineSchemaReady } from '../../db/use-offline-schema-ready';
import { readVideoTicksLocal, type VideoTick } from '../../db/queries/video-ticks-local';
import { useIsOffline } from '../../hooks/use-is-offline';
import { usePendingLogbookDeletes } from '../../providers/logbook-delete-provider';
import { useUserAscentsFeed } from '../graphql/hooks/use-you-data';
import { useActiveBoard } from '../graphql/use-active-board';
import type { Archive } from './archive';
import {
  createReviewMatcher,
  type LoggedSend,
  type LoggedTick,
  type ReviewCandidate,
  type ReviewMatch,
} from './match-clips';
import { useArchiveRevision } from './use-archive';
import { useLogNames } from './use-log-names';
import { isBoundWall, readWallDisplays, wallRetentionMs, wallSnapshot } from './match-wall';
import type { FiledLog, ReviewClip } from './review';
import type { ReviewSession } from './review-session';
import { suggestOutcomes, type OutcomeSuggestion } from './suggest-outcome';

export type { LoggedTick, ReviewCandidate, ReviewMatch };

/** Whose logbook answers. The archive does, and a phone that has none can still ask for a climb by the clock. */
export type MatchLogin = Pick<Archive, 'key' | 'owner' | 'current'> & Partial<Pick<Archive, 'filedOutcomes'>>;
const nothingFiled: ReadonlyMap<string, FiledLog> = new Map();

function useWallHistory(archive: MatchLogin, enabled: boolean) {
  const snapshot = wallSnapshot(archive);
  const displays = useSyncExternalStore(snapshot.subscribe, snapshot.read);
  useEffect(() => {
    const oldest = displays.at(-1);
    if (!oldest) {
      return;
    }
    const delay = Math.max(1, oldest.wallAt + wallRetentionMs + 1 - Date.now());
    const timer = setTimeout(() => snapshot.add([], Date.now()), delay);
    return () => clearTimeout(timer);
  }, [displays, snapshot]);
  const { data: board } = useActiveBoard();
  const binding = useContext(BoardPresenceClientContext);
  const client = binding?.client;
  const boardId = board?.boardId ?? (board && binding && isBoundWall(board, binding) ? binding.boardId : null);
  // Reuse the authorized transport even after disconnect. No clip IDs, dates
  // or other camera data are sent in the single backfill request.
  useEffect(() => {
    if (!enabled || !client?.fetchHistoryPage || boardId == null || !board || !archive.current()) {
      return;
    }
    let cancelled = false;
    void client
      .fetchHistoryPage(boardId, { boardUuid: board.uuid, limit: 100 })
      .then(({ entries }) => {
        if (cancelled || !archive.current()) {
          return;
        }
        const now = Date.now();
        snapshot.add(readWallDisplays(board, entries, now), now);
      })
      .catch((error: unknown) => {
        // An explicit refusal retires the projection. A signal drop keeps it.
        if (!cancelled && archive.current() && isBoardReadDenied(error)) {
          snapshot.forget(board.uuid);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [archive, board, boardId, client, enabled, snapshot]);
  return displays;
}

export function useReviewMatches(
  archive: MatchLogin,
  clips: readonly ReviewClip[],
  session?: ReviewSession,
): {
  loading: boolean;
  matches: ReadonlyMap<string, ReviewMatch>;
  recent: readonly ReviewCandidate[];
  logs: ReadonlyMap<string, LoggedTick>;
  /** Every logged send on hand, which is complete from `since` on. */
  sends: readonly LoggedSend[];
  /** Infinity while the logbook is still being read. */
  since: number;
  /** Includes sends saved in an earlier part of this review. */
  filedLogs?: ReadonlyMap<string, FiledLog>;
  outcomes: ReadonlyMap<string, OutcomeSuggestion>;
} {
  const schemaReady = useOfflineSchemaReady();
  const offline = useIsOffline();
  const deleted = usePendingLogbookDeletes();
  const enabled = archive.current() && clips.length > 0;
  const displays = useWallHistory(archive, enabled && !offline);
  const local = useQuery({
    queryKey: ['localTicks', 'videoReview', archive.key, schemaReady],
    enabled,
    networkMode: 'always',
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const db = getDatabaseHandle();
      if (!db || !archive.current()) {
        return null;
      }
      const rows = await readVideoTicksLocal(db, archive.owner);
      return archive.current() ? rows : null;
    },
  });

  // Filing part of a batch must not hand the log's send to one of the videos left behind.
  const revision = useArchiveRevision();
  const filed = useQuery({
    queryKey: ['localTicks', 'filedOutcomes', archive.key, revision],
    enabled,
    networkMode: 'always',
    gcTime: 0,
    retry: false,
    placeholderData: keepPreviousData,
    queryFn: async () => ({
      key: archive.key,
      inbox: new Set(clips.map(({ id }) => id)),
      logs: (await archive.filedOutcomes?.()) ?? nothingFiled,
    }),
  });
  // Keep labels steady during an edit. After a partial Save, wait for the archive
  // to tell us which of the missing videos were filed before suggesting results.
  const saved = filed.data;
  const staleInbox =
    filed.isPlaceholderData &&
    (saved?.key !== archive.key || saved.inbox.size !== clips.length || clips.some(({ id }) => !saved.inbox.has(id)));
  const history = staleInbox ? undefined : saved?.logs;

  // The newest logs, for when the phone's own logbook is not complete yet. Never query for the recording times.
  const feed = useUserAscentsFeed(
    archive.owner,
    { statusMode: 'both' },
    {
      enabled: enabled && !offline,
      withSessions: true,
    },
  );
  const since = useMemo(() => {
    if (local.data) {
      return -Infinity;
    }
    const pages = feed.data?.pages;
    if (!pages?.at(-1)?.userAscentsFeed.hasMore) {
      return pages ? -Infinity : Infinity;
    }
    const times = pages.flatMap((page) => page.userAscentsFeed.items.map((row) => tickTimeMs(row.climbedAt)));
    return Math.min(...times.filter(Number.isFinite));
  }, [local.data, feed.data]);
  const ticks = useMemo(() => {
    const byUuid = new Map<string, VideoTick>();
    for (const page of feed.data?.pages ?? []) {
      for (const row of page.userAscentsFeed.items) {
        byUuid.set(row.uuid, { ...row, layoutId: row.layoutId ?? null });
      }
    }
    for (const row of local.data ?? []) {
      const remote = byUuid.get(row.uuid);
      if (remote && remote.boardType === row.boardType && remote.climbUuid === row.climbUuid) {
        byUuid.set(row.uuid, {
          ...row,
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
  }, [local.data, feed.data, deleted]);
  const isReading = local.isLoading || filed.isLoading || staleInbox || (!offline && feed.isLoading);
  const { named, isNaming } = useLogNames(archive, ticks, clips, { enabled: enabled && !isReading, offline });
  const loading = isReading || isNaming;
  const match = useMemo(() => {
    const cutoff = Date.now() - wallRetentionMs;
    return createReviewMatcher(
      named,
      displays.filter((entry) => entry.wallAt >= cutoff),
      session,
    );
  }, [named, displays, session]);
  const result = useMemo(() => {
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
    const outcomes = history
      ? suggestOutcomes(clips, found.matches, found.logs, history)
      : new Map<string, OutcomeSuggestion>();
    return { ...found, outcomes };
  }, [match, clips, history, loading, since]);
  if (!enabled) {
    return {
      loading: false,
      matches: new Map(),
      recent: [],
      logs: new Map(),
      sends: [],
      since: Infinity,
      outcomes: new Map(),
    };
  }
  return { ...result, filedLogs: history, since: isReading ? Infinity : since, loading };
}
