import { useMutation, useQueryClient, type QueryClient, type InfiniteData } from '@tanstack/react-query';
import {
  UPDATE_TICK,
  DELETE_TICK,
  type AscentFeedItem,
  type UpdateTickInput,
  type UpdateTickVariables,
  type UpdateTickResponse,
  type DeleteTickMutationVariables,
  type DeleteTickMutationResponse,
  type GetUserAscentsFeedQueryResponse,
  type GetUserGroupedAscentsFeedQueryResponse,
} from '@boardsesh/graphql/operations';
import { DELETE_TICK_WITH_VIDEOS } from '@boardsesh/graphql/operations/climb-videos';
import { getBoulderGradesForBoard } from '@boardsesh/board-constants/boulder-grade-mapping';
import { invalidateTickPlaylists } from './invalidate-tick-playlists';
import { useBoardAdapter, type BoardAdapter } from './adapter';
import { directEditOpinion, reconcileOpinion } from './tick-opinions';
import type { LogbookEntry } from './logbook-keys';

// Canonical difficulty_id → "6a/V3" display name on the tick's board, the same
// names the feed resolvers serve (MoonBoard's 16 is "6a/V2"). UPDATE_TICK
// returns only the numeric difficulty, so the write-through derives the paired
// name to keep patched items internally consistent (grade colors and the day
// divider's top-grade label read the NAME).
function gradeNameForDifficultyId(difficultyId: number, boardType: string): string | null {
  return (
    getBoulderGradesForBoard(boardType).find((grade) => grade.difficulty_id === difficultyId)?.difficulty_name ?? null
  );
}

// Stats / feed / climb-state caches that derive from a user's ticks. Editing or
// deleting a tick must refresh all of them. Prefix matching means the bare root
// key invalidates every variant (e.g. ['userTicks', '<any-userId>']).
export function invalidateTickDependents(queryClient: QueryClient) {
  invalidateTickPlaylists(queryClient);
  void queryClient.invalidateQueries({ queryKey: ['userTicks'] });
  void queryClient.invalidateQueries({ queryKey: ['userProfileStats'] });
  void queryClient.invalidateQueries({ queryKey: ['userClimbPercentile'] });
  void queryClient.invalidateQueries({ queryKey: ['userAscentsFeed'] });
  void queryClient.invalidateQueries({ queryKey: ['userGroupedAscentsFeed'] });
  void queryClient.invalidateQueries({ queryKey: ['logbook'] });
  void queryClient.invalidateQueries({ queryKey: ['climb'] });
  // The mobile climb library reads ['infiniteSearchClimbs'] plus
  // ['searchClimbsCount']; ['searchClimbs'] is the paged web/other-surface
  // variant. Editing or deleting a tick can move the grade a list row shows, so
  // all three have to refetch (issue #4798).
  void queryClient.invalidateQueries({ queryKey: ['searchClimbs'] });
  void queryClient.invalidateQueries({ queryKey: ['infiniteSearchClimbs'] });
  void queryClient.invalidateQueries({ queryKey: ['searchClimbsCount'] });
  // The Sessions feed and session-detail screens aggregate sends/flashes/grade
  // pyramids straight from these caches; without busting them, editing or
  // deleting a tick leaves those cards showing stale totals until an unrelated
  // refetch (pull-to-refresh, remount past staleTime, or a comment add).
  void queryClient.invalidateQueries({ queryKey: ['sessionGroupedFeed'] });
  void queryClient.invalidateQueries({ queryKey: ['sessionDetail'] });
  void queryClient.invalidateQueries({ queryKey: ['tickBoardOptions'] });
  void queryClient.invalidateQueries({ queryKey: ['board'] });
  void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
  void queryClient.invalidateQueries({ queryKey: ['boardBySlug'] });
  void queryClient.invalidateQueries({ queryKey: ['activityFeed'] });
  void queryClient.invalidateQueries({ queryKey: ['crewFeed'] });
  void queryClient.invalidateQueries({ queryKey: ['betaLinks'] });
  // Everyone's logs on the climb hold the viewer's own row too: its note, its
  // grade, and a place in the climber count.
  void queryClient.invalidateQueries({ queryKey: ['climbLogs'] });
  // Whether each saved climb is sent, where the server is asked for it: the browser app (#6002).
  void queryClient.invalidateQueries({ queryKey: ['myClimbLater'] });
}

function isLogbookRowsQuery({ queryKey }: { queryKey: readonly unknown[] }): boolean {
  return queryKey[2] === 'accumulated' || queryKey[2] === 'fetch';
}

/**
 * The accumulated logbook merges reads additively, so invalidation alone cannot
 * remove a deleted tick or replace an edited row. Patch both its rows and the
 * cached fetch batches, which another mounted reader can merge again later.
 * Coverage markers are Sets rather than rows and must stay untouched.
 */
async function reconcileTickInLogbooks(
  queryClient: QueryClient,
  uuid: string,
  reconcile: (entry: LogbookEntry) => LogbookEntry | null,
  receivedOpinion?: LogbookEntry['currentOpinion'],
): Promise<void> {
  const logbookRowsFilter = { queryKey: ['logbook'], predicate: isLogbookRowsQuery };
  // An older in-flight response must not reintroduce the deleted/edited row
  // after this write. Cancel before reading the live caches: cancellation can
  // revert a query to its previous answer.
  await queryClient.cancelQueries(logbookRowsFilter);
  for (const [queryKey, entries] of queryClient.getQueriesData<LogbookEntry[]>(logbookRowsFilter)) {
    const original = entries?.find((entry) => entry.uuid === uuid);
    if (!entries || !original) {
      continue;
    }
    const patched = reconcile(original);
    const nextEntry =
      patched && receivedOpinion !== undefined
        ? reconcileOpinion(entries, { ...patched, currentOpinion: receivedOpinion })
        : patched;
    const opinion = nextEntry?.currentOpinion;
    const answerTime = queryClient.getQueryState(queryKey)?.dataUpdatedAt;
    const reconciled = entries.flatMap((entry) => {
      if (entry.uuid === uuid) {
        return nextEntry ? [nextEntry] : [];
      }
      // Every sibling carries the same live opinion. Leaving an older copy
      // behind resurrects it as soon as the edited tick is deleted.
      if (
        opinion !== undefined &&
        receivedOpinion !== undefined &&
        entry.angle === nextEntry?.angle &&
        entry.climb_uuid === original.climb_uuid &&
        !entry.currentOpinion?.partial &&
        !opinion?.partial
      ) {
        return [{ ...entry, currentOpinion: opinion }];
      }
      return [entry];
    });
    // Editing one row does not make every other climb in a mixed batch fresh.
    // useLogbook compares these answer times before filing batch rows under a
    // single-climb key, so keep the original timestamp with the patched rows.
    queryClient.setQueryData<LogbookEntry[]>(queryKey, reconciled, { updatedAt: answerTime });
  }
}

function assertTickOwner(adapter: BoardAdapter, generation: number) {
  if (adapter.isAuthEpochCurrent && !adapter.isAuthEpochCurrent(generation)) {
    throw new Error('Account changed during tick mutation');
  }
}

/** Edit an existing tick (status / date / grade / quality / attempts / comment). */
export function useUpdateTick() {
  const adapter = useBoardAdapter();
  const { isAuthenticated, executeHttp, updateTickOffline } = adapter;
  const queryClient = useQueryClient();

  return useMutation({
    networkMode: 'offlineFirst',
    mutationFn: async (variables: { uuid: string; input: UpdateTickInput }) => {
      if (!isAuthenticated) {
        throw new Error('Not authenticated');
      }
      const generation = adapter.captureAuthEpoch?.() ?? 0;
      const queued = await updateTickOffline?.(variables, queryClient);
      assertTickOwner(adapter, generation);
      if (queued) {
        return queued;
      }
      const mirror = await adapter.prepareTickMirror?.(variables.uuid, generation, queryClient);
      assertTickOwner(adapter, generation);
      const response = await executeHttp<UpdateTickResponse, UpdateTickVariables>(UPDATE_TICK, variables);
      assertTickOwner(adapter, generation);
      const currentOpinion = mirror
        ? await mirror(response.updateTick, variables.input)
        : await directEditOpinion(queryClient, executeHttp, response.updateTick, variables.input);
      assertTickOwner(adapter, generation);
      return currentOpinion !== undefined ? { ...response.updateTick, currentOpinion } : response.updateTick;
    },
    onSuccess: async (updatedTick) => {
      await reconcileTickInLogbooks(
        queryClient,
        updatedTick.uuid,
        (entry) => ({
          ...entry,
          angle: updatedTick.angle,
          // A move does not carry the original angle's opinion into the new bucket.
          ...(entry.angle !== updatedTick.angle ? { currentOpinion: undefined } : {}),
          tries: updatedTick.attemptCount,
          quality: updatedTick.quality,
          // A new personal rating wins immediately. Clearing an existing one
          // must also clear its displayed stars; only a row whose raw quality
          // was already null can carry a known synced-rating fallback here.
          effectiveQuality: updatedTick.quality ?? (entry.quality === null ? (entry.effectiveQuality ?? null) : null),
          difficulty: updatedTick.difficulty,
          comment: updatedTick.comment,
          climbed_at: updatedTick.climbedAt,
          is_ascent: updatedTick.status === 'flash' || updatedTick.status === 'send',
          status: updatedTick.status as LogbookEntry['status'],
        }),
        'currentOpinion' in updatedTick ? (updatedTick.currentOpinion as LogbookEntry['currentOpinion']) : undefined,
      );
      // Write-through first so the row is right immediately, then invalidate so
      // the background refetch reconciles anything derived server-side.
      patchTickInAscentFeeds(
        queryClient,
        updatedTick,
        'preserveBoard' in updatedTick && updatedTick.preserveBoard === true,
      );
      invalidateTickDependents(queryClient);
      void queryClient.invalidateQueries({ queryKey: ['localTicks'] });
    },
  });
}

/**
 * Write the server's updated tick straight into every cached feed item that
 * carries it. The invalidation that follows refetches the loaded offset pages
 * sequentially — seconds on a deep logbook — and the grouped logbook re-derives
 * best-entry and summed tries from raw items on render, so patching the item
 * fields is enough for an edited row (status flip, tries change) to display
 * correctly before any refetch lands. Not optimistic: this is the server's own
 * response, so there is nothing to roll back.
 */
function patchTickInAscentFeeds(
  queryClient: QueryClient,
  updatedTick: UpdateTickResponse['updateTick'],
  preserveBoard: boolean,
) {
  // Concrete AscentFeedItem in/out — both feed caches carry exactly that item
  // type, and a narrower cast here would hide a future shape drift. Only the
  // status needs narrowing: the mutation response types it as plain string
  // while feed items carry the union; the values share one server-side enum.
  const patchItem = (item: AscentFeedItem): AscentFeedItem =>
    item.uuid === updatedTick.uuid
      ? {
          ...item,
          status: updatedTick.status as AscentFeedItem['status'],
          attemptCount: updatedTick.attemptCount,
          quality: updatedTick.quality,
          difficulty: updatedTick.difficulty,
          difficultyName:
            updatedTick.difficulty != null ? gradeNameForDifficultyId(updatedTick.difficulty, item.boardType) : null,
          isBenchmark: updatedTick.isBenchmark,
          comment: updatedTick.comment,
          climbedAt: updatedTick.climbedAt,
          angle: updatedTick.angle,
          ...(!preserveBoard
            ? {
                boardId: updatedTick.boardId,
                boardDisplayName: updatedTick.boardDisplayName,
                renderBoard: item.boardId === updatedTick.boardId ? item.renderBoard : null,
              }
            : {}),
        }
      : item;

  queryClient.setQueriesData<InfiniteData<GetUserGroupedAscentsFeedQueryResponse>>(
    { queryKey: ['userGroupedAscentsFeed'] },
    (cached) => {
      if (!cached) {
        return cached;
      }
      return {
        ...cached,
        pages: cached.pages.map((page) => ({
          ...page,
          userGroupedAscentsFeed: {
            ...page.userGroupedAscentsFeed,
            groups: page.userGroupedAscentsFeed.groups.map((group) => ({
              ...group,
              items: group.items.map(patchItem),
            })),
          },
        })),
      };
    },
  );

  queryClient.setQueriesData<InfiniteData<GetUserAscentsFeedQueryResponse>>(
    { queryKey: ['userAscentsFeed'] },
    (cached) => {
      if (!cached) {
        return cached;
      }
      return {
        ...cached,
        pages: cached.pages.map((page) => ({
          ...page,
          userAscentsFeed: {
            ...page.userAscentsFeed,
            items: page.userAscentsFeed.items.map(patchItem),
          },
        })),
      };
    },
  );
}

/**
 * Strip a deleted tick from every cached ascents-feed page by uuid. The
 * invalidation below refetches each loaded 20-item offset page sequentially —
 * seconds on a deep logbook — so without this edit the deleted row would sit
 * visibly in the list until the refetch lands. Lives here (beside the
 * invalidation list) so every delete path — swipe, edit sheet, web — behaves
 * the same and the query-key shape isn't duplicated at call sites.
 */
function stripTickFromAscentFeeds(queryClient: QueryClient, uuid: string) {
  // Grouped variant: remove the tick from its group's items, recompute that
  // group's per-status counts, drop the group when emptied, and decrement the
  // page's totalCount ONLY then (it counts groups). One drop max per delete —
  // duplicate rows across pages are cache artifacts.
  queryClient.setQueriesData<InfiniteData<GetUserGroupedAscentsFeedQueryResponse>>(
    { queryKey: ['userGroupedAscentsFeed'] },
    (cached) => {
      if (!cached) {
        return cached;
      }
      const holdsTick = cached.pages.some((page) =>
        page.userGroupedAscentsFeed.groups.some((group) => group.items.some((item) => item.uuid === uuid)),
      );
      if (!holdsTick) {
        return cached;
      }
      // Decide the drop FIRST: totalCount copies live on every page, and a
      // flag mutated during the map would miss pages processed before the
      // emptied group's page (breaking the lockstep invariant the flat strip
      // documents).
      const groupDropped = cached.pages.some((page) =>
        page.userGroupedAscentsFeed.groups.some((group) => group.items.length === 1 && group.items[0].uuid === uuid),
      );
      return {
        ...cached,
        pages: cached.pages.map((page) => {
          const groups = page.userGroupedAscentsFeed.groups
            .map((group) => {
              if (!group.items.some((item) => item.uuid === uuid)) {
                return group;
              }
              const items = group.items.filter((item) => item.uuid !== uuid);
              if (items.length === 0) {
                return null;
              }
              return {
                ...group,
                items,
                flashCount: items.filter((item) => item.status === 'flash').length,
                sendCount: items.filter((item) => item.status === 'send').length,
                attemptCount: items.filter((item) => item.status === 'attempt').length,
              };
            })
            .filter((group): group is NonNullable<typeof group> => group !== null);
          return {
            ...page,
            userGroupedAscentsFeed: {
              ...page.userGroupedAscentsFeed,
              groups,
              totalCount: groupDropped
                ? Math.max(0, page.userGroupedAscentsFeed.totalCount - 1)
                : page.userGroupedAscentsFeed.totalCount,
            },
          };
        }),
      };
    },
  );

  queryClient.setQueriesData<InfiniteData<GetUserAscentsFeedQueryResponse>>(
    { queryKey: ['userAscentsFeed'] },
    (cached) => {
      if (!cached) {
        return cached;
      }
      // Each page carries a copy of the whole feed's totalCount — keep it
      // consistent with the strip so a surface reading the total isn't
      // stale-high until the background refetch reconciles. One tick = one off
      // the total, even if offset-pagination overlap duplicated its row across
      // cached pages (the duplicates are cache artifacts, not extra ticks).
      // Decrementing EVERY page (not just pages holding the row) is deliberate:
      // the copies must stay in lockstep, and the refetch re-syncs any page
      // whose copy had already drifted.
      const anyRemoved = cached.pages.some((page) => page.userAscentsFeed.items.some((item) => item.uuid === uuid));
      if (!anyRemoved) {
        return cached;
      }
      return {
        ...cached,
        pages: cached.pages.map((page) => ({
          ...page,
          userAscentsFeed: {
            ...page.userAscentsFeed,
            items: page.userAscentsFeed.items.filter((item) => item.uuid !== uuid),
            totalCount: Math.max(0, page.userAscentsFeed.totalCount - 1),
          },
        })),
      };
    },
  );
}

/** `withVideos` also takes the climb videos on it down. Only after the climber was told, and never by itself. */
export type TickToDelete = string | { uuid: string; withVideos: boolean };

const uuidOf = (tick: TickToDelete) => (typeof tick === 'string' ? tick : tick.uuid);

/** Delete a tick by uuid. */
export function useDeleteTick() {
  const adapter = useBoardAdapter();
  const { isAuthenticated, executeHttp } = adapter;
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (tick: TickToDelete) => {
      const uuid = uuidOf(tick);
      // An older server doesn't know the argument, so only a delete that needs it says it.
      const document = typeof tick !== 'string' && tick.withVideos ? DELETE_TICK_WITH_VIDEOS : DELETE_TICK;
      if (!isAuthenticated) {
        throw new Error('Not authenticated');
      }
      const generation = adapter.captureAuthEpoch?.() ?? 0;
      const mirror = await adapter.prepareTickMirror?.(uuid, generation, queryClient);
      assertTickOwner(adapter, generation);
      const response = await executeHttp<DeleteTickMutationResponse, DeleteTickMutationVariables>(document, {
        uuid,
      });
      assertTickOwner(adapter, generation);
      if (response.deleteTick) {
        await mirror?.(null);
        assertTickOwner(adapter, generation);
      }
      return response.deleteTick;
    },
    onSuccess: async (_data, tick) => {
      const uuid = uuidOf(tick);
      await reconcileTickInLogbooks(queryClient, uuid, () => null);
      stripTickFromAscentFeeds(queryClient, uuid);
      invalidateTickDependents(queryClient);
      void queryClient.invalidateQueries({ queryKey: ['localTicks'] });
    },
  });
}
