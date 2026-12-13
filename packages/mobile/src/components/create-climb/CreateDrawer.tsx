import type { WindowAnchorPoint } from '../navigation/AnchoredPopover.types';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ComponentType,
  type RefObject,
} from 'react';
import { Platform, View, StyleSheet, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { GestureHandlerRootView, ScrollView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWindowBottomInset } from '../../hooks/use-window-bottom-inset';
import { useKeyboardHeight } from '../../hooks/use-keyboard-height';
import { useSprayWallIsPublic } from '../../lib/spray/use-spray-wall-is-public';
import type { CreateClimbPresentation } from './create-climb-presentation';
// The scroll container is RNGH's own `ScrollView`, not React Native's plain one.
// A plain ScrollView can't be declared a relation with an RNGH gesture, and on
// Android its classic `onInterceptTouchEvent` can win the touch stream on the
// very first vertical-ish move, before InteractiveCreateBoard's pinch activates
// (issue #5107). With RNGH's ScrollView + `scrollRef`, useZoomPanGesture
// declares the pinch simultaneous with the scroll and makes a zoomed pan block
// it, the same relation PlayDrawer uses for its own surrounding scroll.
import type { BoardName, HoldStat } from '@boardsesh/shared-schema';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import type { BoardHoldTarget } from '../../lib/create-board-holds';
import { AccessibleHoldList } from './AccessibleHoldList';
import { InteractiveCreateBoard, type CreateBoardControls } from './InteractiveCreateBoard';
import { centeredZoomViewport } from '../play-drawer/zoom-viewport-clamp';
import { draftStatusWithHoldEditorFailure } from './draft-status-view';
import { CreateAddHoldsRow } from './CreateAddHoldsRow';
import { CreateDrawerHeader } from './CreateDrawerHeader';
import { CreateDrawerActionBar } from './CreateDrawerActionBar';
import { CreateDetailsStep } from './CreateDetailsStep';
import { CreateSaveSheet } from './CreateSaveSheet';
import { CreateMyClimbsShelf, CreateMyClimbsStatusLine } from './CreateMyClimbsShelf';
import type { CreatorMyClimbs, CreatorMyClimbsEntry } from './use-creator-my-climbs';
import { CreateRoutePlaybackSlot } from './CreateRoutePlaybackSlot';
import type { CreateOverflowAction } from './create-overflow-menu';
import { computeBoardMaxHeight, myClimbsRowFits, myClimbsShelfReserve } from './create-drawer-layout';
import { DuplicateBanner } from './DuplicateBanner';
import { InlineConfirmBanner } from './InlineConfirmBanner';
import { LostHoldGhostLayer } from './LostHoldGhostLayer';
import type { LostHoldGhostsState } from './use-lost-hold-ghosts';
import { useTranslation } from 'react-i18next';
import { useCreateClimbScreen, type CreateClimbBoard, type SaveTarget } from './use-create-climb-screen';
import { HeatmapOverlay, useHeatLayer } from '../board/HeatmapOverlay';
import { formatHeatmapClimbCount, HeatmapLegend } from '../board/HeatmapLegend';
import { HeatmapDownloadLine } from '../board/HeatmapDownloadLine';
import { Text } from '../Text';
import { PressableSurface } from '../PressableSurface';
import type { CreateHeatmap } from './create-heatmap';
import { BleControlSheetHost } from '../ble/BleControlSheetHost';
import { useAuthoringWallLights } from './use-authoring-wall-lights';
import { CreateWallButton } from './CreateWallButton';

type Controller = ReturnType<typeof useCreateClimbScreen>;

type BoardHolds = {
  holdTargets: BoardHoldTarget[];
  boardWidth: number;
  boardHeight: number;
};

type CreateDrawerProps = {
  board: CreateClimbBoard;
  controller: Controller;
  boardHolds: BoardHolds;
  onLongPressHold: (holdId: number, anchor?: WindowAnchorPoint) => void;
  /** Leave the editor (the header's X). The draft is kept. */
  onClose: () => void;
  /** How the editor is shown: full screen pads for the status bar, a card does not. */
  presentation: CreateClimbPresentation;
  /** Step 1 (the board) or step 2 (Details). Owned by the screen so Android back can step back. */
  step: CreateClimbStep;
  onChangeStep: (step: CreateClimbStep) => void;
  /** "My climbs" under the tools: the climber's recent drafts, open or closed. */
  myClimbs: CreatorMyClimbs;
  /** Open a draft picked there. */
  onOpenDraft: (entry: CreatorMyClimbsEntry) => void;
  /** "See all in My climbs": My climbs on its Drafts side. */
  onSeeAllDrafts: () => void;
  /** Open the climb that a publish collided with (the duplicate banner link). */
  onViewDuplicate: (uuid: string) => void;
  /** The hold heatmap, following the active brush (omitted → no heatmap button). */
  heatmap?: CreateHeatmap;
  /** Grey rings where a remixed climb's lost holds were. Save waits until they are gone. */
  lostHolds?: LostHoldGhostsState;
  onAddHolds?: () => Promise<void>;
  openingHoldEditor?: boolean;
  holdEditorOpenFailed?: boolean;
  onRemoveMissingHolds?: () => void;
};

const NO_STATS: ReadonlyMap<number, HoldStat> = new Map<number, HoldStat>();

export type CreateClimbStep = 'board' | 'details';

/**
 * The create-climb editor: the body of the New climb route (full screen on a
 * phone, a card on a regular-width iPad, a full-screen dialog on Android). Two
 * steps. Step 1, "Set it": the top bar (X, name and save status, the overflow
 * menu, Next) over the board and its tools, nothing else. Step 2, Details, is
 * pushed over it (step 1 stays mounted, so ‹ comes back to the same board):
 * name, description, rules and one Save, which opens the Save sheet.
 */
export function CreateDrawer({
  board,
  controller,
  boardHolds,
  onLongPressHold,
  onClose,
  presentation,
  step,
  onChangeStep,
  myClimbs,
  onOpenDraft,
  onSeeAllDrafts,
  onViewDuplicate,
  heatmap,
  lostHolds,
  onAddHolds,
  openingHoldEditor = false,
  holdEditorOpenFailed = false,
  onRemoveMissingHolds,
}: CreateDrawerProps) {
  const { systemColors } = useTheme();
  const [holdListVisible, setHoldListVisible] = useState(false);
  const [missingHoldsHeight, setMissingHoldsHeight] = useState(0);
  const [actionBarHeight, setActionBarHeight] = useState<number | undefined>(undefined);
  const measureActionBar = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    if (height > 0) setActionBarHeight((previous) => (previous === height ? previous : height));
  }, []);
  const handleAddHolds = useCallback(() => {
    void onAddHolds?.();
  }, [onAddHolds]);
  const measureMissingHolds = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    setMissingHoldsHeight((previous) => (previous === height ? previous : height));
  }, []);
  const { t, i18n } = useTranslation('climbs');
  // A SEPARATE hook, not `useTranslation(['climbs', 'session'])`: with an array,
  // `t('a.b.c')` resolves against the FIRST namespace only, so the wall-state
  // key — which lives in session.json — fell through and the chip rendered the
  // raw `playView.wallState.onWall`. Every CreateDrawer suite mocks `t` as
  // identity, so nothing caught it until the emulator did. Matches
  // CreateDrawerHeader, which already aliases its second and third namespaces.
  const { t: tSession } = useTranslation('session');
  // A draft's line about connected apps is true only on a public Spraywall: on a
  // Private or Link only one, apps get its climbs without their names (#7387).
  const sprayWallPublic = useSprayWallIsPublic(board.boardName === 'spray' ? board.layoutId : null);
  const insets = useSafeAreaInsets();
  // Bottom terms use the WINDOW inset: this route sits inside the climbs tab,
  // whose per-tab provider folds iOS 26 tab chrome the modal covers into
  // insets.bottom (see use-window-bottom-inset).
  const windowInsetBottom = useWindowBottomInset();
  // An iPad card starts below the status bar; full screen (a phone, Android's
  // dialog) runs under it, so the bar pads by the status-bar inset.
  const topInset = presentation === 'card' && Platform.OS === 'ios' ? 0 : insets.top;
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [hostSize, setHostSize] = useState<{ width: number; height: number } | null>(null);
  const measureHost = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width <= 0 || height <= 0) return;
    setHostSize((previous) => (previous?.width === width && previous.height === height ? previous : { width, height }));
  }, []);
  const editorWidth = hostSize?.width ?? windowWidth;
  const editorHeight = hostSize?.height ?? windowHeight;
  // The outer RNGH ScrollView, so the board's pinch/zoomed-pan can declare a
  // relation with it (see the import comment above). Typed as RNGH's
  // GestureRef shape so useZoomPanGesture/InteractiveCreateBoard need no cast
  // at the call site — mirrors PlayDrawer's scrollGestureRef.
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollGestureRef = scrollRef as unknown as RefObject<ComponentType | undefined | null>;
  // Android never shrinks this route for the keyboard: the app is edge-to-edge
  // (decorFitsSystemWindows false), so adjustResize does nothing and the IME
  // draws over the scroll. Pad the scroll by the keyboard so the description
  // can be scrolled clear of it. RN reports the IME inset MINUS the nav bar,
  // and the pad below already carries the window inset, so the two add up to
  // the IME's full height with no double count. iOS does this natively
  // (automaticallyAdjustKeyboardInsets below), so it takes no pad.
  const keyboardPad = useKeyboardHeight(Platform.OS === 'android');

  // The board owns the zoom AND renders the reset control; the drawer only
  // holds a handle so it can drop the zoom when the frame or the climb changes
  // underneath it.
  const boardControlsRef = useRef<CreateBoardControls | null>(null);
  const resetBoardZoom = useCallback(() => {
    boardControlsRef.current?.resetZoom();
  }, []);

  // Zoom is a view of ONE frame. Carrying it across a frame change leaves you
  // staring at a magnified corner of a climb you didn't ask for, so drop it —
  // the play drawer already does exactly this (SwipeBoardCarousel, PlayDrawer).
  //
  // Keyed on the count as well as the index, because deleting a frame can swap
  // the frame under you WITHOUT moving the index: DELETE_FRAME clamps, so
  // removing the middle of three leaves the index at 1 pointing at what used to
  // be frame 2. The index alone would miss it and keep the old frame's zoom.
  useEffect(() => {
    resetBoardZoom();
  }, [controller.currentFrameIndex, controller.frameCount, resetBoardZoom]);

  // Same reasoning for swapping the climb entirely: a fresh editor or a loaded
  // draft should open at 1x, not inherit the last climb's zoom.
  //
  // Keyed on the epoch, not on the New Climb press: with unsaved work that press
  // only raises the confirmation banner, and cancelling it leaves you on the
  // same climb — having silently lost your zoom. The controller bumps the epoch
  // only once a blank climb has actually started, on either path.
  useEffect(() => {
    resetBoardZoom();
  }, [controller.blankClimbEpoch, resetBoardZoom]);

  const handleOpenDraft = useCallback(
    (entry: CreatorMyClimbsEntry) => {
      resetBoardZoom();
      onOpenDraft(entry);
    },
    [resetBoardZoom, onOpenDraft],
  );

  // "My climbs": the closed row is in the board's budget, so step 1 still fits
  // without a scroll. Opening it grows the page, which then scrolls, and a tap
  // that opens it brings the list into view (never a persisted open on mount:
  // that would scroll the board away the moment the editor appears).
  const [myClimbsRowHeight, setMyClimbsRowHeight] = useState<number | undefined>(undefined);
  const measureMyClimbsRow = useCallback((height: number) => {
    setMyClimbsRowHeight((previous) => (previous === height ? previous : height));
  }, []);
  const revealMyClimbsRef = useRef(false);
  const handleMyClimbsToggled = useCallback((expanded: boolean) => {
    revealMyClimbsRef.current = expanded;
  }, []);
  const myClimbsLoading = myClimbs.body.kind === 'loading';
  const handleMyClimbsLayout = useCallback(() => {
    if (!revealMyClimbsRef.current) return;
    // Keep following while the list is still arriving: its rows grow the shelf.
    if (!myClimbsLoading) revealMyClimbsRef.current = false;
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  }, [myClimbsLoading]);

  const overflowState = useMemo(
    () => ({
      supportsMultiFrame: controller.supportsMultiFrame,
      routeMode: controller.routeMode,
      frameCount: controller.frameCount,
      holdListVisible,
    }),
    // Deliberately NOT currentFrameIndex: the menu stopped reading it when the
    // frame commands moved to the transport card, and CreateDrawerHeader is
    // memo'd — keeping it here handed the header a new object on every playback
    // tick, as often as twice a second.
    [controller.supportsMultiFrame, controller.routeMode, controller.frameCount, holdListVisible],
  );

  const handleOverflowAction = useCallback(
    (action: CreateOverflowAction) => {
      switch (action) {
        case 'makeRoute':
          controller.enterRouteMode();
          return;
        case 'makeBoulder':
          controller.leaveRouteMode();
          return;
        case 'toggleHoldList':
          setHoldListVisible((visible) => !visible);
          return;
        case 'newClimb':
          controller.handleNewClimb();
      }
    },
    [controller],
  );

  // A boulder pays nothing for route chrome now that route mode is opt-in from
  // the header's overflow menu — #4761 charged every climb 52dp for a strip
  // pitching a feature most setters never use. Woods, which can only ever hold
  // one frame, likewise.
  const boardBudget = {
    windowHeight: editorHeight,
    insetTop: insets.top,
    insetBottom: windowInsetBottom,
    showRouteTransport: controller.showRouteTransport,
    actionBarHeight,
    missingHoldsHeight: controller.missingHoldCount > 0 ? missingHoldsHeight : 0,
  };
  // The closed My climbs row is reserved under the tools only where it fits
  // without pushing the board onto its floor. Where it does not (a route on a
  // small phone), "My climbs · N" moves into the action bar's status line,
  // which is on screen already, and the row itself waits below the fold.
  const myClimbsReserve = myClimbsShelfReserve(myClimbs.visible, myClimbsRowHeight);
  const myClimbsRowInline = myClimbsRowFits(boardBudget, myClimbsReserve);
  const boardMaxHeight = computeBoardMaxHeight({
    ...boardBudget,
    myClimbsHeight: myClimbsRowInline ? myClimbsReserve : 0,
  });
  const { expanded: myClimbsExpanded, toggle: toggleMyClimbs } = myClimbs;
  const revealMyClimbs = useCallback(() => {
    if (myClimbsExpanded) {
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
      return;
    }
    // The open grows the shelf, and its layout scrolls it into view.
    revealMyClimbsRef.current = true;
    toggleMyClimbs();
  }, [myClimbsExpanded, toggleMyClimbs]);
  const myClimbsLine = useMemo(
    () =>
      myClimbs.visible && !myClimbsRowInline ? (
        <CreateMyClimbsStatusLine draftCount={myClimbs.draftCount} onPress={revealMyClimbs} />
      ) : null,
    [myClimbs.visible, myClimbs.draftCount, myClimbsRowInline, revealMyClimbs],
  );

  // Fit the board to the measured editing card. Window dimensions seed the
  // first frame; a narrower iPad card then resizes without clipping.
  const boardRender = useMemo(() => {
    const boardAspect = boardHolds.boardWidth / boardHolds.boardHeight;
    const availWidth = editorWidth - spacing[4] * 2;
    const availAspect = availWidth / boardMaxHeight;
    if (availAspect > boardAspect) {
      return { width: boardMaxHeight * boardAspect, height: boardMaxHeight };
    }
    return { width: availWidth, height: availWidth / boardAspect };
  }, [boardHolds.boardWidth, boardHolds.boardHeight, editorWidth, boardMaxHeight]);
  const boardViewport = useMemo(
    () => centeredZoomViewport(editorWidth, boardRender.height, boardRender.width, boardRender.height),
    [editorWidth, boardRender],
  );

  // Heat covers every hold, painted ones included: the painted hold's own mark
  // is drawn in the holds layer on top and covers it. Skipping painted holds in
  // the heat frames changed the heat picture on every tap, i.e. a fresh native
  // render and a new PNG per paint state. This way the heat image only changes
  // with the brush, the data or the scheme.
  const heatmapActive = heatmap?.active ?? false;
  const heatLayer = useHeatLayer({
    statsByHoldId: heatmap?.statsByHoldId ?? NO_STATS,
    holdTargets: boardHolds.holdTargets,
    metric: heatmapActive && heatmap?.status === 'ready' ? (heatmap.metric ?? null) : null,
  });
  const heatmapOverlay = useMemo(
    () =>
      heatmapActive ? (
        <HeatmapOverlay
          layer={heatLayer}
          boardName={board.boardName as BoardName}
          layoutId={board.layoutId}
          sizeId={board.sizeId}
          setIds={board.setIds}
          holdTargets={boardHolds.holdTargets}
          boardWidth={boardHolds.boardWidth}
          boardHeight={boardHolds.boardHeight}
        />
      ) : null,
    [heatmapActive, heatLayer, board.boardName, board.layoutId, board.sizeId, board.setIds, boardHolds],
  );
  // Grey rings where a remixed climb's lost holds were, drawn over the heat.
  const lostHoldGhosts = lostHolds?.ghosts;
  const boardOverlay = useMemo(() => {
    if (!lostHoldGhosts || lostHoldGhosts.length === 0) return heatmapOverlay;
    return (
      <>
        {heatmapOverlay}
        <LostHoldGhostLayer
          ghosts={lostHoldGhosts}
          boardWidth={boardHolds.boardWidth}
          boardHeight={boardHolds.boardHeight}
          renderWidth={boardRender.width}
          renderHeight={boardRender.height}
        />
      </>
    );
  }, [
    heatmapOverlay,
    lostHoldGhosts,
    boardHolds.boardWidth,
    boardHolds.boardHeight,
    boardRender.width,
    boardRender.height,
  ]);
  const ghostsPending = lostHoldGhosts != null && lostHoldGhosts.length > 0;
  // Next is live once the climb could go public: a start and a finish, and no
  // lost-hold rings up. Drafts need no button: they save themselves.
  const climbReady = controller.canPublish && !ghostsPending && !(controller.missingHoldCount > 0);
  const { handleSave, saveState } = controller;
  const wallControl = controller.wallControl;
  const wallLights = useAuthoringWallLights(board, wallControl);
  const wallButtonInput = useMemo(
    () => ({
      lights: wallLights,
      explicitSlots: wallControl.explicitSlots,
      connected: wallControl.connected,
      pending: wallControl.pending,
      puttingUp: controller.putOnWallPending,
      pressAction: wallControl.pressAction,
      onWall: controller.handedOff,
      hasClimb: wallControl.hasClimb,
    }),
    [
      wallLights,
      wallControl.explicitSlots,
      wallControl.connected,
      wallControl.pending,
      controller.putOnWallPending,
      wallControl.pressAction,
      controller.handedOff,
      wallControl.hasClimb,
    ],
  );
  // Built once per change, so the memoised action bar doesn't redraw on every paint.
  const wallButton = useMemo(
    () => (
      <CreateWallButton
        input={wallButtonInput}
        onTap={controller.handleWallTap}
        onLongPress={wallControl.openControls}
      />
    ),
    [wallButtonInput, controller.handleWallTap, wallControl.openControls],
  );
  const handleNext = useCallback(() => onChangeStep('details'), [onChangeStep]);
  const handleBack = useCallback(() => onChangeStep('board'), [onChangeStep]);
  const [saveSheetOpen, setSaveSheetOpen] = useState(false);
  const handleSavePress = useCallback(() => {
    // Signed out, Save is the way to sign in: no sheet to pick from first.
    if (saveState === 'login') {
      void handleSave();
      return;
    }
    setSaveSheetOpen(true);
  }, [saveState, handleSave]);
  const closeSaveSheet = useCallback(() => setSaveSheetOpen(false), []);
  const handlePickVisibility = useCallback(
    (target: SaveTarget) => {
      void handleSave(target);
    },
    [handleSave],
  );
  const holdCount = useMemo(() => Object.keys(controller.litUpHoldsMap).length, [controller.litUpHoldsMap]);
  const ghostCount = lostHoldGhosts?.length ?? 0;
  const saveBlockedLine = useMemo(
    () =>
      ghostCount > 0 ? (
        <Text variant="caption1" color={systemColors.secondaryLabel} numberOfLines={1}>
          {t('mobile.lostHolds.editorHint', { count: ghostCount })}
        </Text>
      ) : null,
    [ghostCount, systemColors.secondaryLabel, t],
  );

  // While heat is on, the status line under the tools explains it (or offers the download)
  // in place of the autosave note. Erase hides the heat, and the line with it.
  const heatmapLine = useMemo(() => {
    if (!heatmap?.active) return null;
    if (heatmap.status === 'download') {
      return <HeatmapDownloadLine board={heatmap.downloadBoard} numberOfLines={1} testID="create-heatmap-download" />;
    }
    if (heatmap.status === 'error') {
      return (
        <Text variant="caption1" color={systemColors.secondaryLabel} numberOfLines={1}>
          {t('mobile.heatmap.loadFailed')}
        </Text>
      );
    }
    if (heatmap.status === 'unavailable') {
      return (
        <Text variant="caption1" color={systemColors.secondaryLabel} numberOfLines={1}>
          {t('mobile.heatmap.unavailable')}
        </Text>
      );
    }
    if (heatmap.metric === null) return null;
    const count = heatmap.climbCount;
    return (
      <HeatmapLegend
        legend={heatLayer.legend}
        lowLabel={t('mobile.heatmap.legend.fewClimbs')}
        highLabel={t('mobile.heatmap.legend.manyClimbs')}
        allEqualLabel={t('mobile.heatmap.legend.allEqual')}
        scopeLabel={count === null ? null : formatHeatmapClimbCount(t, count, i18n?.language)}
        wrap={false}
        testID="create-heatmap-legend"
      />
    );
  }, [heatmap, heatLayer.legend, systemColors.secondaryLabel, t, i18n?.language]);

  return (
    <View
      onLayout={measureHost}
      style={[styles.root, { paddingTop: topInset, backgroundColor: systemColors.secondaryBackground }]}
    >
      {/* Step 1 stays mounted under Details, hidden from assistive tech so a
          screen reader never wanders onto the board behind the page. */}
      <View
        style={styles.root}
        accessibilityElementsHidden={step === 'details'}
        importantForAccessibility={step === 'details' ? 'no-hide-descendants' : 'auto'}
      >
        {/* Pinned above the scroll, like every modal task's top bar: the X and
          Save never move with the content or the keyboard. */}
        <CreateDrawerHeader
          title={controller.name.trim() || t('mobile.create.header.newClimb')}
          status={draftStatusWithHoldEditorFailure(controller.draftStatus, Boolean(onAddHolds && holdEditorOpenFailed))}
          onClose={onClose}
          overflow={overflowState}
          onSelectOverflowAction={handleOverflowAction}
          saveState={controller.saveState}
          onNext={handleNext}
          climbReady={climbReady}
        />
        <GestureHandlerRootView style={styles.scroll}>
          {holdListVisible ? (
            <AccessibleHoldList
              holds={boardHolds.holdTargets}
              roles={controller.litUpHoldsMap}
              onPaint={controller.handlePaint}
              onChooseRole={onLongPressHold}
            />
          ) : (
            <ScrollView
              ref={scrollRef}
              style={styles.scroll}
              contentContainerStyle={{ paddingBottom: windowInsetBottom + spacing[4] + keyboardPad }}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              automaticallyAdjustKeyboardInsets
            >
              {/* Transient banners sit at the top of the scroll, under the pinned
            top bar, and push the board down rather than covering it. */}
              {controller.pendingNewClimb ? (
                <InlineConfirmBanner
                  title={t('mobile.create.wizard.discard.confirmTitle')}
                  message={
                    controller.visibility === 'published'
                      ? t('mobile.create.wizard.discard.confirmMessagePublished')
                      : t('mobile.create.wizard.discard.confirmMessage')
                  }
                  confirmLabel={t('mobile.create.wizard.discard.confirmAction')}
                  cancelLabel={t('createClimbForm.dismiss')}
                  onConfirm={controller.confirmNewClimb}
                  onCancel={controller.cancelNewClimb}
                />
              ) : null}

              {controller.publishDuplicateError ? (
                <DuplicateBanner
                  name={controller.publishDuplicateError.existingClimbName}
                  onView={
                    controller.publishDuplicateError.existingClimbUuid
                      ? () => {
                          const uuid = controller.publishDuplicateError?.existingClimbUuid;
                          if (uuid) onViewDuplicate(uuid);
                        }
                      : undefined
                  }
                  onDismiss={controller.dismissDuplicateError}
                />
              ) : null}

              <View testID="create-drawer-board-block">
                <View style={styles.boardSection}>
                  <InteractiveCreateBoard
                    frames={controller.currentFramesString}
                    boardName={board.boardName as BoardName}
                    layoutId={board.layoutId}
                    sizeId={board.sizeId}
                    setIds={board.setIds}
                    boardWidth={boardHolds.boardWidth}
                    boardHeight={boardHolds.boardHeight}
                    holdTargets={boardHolds.holdTargets}
                    litUpHoldsMap={controller.litUpHoldsMap}
                    onPaint={controller.handlePaint}
                    onLongPressHold={onLongPressHold}
                    renderWidth={boardRender.width}
                    renderHeight={boardRender.height}
                    viewport={boardViewport}
                    controlRef={boardControlsRef}
                    scrollRef={scrollGestureRef}
                    overlay={boardOverlay}
                    ghostTargets={lostHolds?.ghostTargets}
                    onGhostPress={lostHolds?.dismissGhost}
                  />
                </View>

                <View onLayout={measureMissingHolds}>
                  {controller.missingHoldCount > 0 ? (
                    <View style={styles.holdEntry}>
                      <Text variant="subheadline" color={systemColors.error} accessibilityLiveRegion="polite">
                        {t('mobile.create.holds.missing', { count: controller.missingHoldCount })}
                      </Text>
                      <PressableSurface
                        onPress={onRemoveMissingHolds ?? controller.removeMissingHolds}
                        accessibilityRole="button"
                        style={styles.holdEntryButton}
                      >
                        <Text variant="headline" color={systemColors.accent}>
                          {t('mobile.create.holds.removeMissing')}
                        </Text>
                      </PressableSurface>
                    </View>
                  ) : null}
                </View>

                <CreateRoutePlaybackSlot
                  showRouteTransport={controller.showRouteTransport}
                  frameCount={controller.frameCount}
                  frameIndex={controller.currentFrameIndex}
                  playback={controller.playback}
                  wallStateLabel={controller.handedOff ? tSession('playView.wallState.onWall') : null}
                  onAddFrame={controller.duplicateFrame}
                  onDeleteFrame={controller.deleteFrame}
                  onPaceChange={controller.setFramesPace}
                />

                <View onLayout={measureActionBar}>
                  <CreateDrawerActionBar
                    boardName={board.boardName}
                    selectedBrush={controller.selectedBrush}
                    onSelectBrush={controller.setSelectedBrush}
                    canUndo={controller.canUndo}
                    canRedo={controller.canRedo}
                    onUndo={controller.undo}
                    onRedo={controller.redo}
                    onClearHolds={controller.handleClearHolds}
                    canClear={holdCount > 0}
                    frameCount={controller.frameCount}
                    frameDeletions={controller.frameDeletions}
                    currentFrameIndex={controller.currentFrameIndex}
                    wallButton={wallButton}
                    onToggleHeatmap={heatmap?.toggle}
                    heatmapActive={heatmapActive}
                    heatmapBusy={heatmap?.busy ?? false}
                    heatmapLine={heatmapLine}
                    saveBlockedLine={saveBlockedLine}
                    line={myClimbsLine}
                  />
                </View>
              </View>

              {/* Beside the board, never over it: the climber's drafts, one tap
                  from loading. Signed out there is no My climbs, so no row. */}
              {myClimbs.visible ? (
                <CreateMyClimbsShelf
                  shelf={myClimbs}
                  editorBoard={board}
                  onOpenDraft={handleOpenDraft}
                  onSeeAll={onSeeAllDrafts}
                  onRowHeight={measureMyClimbsRow}
                  onToggled={handleMyClimbsToggled}
                  onLayout={handleMyClimbsLayout}
                />
              ) : null}

              {/* Secondary wall maintenance stays below painting and never sizes the wall. */}
              {onAddHolds ? (
                <CreateAddHoldsRow
                  onPress={handleAddHolds}
                  disabled={controller.saveState === 'saving' || controller.pendingNewClimb}
                  opening={openingHoldEditor}
                  failed={holdEditorOpenFailed}
                />
              ) : null}
            </ScrollView>
          )}
          <BleControlSheetHost
            visible={controller.wallControl.controlsVisible}
            onClose={controller.wallControl.closeControls}
            controlClimbTarget={controller.wallControl.controlClimbTarget}
            targetOnly
            onRelight={controller.wallControl.relight}
          />
        </GestureHandlerRootView>
      </View>
      {step === 'details' ? (
        <CreateDetailsStep
          board={board}
          frames={controller.currentFramesString}
          holdCount={holdCount}
          name={controller.name}
          onChangeName={controller.setName}
          focusNameSignal={controller.focusNameSignal}
          nameMissingHint={controller.nameMissingHint}
          nameMissingTick={controller.nameMissingTick}
          description={controller.description}
          onChangeDescription={controller.setDescription}
          noMatch={controller.noMatch}
          onChangeNoMatch={controller.setNoMatch}
          noKickboard={controller.noKickboard}
          onChangeNoKickboard={controller.setNoKickboard}
          campus={controller.campus}
          onChangeCampus={controller.setCampus}
          anyFeet={controller.anyFeet}
          onChangeAnyFeet={controller.setAnyFeet}
          anyFeetAvailable={controller.anyFeetAvailable}
          onBack={handleBack}
          onSave={handleSavePress}
          saveDisabled={controller.saveState === 'editLocked'}
          saving={controller.saveState === 'saving'}
          topInset={topInset}
          bottomInset={windowInsetBottom}
        />
      ) : null}
      <CreateSaveSheet
        visible={saveSheetOpen}
        model={controller.saveSheet}
        sprayWall={board.boardName === 'spray'}
        sprayWallPublic={sprayWallPublic}
        onClose={closeSaveSheet}
        onPick={handlePickVisibility}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  boardSection: {
    marginTop: spacing[2],
  },
  holdEntry: {
    paddingHorizontal: spacing[4],
    gap: spacing[1],
  },
  holdEntryButton: {
    minHeight: 44,
    justifyContent: 'center',
    alignSelf: 'flex-start',
    paddingEnd: spacing[3],
  },
});
