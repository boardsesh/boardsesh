import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { isClimbBoardAvailable } from '../../lib/boards/climb-render-board';
import { boardHidesWithdrawnClimbs } from '@boardsesh/offline-sync/withdrawn-climb';
import { isClimbWithdrawn } from '../../db/queries/withdrawn-climb';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { AccessibilityActionEvent } from 'react-native';
import { useTranslation } from 'react-i18next';
import { buildPlayDrawerMenuRows } from '../play-drawer/play-drawer-menu-rows';
import {
  boardConfigsMatch,
  useDrawerHost,
  type BoardConfig,
  type ClimbActionsTarget,
} from '../../providers/drawer-host-provider';
import { useQueueData, useActiveClimbUuid } from '../../providers/queue-provider';
import { useTheme } from '../../providers/theme-provider';
import { useClimbModerationEnabled } from '../../providers/feature-flags-provider';
import { useSprayWallIsArchived } from '../../lib/spray/use-spray-wall-archive';
import { useIsSavedForLater } from '../../hooks/use-climb-later-saves';
import { climbLaterTargetOf } from '../../lib/climb-later/climb-later-target';
import { useIsClimbFavorited } from '../../hooks/use-is-climb-favorited';
import { reportHandledError } from '../../lib/error-reporting';
import { getCredentialGeneration } from '../../lib/privacy/privacy-cache';
import { usePrivacyScopedState } from '../../hooks/use-privacy-scoped-state';
import { usePickVideoFor } from '../climb-videos/use-add-video';
import { getClimbActionPresenters, openAfterSourceSheet, openPresentedClimbAction } from './climb-action-presenters';
import { buildClimbMenuItems } from './climb-menu-items';
import { useClimbActions, type ClimbActionId } from './use-climb-actions';
import { useDeleteClimbAction, type RequestDeleteClimb } from './use-delete-climb-action';

import { LIST_GROUPS, ALL_BUTTONS_HIDDEN } from './climb-list-menu-options';

type Selection = { target: ClimbActionsTarget; id: ClimbActionId; nonce: number; credentialGeneration: number };

/**
 * The queue and board state a row's menu reads. It changes on every crew queue
 * edit, so it lives in a store, not in a context value: each row subscribes to
 * the one boolean it needs (is this climb on the wall, can this slot be
 * replayed, is this the stored board), and re-renders only when that flips.
 */
type MenuQueueState = {
  activeClimbUuid: string | null | undefined;
  replayableSlots: ReadonlySet<string>;
  activeBoardConfig: BoardConfig | null;
};
type MenuQueueStore = {
  getState: () => MenuQueueState;
  setState: (next: MenuQueueState) => void;
  subscribe: (listener: () => void) => () => void;
};

function createMenuQueueStore(initial: MenuQueueState): MenuQueueStore {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    setState: (next) => {
      if (next === state) {
        return;
      }
      state = next;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The stable half: who is looking, and the one command entry point. */
type MenuRuntime = {
  currentUserId: string | null;
  isAuthenticated: boolean;
  execute: (target: ClimbActionsTarget, id: ClimbActionId) => void;
  queueStore: MenuQueueStore;
};
const MenuRuntimeContext = createContext<MenuRuntime | null>(null);

const EMPTY_SLOTS: ReadonlySet<string> = new Set<string>();
const subscribeToNothing = () => () => undefined;

function useMenuQueueFlag(store: MenuQueueStore | undefined, select: (state: MenuQueueState) => boolean): boolean {
  return useSyncExternalStore(
    store?.subscribe ?? subscribeToNothing,
    () => (store ? select(store.getState()) : false),
    () => false,
  );
}

/** One command host for all row menus: scrolling starts no per-climb requests. */
export function ClimbMenusProvider({
  currentUserId,
  isAuthenticated,
  activeBoardConfig = null,
  children,
}: {
  currentUserId: string | null;
  isAuthenticated: boolean;
  /** The stored active board: a menu on another board can't read its favourite. */
  activeBoardConfig?: BoardConfig | null;
  children: ReactNode;
}) {
  const [selection, setSelection] = usePrivacyScopedState<Selection>(null);
  const nonce = useRef(0);
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const boardVisibilityRef = useRef(isBoardConfigVisible);
  boardVisibilityRef.current = isBoardConfigVisible;
  const activeClimbUuid = useActiveClimbUuid();
  // The rows `findReplayFromHereItem` replays from: History, in now-slot mode
  // only. Subscribed to the mode itself, so turning it off or on redraws the
  // menus without waiting for a queue edit. Indexed once, not scanned per row.
  const { queue, currentClimbQueueItem, nowSlotMode = false } = useQueueData();
  const replayableSlots = useMemo(() => {
    if (!nowSlotMode) {
      return EMPTY_SLOTS;
    }
    const currentIndex = queue.findIndex((item) => item.uuid === currentClimbQueueItem?.uuid);
    if (currentIndex <= 0) {
      return EMPTY_SLOTS;
    }
    return new Set(queue.slice(0, currentIndex).map((item) => item.uuid));
  }, [queue, currentClimbQueueItem, nowSlotMode]);
  const queueState = useMemo<MenuQueueState>(
    () => ({ activeClimbUuid, replayableSlots, activeBoardConfig }),
    [activeClimbUuid, replayableSlots, activeBoardConfig],
  );
  const [queueStore] = useState(() => createMenuQueueStore(queueState));
  // Before paint, so a row never draws a menu one queue state behind.
  useLayoutEffect(() => queueStore.setState(queueState), [queueStore, queueState]);
  const execute = useCallback(
    (target: ClimbActionsTarget, id: ClimbActionId) => {
      const attempt = ++nonce.current;
      const credentialGeneration = getCredentialGeneration();
      const canExecute = () =>
        attempt === nonce.current &&
        credentialGeneration === getCredentialGeneration() &&
        isClimbBoardAvailable(target.climb, target.boardConfig, boardVisibilityRef.current);
      if (!canExecute()) {
        return;
      }
      const select = () => setSelection({ target, id, nonce: attempt, credentialGeneration });
      if (
        !boardHidesWithdrawnClimbs(target.climb.boardType) &&
        !boardHidesWithdrawnClimbs(target.boardConfig.boardName)
      ) {
        select();
        return;
      }
      void isClimbWithdrawn(target.climb.uuid)
        .then((withdrawn) => {
          if (!withdrawn && canExecute()) {
            select();
          }
        })
        .catch(() => {
          // Keep a potentially withdrawn cached route out of the action host.
        });
    },
    [setSelection],
  );
  const complete = useCallback(() => setSelection(null), [setSelection]);
  // Delete closes the menu (`complete`, which unmounts the executor) before it
  // asks and sends. A browser view's flow stops with its owner, so the
  // executor cannot own it; owned here, every row shares one per-climb guard.
  const requestDeleteClimb = useDeleteClimbAction();
  const runtime = useMemo(
    () => ({ currentUserId, isAuthenticated, execute, queueStore }),
    [currentUserId, isAuthenticated, execute, queueStore],
  );
  return (
    <MenuRuntimeContext.Provider value={runtime}>
      {children}
      {selection &&
      isClimbBoardAvailable(selection.target.climb, selection.target.boardConfig, isBoardConfigVisible) ? (
        <ClimbActionExecutor
          key={selection.nonce}
          selection={selection}
          currentUserId={currentUserId}
          isAuthenticated={isAuthenticated}
          onComplete={complete}
          requestDeleteClimb={requestDeleteClimb}
        />
      ) : null}
    </MenuRuntimeContext.Provider>
  );
}

type CommandHostProps = {
  selection: Selection;
  currentUserId: string | null;
  isAuthenticated: boolean;
  onComplete: () => void;
  requestDeleteClimb: RequestDeleteClimb;
};

function ClimbActionExecutor({
  selection,
  currentUserId,
  isAuthenticated,
  onComplete,
  requestDeleteClimb,
}: CommandHostProps) {
  const [target, setTarget] = useState<ClimbActionsTarget | null>(
    selection.target.resolveClimb ? null : selection.target,
  );
  useEffect(() => {
    const resolve = selection.target.resolveClimb;
    if (!resolve) {
      return;
    }
    let active = true;
    void resolve()
      .then((climb) => {
        if (!active || selection.credentialGeneration !== getCredentialGeneration()) {
          return;
        }
        if (climb) {
          setTarget({ ...selection.target, climb });
        } else {
          onComplete();
        }
      })
      .catch((error: unknown) => {
        reportHandledError(error, { tags: { source: 'climb-menu', op: 'resolve' } });
        if (active) {
          onComplete();
        }
      });
    return () => {
      active = false;
    };
  }, [selection, onComplete]);
  return target ? (
    <ClimbActionRunner
      selection={selection}
      target={target}
      currentUserId={currentUserId}
      isAuthenticated={isAuthenticated}
      onComplete={onComplete}
      requestDeleteClimb={requestDeleteClimb}
    />
  ) : null;
}

function ClimbActionRunner({
  selection,
  target,
  currentUserId,
  isAuthenticated,
  onComplete,
  requestDeleteClimb,
}: CommandHostProps & { target: ClimbActionsTarget }) {
  const { openAddToPlaylist } = useDrawerHost();
  // Only a menu opened inside `/play` (it carries the route's dismiss waiter)
  // hands its sheets to the player. A modal route that hosts its own playlist
  // sheet (the moderation feed) gets Add to playlist there; anything else
  // presents from the root as it always did.
  const presenters = target.dismissPlayerAndWait ? getClimbActionPresenters() : null;
  const selectPlaylist = useCallback(() => {
    if (presenters) {
      openPresentedClimbAction(presenters, 'playlist', target);
    } else if (target.openPlaylistInRoute) {
      target.openPlaylistInRoute(target.climb, target.boardConfig);
    } else {
      openAddToPlaylist(target.climb, target.boardConfig);
    }
    onComplete();
  }, [openAddToPlaylist, target, onComplete, presenters]);
  const pickVideo = usePickVideoFor();
  const addBetaVideo = () => {
    if (presenters) {
      return () => openPresentedClimbAction(presenters, 'beta', target);
    }
    return pickVideo
      ? () => openAfterSourceSheet(target, () => pickVideo(target.climb, target.boardConfig, target.logUuids))
      : undefined;
  };
  const items = useClimbActions({
    ...target,
    currentUserId,
    isAuthenticated,
    onSelectPlaylist: selectPlaylist,
    onAfterAction: onComplete,
    resolveFavoriteOnAction: true,
    requestDeleteClimb,
    onTick: presenters ? () => openPresentedClimbAction(presenters, 'tick', target) : undefined,
    onAddBetaVideo: addBetaVideo(),
    onReportClimb: presenters ? () => openPresentedClimbAction(presenters, 'report', target) : undefined,
  });
  const executed = useRef(false);
  useEffect(() => {
    if (executed.current) {
      return;
    }
    executed.current = true;
    if (selection.credentialGeneration !== getCredentialGeneration()) {
      onComplete();
      return;
    }
    const action = items.find((item) => item.id === selection.id);
    if (action) {
      action.run();
    } else {
      onComplete();
    }
  }, [items, selection.id, selection.credentialGeneration, onComplete]);
  return null;
}

export function useClimbMenu(target: ClimbActionsTarget | null) {
  const runtime = useContext(MenuRuntimeContext);
  const { t } = useTranslation('climbs');
  const { actionColors } = useTheme();
  const moderationEnabled = useClimbModerationEnabled();
  const wallArchived = useSprayWallIsArchived(target?.boardConfig.boardName, target?.boardConfig.layoutId ?? null);
  const favorited = useIsClimbFavorited(target?.climb.uuid ?? '');
  const isSavedForLater = useIsSavedForLater(target && climbLaterTargetOf(target.climb, target.boardConfig));
  const queueStore = runtime?.queueStore;
  const climbUuid = target?.climb.uuid;
  const queueItemUuid = target?.queueItemUuid;
  const board = target?.boardConfig ?? null;
  const isActiveClimb = useMenuQueueFlag(queueStore, (state) => !!climbUuid && state.activeClimbUuid === climbUuid);
  const canReplay = useMenuQueueFlag(
    queueStore,
    (state) => !!queueItemUuid && state.replayableSlots.has(queueItemUuid),
  );
  const onActiveBoard = useMenuQueueFlag(queueStore, (state) => boardConfigsMatch(board, state.activeBoardConfig));
  const currentUserId = runtime?.currentUserId ?? null;
  const isAuthenticated = runtime?.isAuthenticated ?? false;
  const execute = runtime?.execute;
  const rows = useMemo(() => {
    if (!target || !execute) {
      return [];
    }
    const items = buildClimbMenuItems(
      { ...target, currentUserId, isAuthenticated },
      {
        t,
        actionColors,
        activeClimbUuid: isActiveClimb ? target.climb.uuid : null,
        wallArchived,
        moderationEnabled,
        isFavorited: onActiveBoard && favorited,
        isSavedForLater,
        canReplay,
      },
      (id) => execute(target, id),
    );
    return buildPlayDrawerMenuRows(items, {
      hidden: ALL_BUTTONS_HIDDEN,
      isActiveClimb,
      groups: LIST_GROUPS,
    });
  }, [
    target,
    execute,
    currentUserId,
    isAuthenticated,
    t,
    actionColors,
    isActiveClimb,
    wallArchived,
    moderationEnabled,
    onActiveBoard,
    favorited,
    isSavedForLater,
    canReplay,
  ]);
  const onSelectIndex = useCallback(
    (index: number) => {
      const row = rows[index];
      if (row && !row.disabled) {
        row.run();
      }
    },
    [rows],
  );
  const accessibilityActions = useMemo(
    () => rows.filter((row) => !row.disabled).map((row) => ({ name: row.id, label: row.label })),
    [rows],
  );
  const latestRows = useRef(rows);
  latestRows.current = rows;
  const onAccessibilityAction = useCallback((event: AccessibilityActionEvent) => {
    const row = latestRows.current.find((item) => item.id === event.nativeEvent.actionName);
    if (row && !row.disabled) {
      row.run();
    }
  }, []);
  const menuKey = `${getCredentialGeneration()}|${currentUserId}|${climbUuid}|${board?.boardName}|${board?.layoutId}|${board?.sizeId}|${board?.setIds}|${board?.angle}|${queueItemUuid}|${rows.map((row) => `${row.id}:${row.disabled}`).join(',')}`;
  return { rows, onSelectIndex, menuKey, accessibilityActions, onAccessibilityAction };
}

export { ClimbMenu } from './ClimbMenu';
