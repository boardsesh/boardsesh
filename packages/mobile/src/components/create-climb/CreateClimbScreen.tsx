import type { WindowAnchorPoint } from '../navigation/AnchoredPopover.types';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BackHandler, View, StyleSheet, type ViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused, useNavigation, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { BoardName } from '@boardsesh/shared-schema';
import { useBoardActions } from '@boardsesh/board-react';
import { SHARED_EVENTS, boardTypeProperty } from '@boardsesh/analytics';
import type { SavedClimbSnapshot } from '@boardsesh/create-climb-react';
import { track } from '../../lib/analytics';
import { useToast } from '../../providers/toast-provider';
import { Text } from '../Text';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { useTheme } from '../../providers/theme-provider';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import { useCreateBoardHolds } from '../../lib/use-board-render-data';
import { useSprayWall } from '../../lib/spray/use-spray-wall';
import { useSprayWallToken } from '../../lib/spray/use-spray-wall-token';
import { subscribeToSprayWalls } from '../../lib/spray/spray-wall-registry';
import { sprayHoldEditorHref } from '../../lib/spray/spray-routes';
import { editableSprayWallUuidFor, isSprayBoard, shouldAwaitWall } from './spray-climb-rules';
import { ActivityIndicator } from '../ActivityIndicator';
import { spacing } from '../../theme/tokens';
import { HoldRoleSheet } from './HoldRoleSheet';
import { useLostHoldGhosts } from './use-lost-hold-ghosts';
import { CreateDrawer, type CreateClimbStep } from './CreateDrawer';
import { useCreateClimbScreen, type CreateClimbBoard, type CreateClimbCloseSummary } from './use-create-climb-screen';
import { useCreateClimbDrafts } from './use-create-climb-drafts';
import { useCreatorMyClimbs, type CreatorMyClimbsEntry } from './use-creator-my-climbs';
import { creatorDraftEditBoard } from './creator-draft-board';
import { routeBelowIsMyClimbs } from './route-below-is-my-climbs';
import { createClimbDraftKey } from '../../lib/create-climb-draft-store';
import { draftAgeDays, isCrossBoardDraft } from '../../lib/my-climbs/my-climbs-drafts';
import { nowMs } from '../../lib/clock';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import type { CreateClimbPresentation } from './create-climb-presentation';
import { useHoldHeatmap } from '../../lib/graphql/hooks/use-hold-heatmap';
import { useCatalogQuerySourceState } from '../../lib/offline/use-catalog-query-source';
import { heatmapSearchInput } from '../search/heatmap/heatmap-search-input';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { heatMetricForBrush, type CreateHeatmap } from './create-heatmap';

type CreateClimbScreenProps = {
  board: CreateClimbBoard;
  forkFrames?: string;
  forkName?: string;
  forkDescription?: string;
  /** JSON-encoded `characteristics` of the climb being remixed (#4832). */
  forkCharacteristics?: string;
  /** The remixed climb's uuid, so the editor can draw the holds it lost. */
  forkParentUuid?: string;
  editClimbUuid?: string;
  /** Where the editor was opened from, for `Create Climb Opened`. */
  source?: string;
  presentation?: CreateClimbPresentation;
};

const OPEN_SOURCES = ['climbs_menu', 'remix', 'edit', 'draft', 'deep_link'] as const;

/** Makes each draft picked from My climbs a distinct editor key, even twice in one millisecond. */
let draftOpenCounter = 0;
type CreateClimbOpenSource = (typeof OPEN_SOURCES)[number];

/** A route param we did not write (a shared link, an old caller) reads as a deep link. */
function parseOpenSource(source: string | undefined): CreateClimbOpenSource {
  return OPEN_SOURCES.find((known) => known === source) ?? 'deep_link';
}

/**
 * The New climb screen: a full-screen task on a phone, a card on a regular-width
 * iPad (see the `create-climb` route in application-root.tsx). Its body,
 * CreateDrawer, holds step 1 (the board and its tools) and step 2 (Details). The
 * long-press role picker presents above it. A save from the Save sheet closes
 * the screen so the toast lands over whatever was behind it.
 */
export function CreateClimbScreen({
  board,
  forkFrames,
  forkName,
  forkDescription,
  forkCharacteristics,
  forkParentUuid,
  editClimbUuid,
  source,
  presentation = 'fullScreen',
}: CreateClimbScreenProps) {
  const { t } = useTranslation('climbs');
  const { t: tCommon } = useTranslation('common');
  const { systemColors } = useTheme();
  const router = useRouter();
  const navigation = useNavigation();
  const { openPlayDrawer } = useDrawerHost();
  const { showToast } = useToast();
  const { isAuthenticated } = useBoardActions();
  const drafts = useCreateClimbDrafts(board, isAuthenticated);
  const [step, setStep] = useState<CreateClimbStep>('board');
  const stepRef = useRef(step);
  stepRef.current = step;

  // Swapping the climb under the editor changes the route's params in place
  // rather than replacing the route: a replace would drop this modal and
  // present a new one, sliding the whole sheet away and back. The route keys
  // the editor on these params, so it still remounts with a fresh session.
  const handleStartedNewClimb = useCallback(() => {
    router.setParams(editorParams(board, undefined));
  }, [router, board]);

  // A spray wall's holds are runtime data, not a bundled table: on a cold open
  // (a share link, a fork of somebody else's wall climb) the registry has nothing
  // yet, `getCreateBoardHolds` answers null, and without this the editor would
  // settle on "can't set climbs here" and never look again.
  //
  // The TOKEN, not the load state, is what everything downstream keys on: a
  // revalidation that brings a new wall version keeps reporting `ready`, so the
  // state alone would leave the editor painting the generation that just came off
  // the wall — and autosaving into the slot that generation owned.
  const sprayWallToken = useSprayWallToken(board.boardName, board.layoutId);
  const sprayLayoutId = isSprayBoard(board.boardName) ? board.layoutId : null;
  const { isLoading: sprayWallLoading } = useSprayWall(sprayLayoutId);

  // ---- Leaving, and saying where the climb went. ----
  // The toast fires AFTER the pop: the toast overlay is a root-level JS View
  // that renders behind a native modal (see toast-provider), so a toast fired
  // while the editor is still up shows nothing.
  const leaveEditor = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/climbs');
  }, [router]);
  const trackClosed = useCallback(
    (summary: Pick<CreateClimbCloseSummary, 'outcome' | 'holdCount'>) => {
      track(SHARED_EVENTS.CreateClimbClosed, {
        outcome: summary.outcome,
        ...boardTypeProperty(board.boardName),
        holdCount: summary.holdCount,
      });
    },
    [board.boardName],
  );
  // My climbs, on its Drafts side, optionally with one climb picked out: the
  // close toast's Open and the shelf's "See all in My climbs".
  const openMyDrafts = useCallback(
    (highlight?: string) =>
      router.push({
        pathname: '/(tabs)/discover/smart/[type]',
        params: { type: 'CREATED_CLIMBS', source: 'other', segment: 'drafts', ...(highlight ? { highlight } : {}) },
      }),
    [router],
  );
  const showCloseNotice = useCallback(
    (notice: CreateClimbCloseSummary['notice'], climbUuid: string | null) => {
      if (notice === 'drafts' && climbUuid) {
        showToast(t('mobile.create.wizard.toasts.savedToDrafts'), 'success', undefined, {
          label: t('mobile.create.wizard.toasts.open'),
          onPress: () => openMyDrafts(climbUuid),
        });
      } else if (notice === 'phone') {
        showToast(t('mobile.create.wizard.toasts.keptOnPhone'), 'info', undefined, {
          label: t('mobile.create.wizard.toasts.open'),
          // The same session params reopen the same phone slot: an edit's, a
          // remix's, or the board's new-climb slot.
          onPress: () =>
            router.push({
              pathname: '/create-climb',
              params: {
                ...editorParams(board, editClimbUuid),
                forkFrames,
                forkName,
                forkDescription,
                forkCharacteristics,
                forkParentUuid,
                source: 'draft',
              },
            }),
        });
      }
    },
    [
      showToast,
      t,
      router,
      openMyDrafts,
      board,
      editClimbUuid,
      forkFrames,
      forkName,
      forkDescription,
      forkCharacteristics,
      forkParentUuid,
    ],
  );

  const holdCountRef = useRef(0);
  const handlePublished = useCallback(() => {
    trackClosed({ outcome: 'published', holdCount: holdCountRef.current });
    leaveEditor();
  }, [trackClosed, leaveEditor]);
  const handleSavedDraft = useCallback(
    (saved: SavedClimbSnapshot) => {
      const queued = saved.delivery === 'queued';
      trackClosed({ outcome: queued ? 'local_only' : 'draft', holdCount: holdCountRef.current });
      leaveEditor();
      showCloseNotice(queued ? 'phone' : 'drafts', saved.uuid);
    },
    [trackClosed, leaveEditor, showCloseNotice],
  );

  const controller = useCreateClimbScreen({
    board,
    forkFrames,
    forkName,
    forkDescription,
    forkCharacteristics,
    sprayWallToken,
    editClimbUuid,
    ownDraftCount: drafts.ownDraftCount,
    onDiscardServerDraft: drafts.deleteServerDraftByUuid,
    onPublished: handlePublished,
    onSavedDraft: handleSavedDraft,
    onStartedNewClimb: handleStartedNewClimb,
  });
  holdCountRef.current = Object.keys(controller.litUpHoldsMap).length;

  // "My climbs" under the tools. The climb open here is never offered back to
  // itself: neither the row it edits or autosaved to, nor the phone slot it writes.
  const currentSlotKey = useMemo(
    () => (editClimbUuid || forkFrames ? null : createClimbDraftKey(board)),
    // The spray token changes the slot key when a wall's generation moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editClimbUuid, forkFrames, board, sprayWallToken],
  );
  const myClimbs = useCreatorMyClimbs({
    signedIn: isAuthenticated,
    phoneDrafts: drafts.phoneDrafts,
    refreshPhoneDrafts: drafts.refreshPhoneDrafts,
    currentClimbUuids: [editClimbUuid, controller.savedClimb?.uuid],
    currentSlotKey,
  });

  // `Create Climb Opened`, once, when the draft count is known (or will not be:
  // signed out or offline it is null).
  const openedTrackedRef = useRef(false);
  useEffect(() => {
    if (openedTrackedRef.current || !drafts.settled) return;
    openedTrackedRef.current = true;
    track(SHARED_EVENTS.CreateClimbOpened, {
      source: parseOpenSource(source),
      ...boardTypeProperty(board.boardName),
      ownDraftCount: drafts.ownDraftCount,
    });
  }, [drafts.settled, drafts.ownDraftCount, source, board.boardName]);

  const [longPressHoldId, setLongPressHoldId] = useState<number | null>(null);
  const [holdPopoverPoint, setHoldPopoverPoint] = useState<WindowAnchorPoint | null>(null);
  const editorRootRef = useRef<ViewInstance>(null);
  const holdAnchorRevision = useRef(0);
  useEffect(
    () => () => {
      holdAnchorRevision.current += 1;
    },
    [],
  );
  // Read by the back handler, so opening the sheet does not re-register it.
  const holdRoleOpenRef = useRef(false);
  holdRoleOpenRef.current = longPressHoldId !== null;

  // A remix of a climb that lost holds: a grey ring where each one was, and
  // Save waits until the climber has tapped them away. Never on an edit in place.
  const lostHolds = useLostHoldGhosts({
    board,
    parentClimbUuid: editClimbUuid ? null : (forkParentUuid ?? null),
    sourceFrames: controller.remixSourceFrames,
    availableHoldIds: controller.availableHoldIds,
    sprayWallToken,
  });

  const handleRemoveMissingHolds = useCallback(() => {
    // A remix can show a ghost for the same selection maintenance just removed.
    // One acknowledgement should clear both representations of that missing hold.
    lostHolds.dismissMissingGhosts(controller.missingHoldIds);
    controller.removeMissingHolds();
  }, [lostHolds, controller.missingHoldIds, controller.removeMissingHolds]);

  // The hold heatmap over the whole board (the create board has no list filters
  // to follow), counting the role the active brush paints: the downloaded board
  // answers, or the admin resolver, or, for a board that is not on this phone,
  // a line with a Download button where the autosave note sits. Inline rather
  // than a toast: toasts draw behind this native sheet.
  const [heatmapActive, setHeatmapActive] = useState(false);
  const heatmapInput = useMemo(
    () =>
      heatmapSearchInput(
        {
          boardName: board.boardName,
          layoutId: board.layoutId,
          sizeId: board.sizeId,
          setIds: board.setIds,
          angle: board.angle,
        },
        null,
      ),
    [board.boardName, board.layoutId, board.sizeId, board.setIds, board.angle],
  );
  const heatmapScope = useMemo(
    () => ({ boardName: board.boardName, layoutId: board.layoutId, sizeId: board.sizeId }),
    [board.boardName, board.layoutId, board.sizeId],
  );
  const { source: heatmapSource, isResolving: heatmapSourceResolving } = useCatalogQuerySourceState(heatmapScope);
  // Counts only: no brush colours by grade, so the grade column is never read.
  const heatmapQuery = useHoldHeatmap(heatmapInput, heatmapSource, heatmapActive && !heatmapSourceResolving);
  const { data: activeBoard } = useActiveBoard();
  const heatmapDownloadBoard =
    activeBoard &&
    activeBoard.boardType === board.boardName &&
    activeBoard.layoutId === board.layoutId &&
    activeBoard.sizeId === board.sizeId
      ? activeBoard
      : null;
  const { selectedBrush, setSelectedBrush } = controller;
  const toggleHeatmap = useCallback(() => {
    // Switching heat on with the eraser in hand would show nothing at all: pick
    // up the Hand brush, whose heat is the most useful default.
    if (!heatmapActive && selectedBrush === 'OFF') setSelectedBrush('HAND');
    // Functional, so two taps before a re-render still land as on → off.
    setHeatmapActive((active) => !active);
  }, [heatmapActive, selectedBrush, setSelectedBrush]);
  const heatmapStatus: CreateHeatmap['status'] =
    heatmapSource === 'download' && !heatmapSourceResolving
      ? 'download'
      : heatmapQuery.isError
        ? 'error'
        : heatmapQuery.isUnavailable
          ? 'unavailable'
          : 'ready';
  const heatmap = useMemo<CreateHeatmap>(
    () => ({
      active: heatmapActive,
      busy: heatmapActive && (heatmapSourceResolving || heatmapQuery.isFetching),
      statsByHoldId: heatmapQuery.statsByHoldId,
      metric: heatMetricForBrush(selectedBrush),
      climbCount: heatmapQuery.climbCount,
      status: heatmapStatus,
      downloadBoard: heatmapDownloadBoard,
      toggle: toggleHeatmap,
    }),
    [
      heatmapActive,
      heatmapSourceResolving,
      heatmapQuery.isFetching,
      heatmapQuery.statsByHoldId,
      selectedBrush,
      heatmapQuery.climbCount,
      heatmapStatus,
      heatmapDownloadBoard,
      toggleHeatmap,
    ],
  );
  const boardHolds = useCreateBoardHolds({
    boardName: board.boardName,
    layoutId: board.layoutId,
    sizeId: board.sizeId,
    setIds: board.setIds,
  });

  // Both ways out — the X and Android's back — land here. (The iOS swipe-down
  // is off: see the route options.) No confirm: the work is a draft already, in
  // the account or on this phone. The controller settles it and says which.
  const { prepareClose } = controller;
  const handleClose = useCallback(() => {
    const summary = prepareClose();
    trackClosed(summary);
    leaveEditor();
    showCloseNotice(summary.notice, summary.climbUuid);
  }, [prepareClose, trackClosed, leaveEditor, showCloseNotice]);

  // Android's back leaves the way the X does, so it also says the draft was
  // kept. Focus-gated: BackHandler runs the newest listener first, so an
  // unfocused editor would otherwise eat back presses on a screen above it.
  const isFocused = useIsFocused();
  const focusedRef = useRef(isFocused);
  focusedRef.current = isFocused;
  const editableWallUuid = useSyncExternalStore(
    subscribeToSprayWalls,
    useCallback(() => editableSprayWallUuidFor(board.boardName, board.layoutId), [board.boardName, board.layoutId]),
    () => undefined,
  );
  const [openingHoldEditor, setOpeningHoldEditor] = useState(false);
  const [holdEditorOpenFailed, setHoldEditorOpenFailed] = useState(false);
  const openingHoldEditorRef = useRef(false);
  const editorMountedRef = useRef(true);
  useEffect(() => {
    editorMountedRef.current = true;
    return () => {
      editorMountedRef.current = false;
    };
  }, []);
  const { persistWorkingDraft } = controller;
  const handleAddHolds = useCallback(async () => {
    if (
      !editableWallUuid ||
      openingHoldEditorRef.current ||
      controller.saveState === 'saving' ||
      controller.pendingNewClimb
    )
      return;
    openingHoldEditorRef.current = true;
    setOpeningHoldEditor(true);
    setHoldEditorOpenFailed(false);
    try {
      await persistWorkingDraft();
      if (!editorMountedRef.current || !focusedRef.current) return;
      if (editableSprayWallUuidFor(board.boardName, board.layoutId) !== editableWallUuid) return;
      router.push(sprayHoldEditorHref(editableWallUuid, 'climb-editor'));
    } catch {
      if (editorMountedRef.current) setHoldEditorOpenFailed(true);
    } finally {
      openingHoldEditorRef.current = false;
      if (editorMountedRef.current) setOpeningHoldEditor(false);
    }
  }, [
    editableWallUuid,
    persistWorkingDraft,
    controller.saveState,
    controller.pendingNewClimb,
    board.boardName,
    board.layoutId,
    router,
  ]);
  useEffect(() => {
    if (!isFocused) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // The hold-role sheet is a native dialog that takes back itself, so this
      // should never run while it is up. If it does, back closes the sheet,
      // never the editor under it.
      if (holdRoleOpenRef.current) {
        setLongPressHoldId(null);
        return true;
      }
      // On Details, back is ‹: the board, everything kept.
      if (stepRef.current === 'details') {
        setStep('board');
        return true;
      }
      handleClose();
      return true;
    });
    return () => subscription.remove();
  }, [isFocused, handleClose]);

  const handleLongPress = useCallback((holdId: number, anchor?: WindowAnchorPoint) => {
    const revision = ++holdAnchorRevision.current;
    if (anchor && editorRootRef.current) {
      editorRootRef.current.measureInWindow((rootX, rootY) => {
        if (revision !== holdAnchorRevision.current) return;
        setHoldPopoverPoint({ x: anchor.x - rootX, y: anchor.y - rootY });
        setLongPressHoldId(holdId);
      });
    } else {
      setHoldPopoverPoint(null);
      setLongPressHoldId(holdId);
    }
  }, []);
  const closeHoldRole = useCallback(() => {
    holdAnchorRevision.current += 1;
    setLongPressHoldId(null);
    setHoldPopoverPoint(null);
  }, []);

  const handleOpenDraft = useCallback(
    (entry: CreatorMyClimbsEntry) => {
      // Settle the climb on screen first, exactly as a close does: a background
      // save still waiting on its timer goes now, and the phone slot is written
      // as the editor unmounts. Nothing is lost by switching. The climb being
      // left closes the way the X closes it, outcome and all.
      trackClosed(prepareClose());
      // Re-enter the editor on the picked draft so the controller re-seeds
      // holds/name/description cleanly. The route keys the editor on these
      // params, so it remounts with a fresh editing session and undo history.
      // An account draft opens as an edit of its row, on its own board and
      // angle the way My climbs › Drafts opens it; a phone-only one opens the
      // board and angle it was painted at, whose slot restores it.
      // `draftOpen` is a fresh token in the editor's key: an angle change alone
      // keeps the editor mounted (session sync moves the angle), so without it a
      // phone draft at another angle would never restore, and the blank editor
      // would autosave over that draft's slot.
      setStep('board');
      draftOpenCounter += 1;
      const draftOpen = `${Date.now().toString(36)}-${draftOpenCounter}`;
      if (entry.kind === 'account') {
        const { climb } = entry;
        track(SHARED_EVENTS.ClimbDraftOpened, {
          source: 'creator_my_climbs',
          boardType: climb.boardType ?? board.boardName,
          draftAgeDays: draftAgeDays(climb.updated_at, nowMs()),
          crossBoard: isCrossBoardDraft(climb, activeBoard),
        });
        router.setParams({
          ...editorParams(creatorDraftEditBoard(climb, board), climb.uuid),
          source: 'draft',
          draftOpen,
        });
      } else {
        const { board: draftBoard, draft } = entry.draft;
        const editedAt = draft.updatedAtMs;
        track(SHARED_EVENTS.ClimbDraftOpened, {
          source: 'creator_my_climbs',
          boardType: draftBoard.boardName,
          draftAgeDays: draftAgeDays(editedAt ? new Date(editedAt).toISOString() : null, nowMs()),
          crossBoard: isCrossBoardDraft(
            { boardType: draftBoard.boardName, layoutId: draftBoard.layoutId },
            activeBoard,
          ),
        });
        router.setParams({
          ...editorParams(draftBoard, undefined),
          source: 'draft',
          draftOpen,
        });
      }
    },
    [prepareClose, trackClosed, router, board, activeBoard],
  );

  // "See all in My climbs" leaves the editor the way the X does (the climb is
  // settled and kept), then opens My climbs on Drafts. The "saved to your
  // drafts" toast would only point at the page that is opening, so it is left
  // out; a climb kept on this phone still says so, since My climbs can't list it.
  // Opened from My climbs itself, leaving is the whole trip: a second copy of
  // the page would stack on the first.
  const handleSeeAllDrafts = useCallback(() => {
    const backToMyClimbs = routeBelowIsMyClimbs(navigation.getState());
    const summary = prepareClose();
    trackClosed(summary);
    leaveEditor();
    if (!backToMyClimbs) openMyDrafts();
    if (summary.notice === 'phone') showCloseNotice('phone', summary.climbUuid);
  }, [navigation, prepareClose, trackClosed, leaveEditor, openMyDrafts, showCloseNotice]);

  const handleViewDuplicate = useCallback(
    (uuid: string) => {
      // Only a uuid + the active board config is on hand here (no climb frames),
      // so open via the `ref` branch — it loads the full climb by uuid, then
      // hands off to the play drawer.
      openClimbInPlayDrawer(
        {
          kind: 'ref',
          climbUuid: uuid,
          boardType: board.boardName,
          layoutId: board.layoutId,
          angle: board.angle,
          sizeId: board.sizeId,
          setIds: board.setIds,
        },
        { openPlayDrawer, router },
      );
    },
    [openPlayDrawer, router, board],
  );

  // No hold geometry for this config, or a climb that doesn't belong on this
  // board size — either way there is no honest editor to draw, so say so rather
  // than seeding one with holds that mean something else on this wall.
  // The wall is still on its way. A spinner, not the unavailable state: nothing
  // has failed yet, and the editor opens the moment the holds arrive. See
  // `shouldAwaitWall` for why a catalogue board never reaches it.
  if (shouldAwaitWall(boardHolds != null, sprayLayoutId, sprayWallLoading)) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: systemColors.background }]} edges={['bottom']}>
        <View style={styles.centered}>
          <ActivityIndicator size="large" />
          <Button title={tCommon('actions.close')} onPress={handleClose} />
        </View>
      </SafeAreaView>
    );
  }

  if (!boardHolds || controller.editSizeMismatch) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: systemColors.background }]} edges={['bottom']}>
        <View style={styles.centered}>
          <Icon name="boards" size={48} color={systemColors.tertiaryLabel} />
          <Text variant="headline" style={styles.centeredTitle}>
            {t('mobile.create.unavailable.title')}
          </Text>
          <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.centeredSubtitle}>
            {controller.editSizeMismatch
              ? t('mobile.create.unavailable.wrongSize')
              : t('mobile.create.unavailable.subtitle')}
          </Text>
          <Button title={tCommon('actions.close')} onPress={handleClose} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <View ref={editorRootRef} testID="create-climb-editor" collapsable={false} style={styles.container}>
      <CreateDrawer
        board={board}
        controller={controller}
        boardHolds={boardHolds}
        onLongPressHold={handleLongPress}
        onClose={handleClose}
        presentation={presentation}
        step={step}
        onChangeStep={setStep}
        myClimbs={myClimbs}
        onOpenDraft={handleOpenDraft}
        onSeeAllDrafts={handleSeeAllDrafts}
        onViewDuplicate={handleViewDuplicate}
        heatmap={heatmap}
        lostHolds={lostHolds}
        onAddHolds={editableWallUuid ? handleAddHolds : undefined}
        openingHoldEditor={openingHoldEditor}
        holdEditorOpenFailed={holdEditorOpenFailed}
        onRemoveMissingHolds={handleRemoveMissingHolds}
      />

      <HoldRoleSheet
        holdId={longPressHoldId}
        anchorPoint={holdPopoverPoint}
        boardName={board.boardName as BoardName}
        litUpHoldsMap={controller.litUpHoldsMap}
        startingCount={controller.startingCount}
        finishCount={controller.finishCount}
        onSelectRole={controller.handleAssignRole}
        onClose={closeHoldRole}
      />
    </View>
  );
}

/**
 * The route params for the editor on `board`: an edit of `editClimbUuid`, or a
 * blank climb. Every remix param is cleared, so a remix can't leak into the
 * next climb.
 */
function editorParams(board: BoardConfig, editClimbUuid?: string) {
  return {
    boardName: board.boardName,
    layoutId: String(board.layoutId),
    sizeId: String(board.sizeId),
    setIds: board.setIds,
    angle: String(board.angle),
    editClimbUuid,
    forkFrames: undefined,
    forkName: undefined,
    forkDescription: undefined,
    forkCharacteristics: undefined,
    forkParentUuid: undefined,
  };
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[6],
  },
  centeredTitle: {
    marginTop: spacing[2],
  },
  centeredSubtitle: {
    textAlign: 'center',
  },
});
