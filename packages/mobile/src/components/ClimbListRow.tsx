import type { WindowAnchorPoint } from './navigation/AnchoredPopover.types';
import { useFullSwipe } from './use-full-swipe';
import { useSwipeDirectionLock } from './use-swipe-direction-lock';
import {
  SWIPE_REVEAL_THRESHOLD,
  SWIPE_FRICTION,
  SWIPE_ACTIVATION_OFFSET,
  type SwipeDirection,
} from './swipe-action-model';
import React, { useCallback, useEffect, useMemo, useRef, type ReactNode, type MutableRefObject } from 'react';
import {
  View,
  Platform,
  StyleSheet,
  type AccessibilityActionEvent,
  type StyleProp,
  type ViewStyle,
  type ViewInstance,
} from 'react-native';
import { runOnJS, type SharedValue } from 'react-native-reanimated';
import {
  GestureDetector,
  useTapGesture,
  useLongPressGesture,
  useExclusiveGestures,
  useSimultaneousGestures,
} from 'react-native-gesture-handler';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { useTranslation } from 'react-i18next';
import type { Climb, BoardName } from '@boardsesh/shared-schema';
import { useClimbMenu } from './climb-actions/ClimbActionsMenu';
import { ClimbListRowMenu, type ClimbListRowMenuHandle } from './climb-actions/ClimbListRowMenu';
import type { ClimbActionsTarget } from '../providers/drawer-host-provider';
import { ClimbListItemContent } from './ClimbListItemContent';
import { PlayNextSwipeAction, PlaylistSwipeAction } from './ClimbRowSwipeActions';
import { CLIMB_ROW_GUTTER, climbListRowStyles, climbRowSeparatorInsetStyle } from './climb-list-row-styles';
import { useClimbListThumbnailSize } from './climb-list-thumbnail-metrics';
import { CLIMB_ROW_VERTICAL_PADDING } from './climb-row-layout';
import { hapticLight, hapticMedium, hapticSuccess } from '../lib/haptics';
import { useClimbRowField } from '../lib/climb-row-display-preference';
import { useTheme } from '../providers/theme-provider';
import { spacing } from '../theme/tokens';
import { selectedRowColors } from './climb-list-row-colors';
import { useSwipeArm } from './use-swipe-arm';
import { ACTIVATE_ACCESSIBILITY_ACTIONS, swipeActionsMissingFrom } from '../lib/row-accessibility-actions';
import {
  isReadyBoardArtCurrent,
  type ReadyBoardArtSnapshot,
  type ReadyBoardArtSource,
} from '../lib/board-render/ready-board-art';

// (44pt target - 20pt glyph) / 2 = 12pt of empty target past the glyph's edge.
const MORE_BUTTON_GUTTER_PULL = -Math.min(CLIMB_ROW_GUTTER, (44 - 20) / 2);

// A partial swipe reveals a labelled action; releasing past COMMIT_THRESHOLD
// commits it and closes the row. friction=1 keeps finger tracking direct.

// The ⋮ button is a sibling of the row's `accessible` body (ClimbListRowMenu
// renders it), so a screen reader focuses it on its own. The row body also
// publishes every menu action as a labelled custom action.

export type ClimbListRowRenderContentArgs = {
  readyBoardArtRef?: MutableRefObject<ReadyBoardArtSource | null>;
  climb: Climb;
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
};

export type ClimbListRowProps = {
  climb: Climb;
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  onPress?: (climb: Climb, readyBoardArt?: ReadyBoardArtSnapshot) => void;
  /** Right swipe: put the climb at the top of Up next (the menu's Play next). */
  onPlayNext?: (climb: Climb) => void;
  onOpenPlaylist?: (climb: Climb, anchor?: WindowAnchorPoint) => void;
  onOpenActions?: (climb: Climb) => ClimbActionsTarget | null | undefined;
  selected?: boolean;
  unsupported?: boolean;
  renderContent?: (args: ClimbListRowRenderContentArgs) => ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  contentRowStyle?: StyleProp<ViewStyle>;
  /** Use the lifted iOS menu without painting a native trigger background. */
  liftedMenu?: boolean;
  separatorStyle?: StyleProp<ViewStyle>;
  showSeparator?: boolean;
  /**
   * The row is a cell of a FlashList grid (the two-column Climbs list). The grid
   * gives the shorter cell of a row the taller one's height as a minimum, so the
   * row grows to fill it: the highlight and the touch area reach the cell's
   * bottom, and the separator sits on it, level with its neighbour's.
   */
  fillCell?: boolean;
  /**
   * Show the playlist-membership tag row in the default content layout. Only the
   * main filtered climb list opts in; the content still needs the user setting,
   * and the tags their fetched data. Ignored when `renderContent` supplies a
   * custom layout.
   */
  showPlaylistChips?: boolean;
  showProgress?: boolean;
  /**
   * Show the favourite heart beside the ascent status in the default content
   * layout. Only the main filtered climb list opts in — it's the surface that
   * feeds `favoritesStore` with its visible UUIDs. Ignored when `renderContent`
   * supplies a custom layout.
   */
  showFavorite?: boolean;
  /**
   * Let this surface show a trailing ⋮ button that opens the row's menu on tap
   * — a visible, discoverable entry point beside the long-press. Only the climbs
   * list opts in; other surfaces keep long-press only. The button also needs the
   * climber's "Show quick-actions button" setting (on by default), which the row
   * reads itself so a toggle never rebuilds the list's `renderItem`. No-op
   * without `onOpenActions`.
   */
  showMoreButton?: boolean;
  /**
   * Override the interactive content row's testID. Defaults to 'climb-row' (what
   * the main climbs list anchors on); the board sheet's wall-history rows pass
   * 'board-sheet-climb-row' so a Maestro flow can anchor there without matching
   * an unrelated climb list on the same screen.
   */
  testID?: string;
  /** Open the lifted actions menu after the row has laid out. */
  openMenuRequest?: string;
  onMenuPresented?: () => void;
};

const ClimbListRow = React.memo(function ClimbListRow(props: ClimbListRowProps) {
  const quickActionsEnabled = useClimbRowField('quickActions');
  const thumbnailEnabled = useClimbRowField('thumbnail');
  const { unsupported, onOpenActions, climb, boardName, layoutId, sizeId, setIds, angle } = props;
  const menuTarget = useMemo(
    () => (unsupported ? null : (onOpenActions?.(climb) ?? null)),
    [unsupported, onOpenActions, climb, boardName, layoutId, sizeId, setIds, angle],
  );
  const menu = useClimbMenu(menuTarget);
  const { showPlaylistChips, showProgress, showFavorite } = props;
  const renderLiveContent = useCallback(
    (args: ClimbListRowRenderContentArgs) => (
      <ClimbListItemContent
        {...args}
        showPlaylistChips={showPlaylistChips}
        showProgress={showProgress}
        showFavorite={showFavorite}
      />
    ),
    [showPlaylistChips, showProgress, showFavorite],
  );
  return (
    <ClimbListRowView
      {...props}
      quickActionsEnabled={quickActionsEnabled}
      thumbnailEnabled={thumbnailEnabled || props.renderContent !== undefined}
      renderContent={props.renderContent ?? renderLiveContent}
      menu={menu}
    />
  );
});

export type ClimbListRowViewProps = Omit<ClimbListRowProps, 'renderContent'> & {
  renderContent: NonNullable<ClimbListRowProps['renderContent']>;
  quickActionsEnabled: boolean;
  thumbnailEnabled: boolean;
  menu: ReturnType<typeof useClimbMenu>;
};

/** Row gestures and rendering; no account, preferences, or menu subscriptions. */
export const ClimbListRowView = React.memo(function ClimbListRowView({
  climb,
  boardName,
  layoutId,
  sizeId,
  setIds,
  angle,
  onPress,
  onPlayNext,
  onOpenPlaylist,
  selected,
  unsupported,
  renderContent,
  containerStyle,
  contentRowStyle,
  liftedMenu = false,
  separatorStyle,
  showSeparator = true,
  fillCell = false,
  showMoreButton = false,
  testID = 'climb-row',
  openMenuRequest,
  onMenuPresented,
  quickActionsEnabled,
  thumbnailEnabled,
  menu,
}: ClimbListRowViewProps) {
  const { t } = useTranslation('climbs');
  const { systemColors, brandColors: brand, colorScheme } = useTheme();
  // A host that draws its own content draws its own thumbnail too, so the row
  // around it keeps the geometry of a row that has one.
  const hasThumbnail = thumbnailEnabled;
  // 88pt in a two-column Climbs list, 76pt everywhere else: where the separator starts.
  const thumbnailSize = useClimbListThumbnailSize();
  // Active-row highlight colours, derived from the scheme-aware brand: the wash is
  // the selection role (fill at the scheme's alpha), the accent bar the tint.
  const highlight = useMemo(() => selectedRowColors(brand, colorScheme), [brand, colorScheme]);

  const swipeableRef = useRef<SwipeableMethods>(null);

  // Lazy swipe panels: the heavy animated action content (icon interpolation +
  // haptic-detent reaction) only mounts once a drag actually starts on THIS
  // row. While the row is just sitting in the list — the common case during a
  // scroll — only the cheap panel shells mount. The hook resets the machine on
  // recycle (climb.uuid) and exposes a ref so the render callbacks below can
  // read the live value without taking it as a dep (see useSwipeArm for why).
  const { armedRef: dragArmedRef, openSideRef, arm, settle, disarm } = useSwipeArm(climb.uuid);
  const usesLiftedMenu = showMoreButton || liftedMenu;

  // FlashList recycles rows (same instance, new climb). Snap any open swipe
  // shut so a recycled row never shows the previous climb's open panel.
  // reset() (vs close()) skips the animation — an animated slide-shut on a
  // recycle would read as a glitch. The reset lands on the next UI frame, so a
  // row recycled mid-swipe can flash its panel for ~1 frame; the opaque
  // contentRow background occludes the panel once translation returns to 0, so
  // that background must stay opaque. (useSwipeArm disarms the lazy panels on
  // the same climb.uuid change.)
  useEffect(() => {
    swipeableRef.current?.reset();
  }, [climb.uuid]);

  // Stable refs so gesture/worklet callbacks never close over stale props.
  const onPressRef = useRef(onPress);
  onPressRef.current = onPress;
  const onPlayNextRef = useRef(onPlayNext);
  onPlayNextRef.current = onPlayNext;
  const onOpenPlaylistRef = useRef(onOpenPlaylist);
  onOpenPlaylistRef.current = onOpenPlaylist;
  const contentViewRef = useRef<ViewInstance | null>(null);
  const rowFocusRef = useRef<ViewInstance | null>(null);
  const rowMenuRef = useRef<ClimbListRowMenuHandle | null>(null);
  const climbRef = useRef(climb);
  climbRef.current = climb;
  const readyBoardArtRef = useRef<ReadyBoardArtSource | null>(null);
  const readyScopeRef = useRef({ boardName, layoutId, sizeId, setIds });
  readyScopeRef.current = { boardName, layoutId, sizeId, setIds };
  const unsupportedRef = useRef(unsupported);
  unsupportedRef.current = unsupported;

  const handleRowPress = useCallback(() => {
    if (unsupportedRef.current) {
      return;
    }
    const press = onPressRef.current;
    if (!press) {
      return;
    }
    hapticLight();
    const currentClimb = climbRef.current;
    const readyBoardArt = readyBoardArtRef.current?.read();
    if (
      isReadyBoardArtCurrent(readyBoardArt, {
        ...readyScopeRef.current,
        frames: currentClimb.frames,
        climbUuid: currentClimb.uuid,
        mirrored: currentClimb.mirrored ?? false,
      })
    ) {
      press(currentClimb, readyBoardArt);
    } else {
      press(currentClimb);
    }
  }, []);

  // Commit-on-release: fired from onSwipeableWillOpen the instant the user
  // releases past the threshold — no second tap. We deliberately do NOT close
  // here: closing mid-"will open" raced ReanimatedSwipeable's open animation
  // and left its open/closed state machine out of sync, so only every OTHER
  // swipe fired willOpen. The row finishes opening and is snapped shut from
  // onSwipeableOpen (handleSwipeableOpened) instead — a clean closed→open→
  // closed cycle that fires on every swipe.
  const handlePlayNext = useCallback(() => {
    const playNext = onPlayNextRef.current;
    if (!playNext) {
      return;
    }
    hapticSuccess();
    playNext(climbRef.current);
  }, []);

  const handleOpenPlaylist = useCallback(() => {
    if (!onOpenPlaylistRef.current) {
      return;
    }
    const snapshot = climbRef.current;
    hapticMedium();
    const open = (anchor?: WindowAnchorPoint) => {
      if (climbRef.current.uuid === snapshot.uuid) {
        onOpenPlaylistRef.current?.(snapshot, anchor);
      }
    };
    const source = contentViewRef.current;
    if (!source) {
      open();
      return;
    }
    source.measureInWindow((x, y, width, height) => {
      if ([x, y, width, height].every(Number.isFinite) && width > 0 && height > 0) {
        open({ x: x + width / 2, y: y + height / 2 });
      } else {
        open();
      }
    });
  }, []);

  // The resting panels are hidden from screen readers, so each swipe is also an
  // action on the row. The menu publishes both for most climbs; this adds the
  // ones it leaves out (Play next on the climb that is up, a row with no menu).
  const playNextActionLabel = t('mobile.climbActions.playNext');
  const playlistActionLabel = t('actions.playlist.popover.title');
  const canPlayNext = !!onPlayNext;
  const canOpenPlaylist = !!onOpenPlaylist;
  const swipeAccessibilityActions = useMemo(
    () =>
      swipeActionsMissingFrom(menu.accessibilityActions, [
        canPlayNext && { name: 'playNext', label: playNextActionLabel },
        canOpenPlaylist && { name: 'playlist', label: playlistActionLabel },
      ]),
    [menu.accessibilityActions, canPlayNext, canOpenPlaylist, playNextActionLabel, playlistActionLabel],
  );
  const rowAccessibilityActions = useMemo(
    () => [...(ACTIVATE_ACCESSIBILITY_ACTIONS ?? []), ...swipeAccessibilityActions, ...menu.accessibilityActions],
    [swipeAccessibilityActions, menu.accessibilityActions],
  );
  const handleRowAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      const { actionName } = event.nativeEvent;
      if (actionName === 'activate') {
        handleRowPress();
      } else if (!swipeAccessibilityActions.some((action) => action.name === actionName)) {
        menu.onAccessibilityAction(event);
      } else if (actionName === 'playNext') {
        handlePlayNext();
      } else {
        handleOpenPlaylist();
      }
    },
    [handleRowPress, handlePlayNext, handleOpenPlaylist, swipeAccessibilityActions, menu.onAccessibilityAction],
  );

  const closeSwipe = useCallback(() => swipeableRef.current?.close(), []);
  const commitSwipe = useCallback(
    (direction: 'left' | 'right') => {
      if (direction === 'right') {
        handlePlayNext();
      } else {
        handleOpenPlaylist();
      }
    },
    [handlePlayNext, handleOpenPlaylist],
  );
  const fullSwipe = useFullSwipe({
    scope: climb.uuid,
    enabled: !!onPlayNext || !!onOpenPlaylist,
    onCommit: commitSwipe,
    close: closeSwipe,
  });
  const swipeDirectionLock = useSwipeDirectionLock();
  const handleSwipeableClosed = useCallback(() => {
    fullSwipe.onClosed();
    disarm();
  }, [fullSwipe.onClosed, disarm]);
  const handleSwipeableOpened = useCallback(
    (direction: SwipeDirection) => {
      settle(direction);
      fullSwipe.onOpened();
    },
    [settle, fullSwipe.onOpened],
  );
  const handleSwipeStartDrag = useCallback(() => {
    arm();
  }, [arm]);
  const pressLeadingAction = useCallback(() => {
    handlePlayNext();
    closeSwipe();
  }, [handlePlayNext, closeSwipe]);
  const pressTrailingAction = useCallback(() => {
    handleOpenPlaylist();
    closeSwipe();
  }, [handleOpenPlaylist, closeSwipe]);

  const singleTapGesture = useTapGesture({
    // Cover every release before the long-press threshold, without a dead gap.
    maxDuration: 400,
    maxDistance: 15,
    onActivate: () => {
      'worklet';
      runOnJS(handleRowPress)();
    },
  });
  const prepareLiftedMenu = useCallback(() => {
    swipeableRef.current?.reset();
    disarm();
  }, [disarm]);
  const openLiftedMenu = useCallback(() => rowMenuRef.current?.open(), []);
  const menuReady = openMenuRequest !== undefined && menu.rows.length > 0;
  useEffect(() => {
    if (!menuReady) {
      return;
    }
    const frame = requestAnimationFrame(openLiftedMenu);
    return () => cancelAnimationFrame(frame);
  }, [menuReady, openMenuRequest, openLiftedMenu]);
  const longPressGesture = useLongPressGesture({
    enabled: Platform.OS === 'ios' && usesLiftedMenu && menu.rows.length > 0,
    minDuration: 400,
    maxDistance: 15,
    onActivate: () => {
      'worklet';
      runOnJS(openLiftedMenu)();
    },
  });
  // A successful hold suppresses the tap on release. Other surfaces retain
  // their platform menu's own hold recognizer.
  const rowActivation = useExclusiveGestures(longPressGesture, singleTapGesture);
  const guardedFullSwipe = useExclusiveGestures(swipeDirectionLock, fullSwipe.gesture);
  const rowGestures = useSimultaneousGestures(rowActivation, guardedFullSwipe);

  // Left actions (revealed by a left-to-right swipe) = Play next; right actions
  // (right-to-left swipe) = Playlist. These read dragArmedRef.current rather
  // than the armed state directly so they stay dep-free: a changed render-
  // callback reference makes ReanimatedSwipeable re-create the action-panel
  // subtree, which would remount the heavy inner the instant it appears. The
  // armed state change re-renders the row (and so re-runs these callbacks),
  // while the stable identity keeps the shell→inner swap in place.
  const renderLeftActions = useCallback(
    (_progress: SharedValue<number>, translation: SharedValue<number>) => (
      <PlayNextSwipeAction
        translation={translation}
        active={dragArmedRef.current}
        revealed={openSideRef.current === 'right'}
        onPress={pressLeadingAction}
        label={playNextActionLabel}
      />
    ),
    [dragArmedRef, openSideRef, pressLeadingAction, playNextActionLabel],
  );
  const renderRightActions = useCallback(
    (_progress: SharedValue<number>, translation: SharedValue<number>) => (
      <PlaylistSwipeAction
        translation={translation}
        active={dragArmedRef.current}
        revealed={openSideRef.current === 'left'}
        onPress={pressTrailingAction}
        label={playlistActionLabel}
      />
    ),
    [dragArmedRef, openSideRef, pressTrailingAction, playlistActionLabel],
  );

  const rowContent = renderContent({ climb, boardName, layoutId, sizeId, setIds, angle, readyBoardArtRef });
  const rowBody = (
    <View
      ref={rowFocusRef}
      testID={testID}
      style={styles.menuBody}
      accessible
      accessibilityRole="button"
      // React Native Web requires the ARIA prop to expose selection in the DOM.
      aria-selected={!!selected}
      onAccessibilityTap={handleRowPress}
      accessibilityActions={rowAccessibilityActions}
      onAccessibilityAction={handleRowAccessibilityAction}
    >
      {rowContent}
    </View>
  );

  return (
    <View
      style={[styles.outerContainer, fillCell && styles.fillCell, containerStyle, unsupported && styles.unsupported]}
    >
      <ReanimatedSwipeable
        containerStyle={fillCell ? styles.fillCell : undefined}
        childrenContainerStyle={fillCell ? styles.fillCell : undefined}
        ref={swipeableRef}
        friction={SWIPE_FRICTION}
        simultaneousWith={fullSwipe.gesture}
        requireToFail={swipeDirectionLock}
        leftThreshold={SWIPE_REVEAL_THRESHOLD}
        rightThreshold={SWIPE_REVEAL_THRESHOLD}
        dragOffsetFromLeft={SWIPE_ACTIVATION_OFFSET}
        dragOffsetFromRight={-SWIPE_ACTIVATION_OFFSET}
        overshootLeft
        overshootRight
        renderLeftActions={onPlayNext ? renderLeftActions : undefined}
        renderRightActions={onOpenPlaylist ? renderRightActions : undefined}
        onSwipeableOpenStartDrag={handleSwipeStartDrag}
        onSwipeableOpen={handleSwipeableOpened}
        onSwipeableClose={handleSwipeableClosed}
      >
        {/* touchAction="pan-y" (web only): without it RNGH defaults the row's DOM
            node to `touch-action: none`, which blocks native touch-scrolling for
            any drag starting on the row — independent of ReanimatedSwipeable's own
            gesture, which already sets pan-y. Vertical drags fall through to the
            browser/list scroll; only horizontal ones reach this tap/long-press. */}
        <View
          ref={contentViewRef}
          collapsable={false}
          style={[
            climbListRowStyles.contentRow,
            fillCell && styles.fillCell,
            { backgroundColor: systemColors.background },
            contentRowStyle,
          ]}
        >
          {selected ? (
            <View style={[styles.selectedFill, { backgroundColor: highlight.fill }]} pointerEvents="none" />
          ) : null}
          {selected ? (
            <View style={[styles.selectedAccent, { backgroundColor: highlight.accent }]} pointerEvents="none" />
          ) : null}
          <ClimbListRowMenu
            ref={rowMenuRef}
            onBeforeOpen={prepareLiftedMenu}
            onPresented={onMenuPresented}
            enabled={usesLiftedMenu}
            rows={menu.rows}
            menuKey={menu.menuKey}
            title={climb.name}
            accessibilityLabel={t('mobile.climbRow.moreActions')}
            bodyStyle={styles.menuBody}
            moreButtonStyle={hasThumbnail ? styles.moreButton : [styles.moreButton, styles.moreButtonWithoutThumbnail]}
            showMoreButton={showMoreButton && quickActionsEnabled}
            preview={rowBody}
            focusRef={rowFocusRef}
            previewOverlayColor={selected ? highlight.fill : undefined}
          >
            <GestureDetector gesture={rowGestures} touchAction="pan-y">
              {rowBody}
            </GestureDetector>
          </ClimbListRowMenu>
        </View>
      </ReanimatedSwipeable>

      {/* Separator — inset to start at the text column (after the thumbnail, when there is one) */}
      {showSeparator ? (
        <View
          style={[
            climbListRowStyles.separator,
            climbRowSeparatorInsetStyle(hasThumbnail, thumbnailSize.width),
            fillCell && styles.separatorAtCellBottom,
            { backgroundColor: systemColors.separator },
            separatorStyle,
          ]}
        />
      ) : null}
    </View>
  );
});

export { ClimbListRow };

const styles = StyleSheet.create({
  menuBody: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  outerContainer: {
    position: 'relative',
    overflow: 'hidden',
  },
  unsupported: {
    opacity: 0.5,
  },
  // A grid cell's row grows into the height the grid gave the cell.
  fillCell: {
    flexGrow: 1,
  },
  separatorAtCellBottom: {
    marginTop: 'auto',
  },
  // Active-climb wash + left accent bar. The COLOUR is applied inline from the
  // scheme-aware brand (see `highlight` / selectedRowColors): the wash is the fill
  // at the scheme's selection alpha (0.20 in dark, so it reads on near-black OLED,
  // where the accent bar scrolls off during a swipe and the wash is the only state
  // cue left) and the bar is the lifted tint — only layout lives here.
  selectedFill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  selectedAccent: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 5,
  },
  // Trailing ⋮ affordance. A full 44pt tap target (no hitSlop, no negative margin
  // toward the grade — those stacked into ~16pt of overlap with it, risking
  // accidental opens); the row's gap keeps it clear of the grade at the trailing edge.
  moreButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    // Pull the 44pt target into the row's trailing gutter so the 20pt glyph's
    // edge sits on the 16pt margin, like the thumbnail on the leading side,
    // instead of 28pt in. Only the empty half of the target overlaps padding.
    marginEnd: MORE_BUTTON_GUTTER_PULL,
  },
  // Without a thumbnail the row is as tall as its text, as little as 44pt. The
  // target stays 44pt and reaches into the row's own vertical padding, so it
  // never makes a row taller than its text does. It stays inside the row: no
  // overlap with the row above or below.
  moreButtonWithoutThumbnail: {
    marginVertical: -CLIMB_ROW_VERTICAL_PADDING,
  },
});
