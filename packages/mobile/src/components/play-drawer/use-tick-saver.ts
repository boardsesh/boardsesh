// The one place a mobile tick is saved.
//
// The Log ascent sheet (through useQuickTickForm) and the workout player's
// one-tap buttons both log through here, so every tick gets the same board
// stamping, privacy choice, flash rule, analytics event, error copy and timer
// side effects. The caller owns its own fields and what happens after a save
// (toast, reset, closing the sheet). Those side effects run even when the caller
// has unmounted by the time the save lands (`saveSurvivingUnmount`).
//
// None of this runs from outbox replay: the drainer delivers a queued tick
// without this hook, so a tick that reaches the server twenty minutes late can
// never fire analytics twice or reset a live timer.
import { useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { resolveTickBoardContext, clampAttempts, type BoardPlaceRecord, type TickStatus } from '@boardsesh/play-view';
import {
  useOptionalBoardActions,
  useOptionalBoardLogbook,
  useSaveTick,
  logbookClimbAngleKey,
  type SaveTickOptions,
} from '@boardsesh/board-react';
import { toBoardName, type TickClimbIdentity } from '@boardsesh/board-config';
import { SHARED_EVENTS, boardTypeProperty } from '@boardsesh/analytics';
import type { UserBoard } from '@boardsesh/shared-schema';
import { usePublicationAudience } from '../privacy/use-publication-audience';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { useGymWallKeys } from '../../providers/queue/use-reachable-board-keys';
import { useClimberBoards } from '../../hooks/use-climber-boards';
import { sprayWallUuidFor, sprayWallWhereabouts } from '../../lib/spray/spray-wall-registry';
import { useSprayWallToken } from '../../lib/spray/use-spray-wall-token';
import { extractGraphqlCode } from '../../lib/graphql/extract-error-message';
import { QueueActionsContext } from '../../providers/queue/queue-contexts';
import { getEffectiveRestPacing } from '../../hooks/use-effective-rest-pacing';
import { noteSessionTimerTick } from '../../lib/session-timer/tick-events';
import { nowMs } from '../../lib/clock';
import { getRestTimerStartMs } from '../../lib/rest-timer';
import { isTickFreshEnoughToArm } from '../../lib/rest-timer-auto-advance';
import { noteRestTimerTick } from '../../lib/rest-timer-store';
import {
  restTimerForegroundGeneration,
  sameRestTimerForeground,
  restTimerControlGeneration,
  sameRestTimerControlGeneration,
} from '../../lib/rest-timer-foreground-state';
import { attributeTickToQueueItem, type TickAttributionCandidate } from '../../lib/tick-attribution';
import { noteWorkoutRunTick } from '../../lib/workout-run-store';
import { useBoardPresenceControls } from '../../providers/board-presence-provider';
import { useLocalPendingTicks } from '../../hooks/use-local-ticks';
import { useIsOffline } from '../../hooks/use-is-offline';
import { track } from '../../lib/analytics';
import { hapticError } from '../../lib/haptics';

/** Where the tick was logged from, as Tick Logged reports it. */
export type TickSurface = 'mobile_quick_tick' | 'mobile_workout_runner';

export type UseTickSaverInput = {
  climb?: TickClimbIdentity;
  climbUuid: string;
  boardName: string;
  layoutId?: number;
  sizeId?: number;
  setIds?: string;
  sessionId?: string | null;
  /**
   * The board context is snapshotted when this turns true (and on a new climb),
   * so a presence or active-board change while the climber types can't move the
   * ascent to another wall. The sheet passes its visibility. A caller with no
   * open/close moment (the workout's one-tap Fell / Sent, where the tap is the
   * commit) leaves it out, and every save takes the board as it is right then.
   */
  active?: boolean;
  surface: TickSurface;
};

/** What one tick says. The saver adds the climb, board, session and privacy. */
export type TickSaveFields = {
  status: TickStatus;
  /** The tries the climber was shown. Clamped to the server's rules inside (a flash is one try). */
  attemptCount: number;
  angle: number;
  isMirror: boolean;
  isBenchmark: boolean;
  /** Stars; 0 or null means no rating. */
  quality: number | null;
  difficulty: number | null;
  comment: string;
  /** The exact instant to log. The rest timer anchors on this same value. */
  climbedAtIso: string;
  reportingTime?: SaveTickOptions['reportingTime'];
  /** The community send count for this angle, when the caller knows it. Local only. */
  baseAscensionistCount?: number;
  /** The picked difficulty's grade name, for analytics only. */
  gradeName?: string | null;
  /** Tick sheet only (#7343): the climber picked an angle other than the one the sheet opened at. */
  angleChanged?: boolean;
  /** Tick sheet only (#7343): the climber edited the timestamp. */
  dateChanged?: boolean;
  /**
   * The queue item this tick is meant for, when the caller knows it better than
   * the wall does: a one-tap Fell / Sent just after the wall moved on is for the
   * climb it left. Left out, it is the committed current item. Either way the
   * tick counts for it only when it is that item's climb at the angle the item
   * is up at (`attributeTickToQueueItem`).
   */
  queueItem?: TickAttributionCandidate;
};

export type TickSaveHandlers = {
  /** After the side effects. The tick's uuid, when the save returned one. */
  onSaved?: (tickUuid: string | null) => void;
  /** The failure in the climber's language. */
  onFailed?: (message: string) => void;
};

export type TickSaver = {
  /** Starts a save. False when one is already in flight and nothing was sent. */
  save: (fields: TickSaveFields, handlers?: TickSaveHandlers) => boolean;
  isPending: boolean;
  privacy: ReturnType<typeof usePublicationAudience>;
  /** The board the tick is logged on: the climb's own, which may not be the active one. */
  tickBoardName: string;
};

/**
 * The shape the save resolves with. Optional because the save path's test
 * doubles resolve with nothing, and a missing uuid is only ever reported as null.
 */
type SavedTickResult = { savedTick: { uuid: string } } | undefined;

export function useTickSaver({
  climb,
  climbUuid,
  boardName,
  layoutId,
  sizeId,
  setIds,
  sessionId,
  active,
  surface,
}: UseTickSaverInput): TickSaver {
  const { t: tClimbs } = useTranslation('climbs');
  const { t: tSettings } = useTranslation('settings');
  const privacy = usePublicationAudience(climbUuid);
  const { enabled: boardPresenceEnabled, boardId: boardPresenceBoardId } = useBoardPresenceControls();
  // The committed current climb is READ when a save starts, never subscribed:
  // the play drawer must not re-render on every queue change. Optional, because
  // a sheet rendered without a QueueProvider (a test, a story) has no wall to
  // attribute a tick to.
  const getQueueSnapshot = useContext(QueueActionsContext)?.getQueueSnapshot;

  const { data: liveActiveBoard } = useActiveBoard();
  // The active board and the wall bound through presence are a snapshot of
  // opening the form, not a live binding that can move the ascent to another
  // wall while someone types. With no form (`active` left out) there is nothing
  // to snapshot: each save takes the wall as it is, so a board bound after the
  // row appeared still counts.
  const formRef = useRef<OpenTickForm | null>(null);
  const openForm = formRef.current;
  const opensForm =
    active === undefined || !openForm || openForm.climbUuid !== climbUuid || (active && !openForm.active);
  const form: OpenTickForm = opensForm
    ? {
        climbUuid,
        active,
        activeBoard: liveActiveBoard ?? null,
        presenceBoardId: boardPresenceEnabled ? boardPresenceBoardId : null,
        seenHere: false,
      }
    : { ...openForm, active };
  // What says where the climb's board is, against the board the form opened on:
  // the walls its gym lists and whether that listing has loaded, and the
  // climber's own and followed boards. A tick leaves the session only when that
  // evidence puts its board in another building. Everything else is read live,
  // so evidence that lands while the form is open counts at save.
  const { keys: listedGymWallKeys, listingKnown } = useGymWallKeys(form.activeBoard);
  const { viewerUserId, boards: climberBoards } = useClimberBoards();
  const tickContext = resolveTickBoardContext(
    climb,
    { boardName, layoutId, sizeId, setIds },
    form.activeBoard ? { ...form.activeBoard, boardName: form.activeBoard.boardType } : null,
    form.presenceBoardId,
    {
      reachableConfigKeys: listedGymWallKeys,
      listingKnown,
      boardRecordsFor: (recordBoardName, recordLayoutId) =>
        boardRecordsOfModel(recordBoardName, recordLayoutId, climberBoards),
      viewerUserId,
      wallUuidFor: sprayWallUuidFor,
    },
  );
  // Ask for the climb's spray wall and re-render when it lands: until the
  // registry holds it, the tick cannot name the wall an unlisted wall needs, nor
  // say where it is.
  useSprayWallToken(tickContext.boardName, tickContext.layoutId);
  // Once the form has seen its board in this room, it stays there: a refetch
  // that drops the wall from the listing does not move the climber out.
  formRef.current = { ...form, seenHere: form.seenHere || tickContext.sessionPlace === 'here' };
  // A climb from a board known to be in another building was not climbed in this
  // session, so its tick leaves the session (and the session's workout log)
  // alone. A board not known to be elsewhere keeps it: a tick saved without the
  // session never joins it later.
  const joinsSession = formRef.current.seenHere || tickContext.sessionPlace !== 'elsewhere';
  const tickSessionId = joinsSession ? sessionId : null;
  const saveTick = useSaveTick(toBoardName(tickContext.boardName));

  // Read through a ref so save's identity doesn't change on every connectivity
  // flip. A save that fails while offline has already exhausted the local write,
  // the retry ladder and the outbox degrade — the network error's own message is
  // a technical, English-only string, so say what happened in the climber's
  // language instead. Online, the error's own message is worth reading and stays.
  const isOffline = useIsOffline();
  const isOfflineRef = useRef(isOffline);
  isOfflineRef.current = isOffline;

  const save = useCallback(
    (fields: TickSaveFields, handlers?: TickSaveHandlers): boolean => {
      if (saveTick.isPending) {
        return false;
      }
      const { status, climbedAtIso } = fields;
      // Mirrors the server's flash-is-one-try rule; a no-op for every value the picker can show.
      const attemptCount = clampAttempts(fields.attemptCount, status);
      const quality = fields.quality !== null && fields.quality > 0 ? fields.quality : null;
      // Which queue item this tick counts for, decided now: by the time the save
      // lands the wall may have moved on, and the tick still belongs to the climb
      // that was up when the climber logged it. Only at the angle it is up at: a
      // send picked at another angle in the form still saves, but counts for no
      // queue item, so it never moves the wall or lands in the workout's log.
      // A climb from another building is never the climb up on this wall.
      const queueItemUuid = joinsSession
        ? attributeTickToQueueItem(
            { climbUuid, angle: fields.angle },
            fields.queueItem ?? getQueueSnapshot?.().currentClimbQueueItem ?? null,
          )
        : null;
      // Whether this tick is a go of the workout (a 4x4 rep, a limit try), also
      // decided now. A tick dated more than a minute before it was logged is
      // history (yesterday's send logged with the date picker), by the rest
      // timer's own rule: never a rep, never a try. As a rep it would close the
      // set one real rep early and move the wall. Judged when the climber logs
      // it, not when the save lands, so a go whose save is slow still counts;
      // the rest timer is handed the same instant below.
      const loggedAtMs = nowMs();
      const foregroundAtLog = restTimerForegroundGeneration();
      const controlAtLog = restTimerControlGeneration();
      const isWorkoutGo = isTickFreshEnoughToArm(getRestTimerStartMs(climbedAtIso) ?? loggedAtMs, loggedAtMs);

      saveSurvivingUnmount(
        saveTick,
        {
          climbUuid,
          ...(privacy.publication ? { privacy: privacy.publication } : {}),
          angle: fields.angle,
          isMirror: fields.isMirror,
          status,
          attemptCount,
          quality,
          difficulty: fields.difficulty,
          isBenchmark: fields.isBenchmark,
          baseAscensionistCount: fields.baseAscensionistCount,
          comment: fields.comment,
          climbedAt: climbedAtIso,
          reportingTime: fields.reportingTime,
          ...(tickSessionId ? { sessionId: tickSessionId } : {}),
          ...(tickContext.layoutId != null ? { layoutId: tickContext.layoutId } : {}),
          ...('sizeId' in tickContext ? { sizeId: tickContext.sizeId, setIds: tickContext.setIds } : {}),
          ...('boardId' in tickContext ? { boardId: tickContext.boardId } : {}),
          ...('boardUuid' in tickContext ? { boardUuid: tickContext.boardUuid } : {}),
        },
        {
          onSuccess: (result: SavedTickResult) => {
            // One event per committed tick. This used to fire QuickTickSaved and
            // TickLogged back to back with the same climb/status, plus a
            // TickButtonClicked on the way in — four events per tick once
            // QuickTickOpened is counted. TickLogged is the canonical
            // cross-platform join event, so it absorbed QuickTickSaved's payload.
            track(SHARED_EVENTS.TickLogged, {
              climbUuid,
              layoutId: layoutId ?? null,
              // The board the tick was logged on, which is the tick's own board
              // and not necessarily the active one. `layoutId` cannot classify a
              // spray wall; this can.
              ...boardTypeProperty(boardName),
              status,
              platform: 'mobile',
              surface,
              attemptCount,
              hasQuality: quality !== null,
              hasDifficulty: fields.difficulty !== null,
              difficulty: fields.difficulty,
              grade: fields.gradeName ?? null,
              hasComment: fields.comment.length > 0,
              ...(fields.angleChanged !== undefined ? { angleChanged: fields.angleChanged } : {}),
              ...(fields.dateChanged !== undefined ? { dateChanged: fields.dateChanged } : {}),
            });
            const landedAtMs = nowMs();
            // No haptic here: the caller's saved toast plays the success haptic.
            // Tell the session timer's sinks (the paired gym timer). A Rogue
            // timer is only connected while this phone drives the wall (see
            // RogueTimerProvider), so a passenger's tick can't touch it, and the
            // sink decides whether this tick restarts it. Never throws.
            noteSessionTimerTick(climbedAtIso, landedAtMs);
            // Anchor the in-app rest timer on the same instant (#5378). No-op
            // unless the climber armed it. This runs on the offline-queued
            // delivery too, which is correct: a rest timer is about when YOU
            // logged the send, not when the server heard about it. The outbox
            // drainer replays without this hook, so a tick delivered twenty
            // minutes later can never reset a live timer. The status and queue
            // item are what a workout stage's advance rule reads (#5380). It
            // judges the tick fresh or history at `loggedAtMs`, as `isWorkoutGo`
            // does, so a rep whose save is slow still earns the set rest's
            // advance; `landedAtMs` only caps the anchor.
            if (sameRestTimerForeground(foregroundAtLog) && sameRestTimerControlGeneration(controlAtLog)) {
              noteRestTimerTick(
                climbedAtIso,
                getEffectiveRestPacing().mode,
                landedAtMs,
                { status, queueItemUuid },
                loggedAtMs,
              );
            }
            const tickUuid = result?.savedTick.uuid ?? null;
            // The workout's own count of tries and sends, by queue item: only a
            // go of the workout (`isWorkoutGo`, above) on a climb of this
            // session's run. The tick names the item's climb (attribution
            // checked climb and angle), so it also fills in a climb the run
            // record lost, and the server copy can still be built (#6903).
            if (queueItemUuid !== null && tickSessionId && isWorkoutGo) {
              noteWorkoutRunTick(
                tickSessionId,
                {
                  queueItemUuid,
                  status,
                  climbedAt: climbedAtIso,
                  ...(tickUuid ? { tickUuid } : {}),
                },
                { climbUuid, angle: fields.angle, isMirror: fields.isMirror },
              );
            }
            handlers?.onSaved?.(tickUuid);
          },
          onError: (error: unknown) => {
            hapticError();
            track(SHARED_EVENTS.QuickTickFailed, { climbUuid, layoutId: layoutId ?? null, surface });
            const resolveOnError = () => {
              if (hasGraphqlErrorCode(error, 'PRIVACY_REVISION_CONFLICT')) {
                return tSettings('privacy.revisionChanged');
              }
              if (isOfflineRef.current) {
                return tClimbs('mobile.logAscent.offlineErrorMessage');
              }
              if (isClimbNotFound(error)) {
                return (
                  // The setter deleted it (#5960), or it never existed. The server's
                  // own words are English-only, so say it in the climber's language.
                  tClimbs('mobile.logAscent.climbDeletedMessage')
                );
              }
              if (error instanceof Error && error.message) {
                return error.message;
              }
              return tClimbs('mobile.logAscent.errorMessage');
            };
            const message = resolveOnError();
            handlers?.onFailed?.(message);
          },
        },
      );
      return true;
    },
    [
      saveTick,
      privacy.publication,
      climbUuid,
      boardName,
      layoutId,
      joinsSession,
      tickSessionId,
      tickContext,
      surface,
      getQueueSnapshot,
      tClimbs,
      tSettings,
    ],
  );

  return {
    save,
    isPending: saveTick.isPending,
    privacy,
    tickBoardName: tickContext.boardName,
  };
}

/**
 * Whether the climber has logged this climb at this angle before, which decides
 * Flash vs Send. When the answer isn't known yet it says yes, so the button
 * reads Send: a wrong Send costs a label, a wrong Flash writes a phantom flash.
 *
 * Mobile's `Climb.userAscents`/`userAttempts` GraphQL fields aren't populated
 * server-side, so this reads the user's accumulated logbook (denormalised via
 * `BoardProvider` → `useLogbook`) directly — the same source the climb-row
 * status glyph reads. Two failure modes it guards against:
 * 1. `BoardProvider` not mounted → no logbook context at all → history assumed.
 * 2. Provider is mounted but this climb's ticks haven't been fetched yet → the
 *    lookup returns nothing. `getLogbook` is triggered on mount (idempotent
 *    thanks to useLogbook's fetched-uuid dedupe) so the answer becomes
 *    authoritative on the next render after the fetch resolves.
 *
 * It reads the prebuilt `logbookByClimbAngle` index (an O(1) Map lookup the
 * BoardProvider rebuilds once per logbook change) rather than scanning the raw
 * `logbook` array — otherwise every logbook merge while the caller is mounted
 * (own tick saves, list paging, peer ticks in a session) re-runs an O(logbook)
 * scan. Same index `useAscentStatus` reads.
 *
 * `boardName` is the tick's board (`TickSaver.tickBoardName`), which keys the
 * locally queued ticks.
 */
export function useHasPriorTickHistory(climbUuid: string, boardName: string, angle: number): boolean {
  const boardActions = useOptionalBoardActions();
  const boardLogbook = useOptionalBoardLogbook();
  const { data: localPendingTicks = 0 } = useLocalPendingTicks(climbUuid, boardName);
  useEffect(() => {
    if (!boardActions) {
      return;
    }
    void boardActions.getLogbook([climbUuid]);
  }, [boardActions, climbUuid]);

  return useMemo(() => {
    // A locally-queued tick that hasn't drained yet still counts as history so
    // the label stays `Send` while offline.
    // The pending count is per climb, not per angle, so an offline-queued 40°
    // tick also reads Send at 45°. Conservative on purpose: a wrong Send costs a
    // label, a wrong Flash writes a phantom flash.
    if (localPendingTicks > 0) {
      return true;
    }
    // No provider → assume history so the label stays `Send` (failure mode 1).
    if (!boardLogbook) {
      return true;
    }
    // Not fetched yet → also assume history (failure mode 2). An empty index
    // lookup can't distinguish "no ticks" from "not loaded", and guessing
    // "no ticks" offers a green Flash on a climb the user has sent many times;
    // tapping it in that window writes a phantom flash, which is worse than a
    // Send label that resolves to Flash a moment later (#3940).
    if (!boardLogbook.fetchedLogbookClimbUuids.has(climbUuid)) {
      return true;
    }
    // Flash vs Send asks about the angle being logged, not the one the caller
    // opened at: a climb sent at 40° is a flash candidate at 45°.
    return (boardLogbook.logbookByClimbAngle.get(logbookClimbAngleKey(climbUuid, angle))?.length ?? 0) > 0;
  }, [boardLogbook, climbUuid, angle, localPendingTicks]);
}

/**
 * The first ascent of a spray climb (#5971): nobody has sent it, so the
 * climber's grade becomes the climb's grade. Spray only, where the climbers'
 * vote is the grade. `baseAscensionistCount` belongs to one angle, so a caller
 * logging at another angle must not treat this as a first ascent.
 */
export function isFirstAscentTick(boardName: string | undefined, baseAscensionistCount: number): boolean {
  return boardName === 'spray' && baseAscensionistCount === 0;
}

/**
 * The form as it opened: the climb, and the active board and presence-bound wall
 * then. `seenHere` is whether any render since then placed the climb's board in
 * this room.
 */
type OpenTickForm = {
  climbUuid: string;
  active: boolean | undefined;
  activeBoard: UserBoard | null;
  presenceBoardId: number | null;
  seenHere: boolean;
};

/**
 * The records the app holds for boards of one model, as evidence of where a
 * tick's board is: the climber's own and followed boards of that model and, on
 * a spray layout, the wall's own record from the registry.
 *
 * The climber's boards are `myBoards`' first page only (20, pinned and recently
 * opened first). A board past it is no evidence either way: a home board there
 * keeps the session, and a followed wall at this gym there cannot keep it.
 */
function boardRecordsOfModel(
  boardName: string,
  layoutId: number,
  climberBoards: readonly UserBoard[],
): BoardPlaceRecord[] {
  const records: BoardPlaceRecord[] = climberBoards.filter(
    (board) => board.boardType === boardName && board.layoutId === layoutId,
  );
  const wallWhereabouts = sprayWallWhereabouts(boardName, layoutId);
  if (wallWhereabouts) {
    records.push(wallWhereabouts);
  }
  return records;
}

/**
 * Starts the save and runs its outcome callbacks even when the caller is gone by
 * the time it settles. `mutate(variables, { onSuccess })` would not: React Query
 * calls a per-call callback only while the hook's observer still has a listener,
 * and the one-tap Fell / Sent row (or the whole player) can unmount before a slow
 * save lands, which would drop the rest timer's anchor, the workout's tick log
 * entry, Tick Logged and the toast. The `mutateAsync` promise settles either way,
 * and each save keeps its own callbacks, so a second save can't take over the
 * first one's.
 */
function saveSurvivingUnmount(
  saveTick: Pick<ReturnType<typeof useSaveTick>, 'mutateAsync'>,
  variables: SaveTickOptions,
  outcome: { onSuccess: (result: SavedTickResult) => void; onError: (error: unknown) => void },
): void {
  void saveTick.mutateAsync(variables).then(outcome.onSuccess, outcome.onError);
}

/** A save the server refused because the climb is gone (`saveTick`'s CLIMB_NOT_FOUND). */
function isClimbNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const lifted = (error as { extensions?: { code?: unknown } | null }).extensions?.code;
  return (typeof lifted === 'string' ? lifted : extractGraphqlCode(error)) === 'CLIMB_NOT_FOUND';
}
