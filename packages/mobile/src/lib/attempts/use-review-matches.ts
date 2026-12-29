import { useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BoardPresenceClientContext } from '@boardsesh/board-presence-react';
import { getDatabaseHandle } from '../../db';
import { useOfflineSchemaReady } from '../../db/use-offline-schema-ready';
import { readVideoTicksLocal } from '../../db/queries/video-ticks-local';
import { useIsOffline } from '../../hooks/use-is-offline';
import { usePendingLogbookDeletes } from '../../providers/logbook-delete-provider';
import { useUserAscentsFeed } from '../graphql/hooks/use-you-data';
import { useActiveBoard } from '../graphql/use-active-board';
import type { Archive } from './archive';
import type { LoggedSend, LoggedTick, ReviewCandidate, ReviewMatch } from './match-clips';
import { applyMatcher, buildMatcher, loggedSince, mergeTicks } from './match-inputs';
import { useArchiveRevision } from './use-archive';
import { useLogNames } from './use-log-names';
import { isBoundWall, wallRetentionMs, wallSnapshot } from './match-wall';
import type { FiledLog, ReviewClip } from './review';
import type { ReviewSession } from './review-session';
import type { OutcomeSuggestion } from './suggest-outcome';
import { backfillWallHistory } from './wall-backfill';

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
  // Reuse the authorized transport even after disconnect, for a single backfill request.
  useEffect(() => {
    if (!enabled || !client || boardId == null || !board) {
      return;
    }
    let cancelled = false;
    void backfillWallHistory(archive, { client, boardId, board }, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [archive, board, boardId, client, enabled]);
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
  const since = useMemo(() => loggedSince(local.data, feed.data?.pages), [local.data, feed.data]);
  const ticks = useMemo(() => mergeTicks(local.data, feed.data?.pages, deleted), [local.data, feed.data, deleted]);
  const isReading = local.isLoading || filed.isLoading || staleInbox || (!offline && feed.isLoading);
  const { named, isNaming } = useLogNames(archive, ticks, clips, { enabled: enabled && !isReading, offline });
  const loading = isReading || isNaming;
  const match = useMemo(() => buildMatcher({ ticks: named, displays, session }), [named, displays, session]);
  const result = useMemo(
    () => applyMatcher(match, { filed: history, since, loading }, clips),
    [match, clips, history, loading, since],
  );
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
  return { ...result, since: isReading ? Infinity : since, loading };
}
