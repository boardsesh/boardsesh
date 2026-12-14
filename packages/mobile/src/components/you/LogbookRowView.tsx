import { DEFAULT_GRADE_COLOR, getGradeColor } from '@boardsesh/board-constants/grade-colors';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import {
  consensusDeltaDirection,
  deriveLogbookGradeDisplay,
  displayedAttemptCount,
  logbookAttemptsKind,
  logbookNoteIsVisible,
  normalizeLogbookQuality,
} from '@boardsesh/logbook';
import { getLayoutDisplayName, parseTickTime } from '@boardsesh/profile-stats';
import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import {
  GestureDetector,
  useExclusiveGestures,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import { clampDifficultyId, getBoulderGradeById, resolveCrowdDifficultyId } from '../../lib/boardsesh-grade-display';
import { hapticLight, hapticMedium, hapticSelection, hapticSuccess } from '../../lib/haptics';
import { renderBoardToPlaylistConfig } from '../../lib/playlists/board-details-for-playlist';
import { ACTIVATE_ACCESSIBILITY_ACTIONS } from '../../lib/row-accessibility-actions';
import type { ClimbActionsTarget } from '../../providers/drawer-host-provider';
import { useTheme } from '../../providers/theme-provider';
import { brandColors } from '../../theme/colors';
import { iosSystemColors } from '../../theme/ios-colors';
import { spacing } from '../../theme/tokens';
import type { useClimbMenu } from '../climb-actions/ClimbActionsMenu';
import { ClimbMenu } from '../climb-actions/ClimbMenu';
import { ClimbAttributeIcons } from '../ClimbAttributeIcons';
import { Icon } from '../Icon';
import { type IconName } from '../icon-map';
import { PressableSurface, StaticPressableSurface } from '../PressableSurface';
import {
  SWIPE_ACTION_REVEAL as ACTION_REVEAL,
  SWIPE_FULL_THRESHOLD as COMMIT_THRESHOLD,
  SWIPE_ACTIVATION_OFFSET,
  SWIPE_FRICTION,
  SWIPE_REVEAL_THRESHOLD,
} from '../swipe-action-model';
import { Text } from '../Text';
import { useFullSwipe } from '../use-full-swipe';
import { useSwipeArm } from '../use-swipe-arm';
import { useSwipeDirectionLock } from '../use-swipe-direction-lock';

export type LogbookRowViewProps = {
  menu: ReturnType<typeof useClimbMenu>;
  boardseshActive: boolean;
  formatGrade: (grade: string | null | undefined, board?: string | null) => string | null;
  formatGradeByDifficultyId: (difficulty: number | null | undefined, board?: string | null) => string | null;

  ascent: AscentFeedItem;
  /** Tap → the row's primary action (logbook: activate + open play drawer). */
  onActivate: (ascent: AscentFeedItem) => void;
  /** Resolve the native menu's target; omit for a plain selector. */
  onOpenActions?: (ascent: AscentFeedItem) => ClimbActionsTarget | null | undefined;
  /** Swipe left-to-right → edit the logbook entry. Owner-only; when omitted the
   *  left swipe action is disabled (you can't edit another climber's ticks). */
  onEdit?: (ascent: AscentFeedItem, method: 'swipe' | 'a11y') => void;
  /**
   * Swipe right-to-left → delete the logbook entry, behind the host's confirm
   * dialog (DELETE_TICK is a real server-side, Aurora-synced delete). Owner-only;
   * when omitted the right swipe action is disabled. The ascent is captured at
   * commit time — the host must not re-read row state after its confirm awaits
   * (FlashList can recycle this row onto a different ascent meanwhile).
   * `method` reports how the delete was initiated, for analytics.
   */
  onDeleteRequest?: (ascent: AscentFeedItem, method: 'swipe' | 'a11y') => void;
  /**
   * Whether to repeat the user-named wall below the canonical board identity.
   * The board product/layout and angle always remain visible on every row.
   */
  showBoardInMeta?: boolean;
  /**
   * Day-summed tries for a grouped row (same climb, same day collapsed).
   * Overrides the single entry's count; the best-outcome entry supplies
   * everything else on the row. Absent for ungrouped rows.
   */
  groupTries?: number;
  /**
   * Device font scale, passed by the host so a 50-row list holds ONE dimension
   * subscription (the tab's) instead of one per row — useWindowDimensions in a
   * memo'd row re-renders every visible row on any dimension event (keyboard,
   * rotation, split-screen). Defaults to 1 for hosts that don't scale.
   */
  fontScale?: number;
};

// Swipe tuning mirrors ClimbListRow: drag up to ACTION_REVEAL wide; dragging
// past COMMIT_THRESHOLD and releasing commits the action (no resting-open
// state). friction=1 tracks the finger 1:1.

// Time is secondary to board identity and outcomes; omit it visually at larger
// type sizes while retaining it in the complete accessibility announcement.
const FONT_SCALE_DROP_TIME = 1.15;

// Status is the hero of a logbook entry — a bare ~22pt glyph, shape-first
// (⚡ flashed, ✓ sent, ○ project) with colour as reinforcement, replacing the
// search row's small trailing status glyph. Icon names are static; colours
// resolve per-scheme in the component.
const STATUS_ICON: Record<AscentFeedItem['status'], IconName> = {
  flash: 'flash',
  send: 'tick.outline',
  attempt: 'circle',
};
const STATUS_GLYPH_SIZE = 22;

/**
 * Drag-driven inner of a swipe action — the icon grows in with the drag plus a
 * haptic detent at the commit threshold. Only mounted while the row is being
 * dragged; the action itself fires from onSwipeableWillOpen.
 */
function SwipeActionInner({ translation, icon }: { translation: SharedValue<number>; icon: IconName }) {
  useAnimatedReaction(
    () => Math.abs(translation.value) >= COMMIT_THRESHOLD,
    (armed, wasArmed) => {
      if (armed && !wasArmed) {
        runOnJS(hapticLight)();
      }
    },
  );
  const iconStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.abs(translation.value) / (COMMIT_THRESHOLD * 0.35)),
    transform: [
      { scale: interpolate(Math.abs(translation.value), [0, COMMIT_THRESHOLD], [0.6, 1], Extrapolation.CLAMP) },
    ],
  }));
  return (
    <Animated.View style={iconStyle}>
      <Icon name={icon} size={24} color={iosSystemColors.white} />
    </Animated.View>
  );
}

/**
 * Swipe action shell (either side) — commit-on-release fires the action. Cheap
 * shell while resting; mounts the animated inner once a drag starts (`active`).
 * At translation=0 the icon is fully transparent, so the resting shell renders
 * no icon.
 */
function SwipeAction({
  translation,
  active,
  icon,
  side,
  onPress,
  label,
}: {
  translation: SharedValue<number>;
  active: boolean;
  icon: IconName;
  side: 'left' | 'right';
  onPress: () => void;
  label: string;
}) {
  const ActionSurface = active ? PressableSurface : StaticPressableSurface;
  return (
    <ActionSurface
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.swipeAction, side === 'left' ? styles.swipeActionLeft : styles.swipeActionRight]}
    >
      {active ? (
        <SwipeActionInner translation={translation} icon={icon} />
      ) : (
        <Icon name={icon} size={24} color={iosSystemColors.white} />
      )}
      <Text variant="caption1" color={iosSystemColors.white} style={styles.swipeLabel}>
        {label}
      </Text>
    </ActionSurface>
  );
}

export const LogbookRowView = memo(function LogbookRowView({
  menu,
  boardseshActive,
  formatGrade,
  formatGradeByDifficultyId,
  ascent,
  onActivate,
  onEdit,
  onDeleteRequest,
  showBoardInMeta = true,
  groupTries,
  fontScale = 1,
}: LogbookRowViewProps) {
  const { t, i18n } = useTranslation('you');
  const editActionLabel = t('mobile.logbook.row.editAction');
  const deleteActionLabel = t('mobile.logbook.row.deleteAction');
  const { systemColors, brandColors: brand } = useTheme();

  const resolveStatusColor = () => {
    if (ascent.status === 'flash') {
      return brand.warning;
    }
    if (ascent.status === 'send') {
      return brand.success;
    }
    return systemColors.secondaryLabel;
  };
  const statusColor = resolveStatusColor();

  // --- Grade column: the big grade is always the climber's effective grade
  // (their own, or the crowd grade when they never graded it — marked with the
  // `people` glyph). The crowd grade shows as a small secondary only when it
  // disagrees, with an arrow for the direction of the disagreement.
  //
  // A climber's OWN logged grade (`ascent.difficulty`) always wins; the crowd
  // side is the only thing the app-wide "Show Boardsesh grades" toggle swaps —
  // the Boardsesh grade replaces the legacy community consensus as the crowd
  // grade when it's active, present and trusted (see resolveCrowdDifficultyId).
  const crowdDifficulty = resolveCrowdDifficultyId(ascent, boardseshActive);
  const { showConsensusSecondary, gradeIsConsensus } = deriveLogbookGradeDisplay(ascent.difficulty, crowdDifficulty);
  const rawGradeLabel = ascent.difficultyName ?? ascent.consensusDifficultyName;
  const bigGradeDifficulty = ascent.difficulty ?? crowdDifficulty;
  // Each row formats on its own ascent's board: the logbook mixes boards, and
  // MoonBoard converts Font to V differently.
  const gradeLabel =
    formatGradeByDifficultyId(bigGradeDifficulty, ascent.boardType) ??
    formatGrade(rawGradeLabel, ascent.boardType) ??
    rawGradeLabel;
  // Colour the big grade to match the value actually shown: when the row is
  // showing a crowd grade (Boardsesh grade when active), colour it from that
  // grade's own difficulty bucket rather than the legacy consensus name; the
  // climber's own logged-grade colour path is untouched.
  const gradeColorName =
    gradeIsConsensus && crowdDifficulty != null
      ? (getBoulderGradeById(clampDifficultyId(crowdDifficulty), ascent.boardType)?.difficulty_name ?? rawGradeLabel)
      : rawGradeLabel;
  const gradeColor = gradeColorName ? (getGradeColor(gradeColorName) ?? DEFAULT_GRADE_COLOR) : DEFAULT_GRADE_COLOR;
  const consensusGradeLabel = showConsensusSecondary
    ? (formatGradeByDifficultyId(crowdDifficulty, ascent.boardType) ??
      formatGrade(ascent.consensusDifficultyName, ascent.boardType) ??
      ascent.consensusDifficultyName)
    : null;
  // 'up' = you found it harder than the crowd. Informational, not a warning —
  // the sub-line renders in secondaryLabel, never an alert tone.
  const deltaDirection = showConsensusSecondary ? consensusDeltaDirection(ascent.difficulty, crowdDifficulty) : null;

  // --- Meta line parts (review data — the climber's own record, not the
  // crowd's). Board+angle always renders: with no thumbnail it is the only
  // repeat-ascent disambiguator, and it must not mutate with the result set.
  const attemptsKind = logbookAttemptsKind(ascent.status);
  const triesShown = groupTries ?? displayedAttemptCount(ascent.attemptCount);
  // Display the effective quality so a Kilter-pulled tick (no per-tick quality)
  // surfaces the climber's own synced star rating. Edit still uses raw quality.
  const quality = normalizeLogbookQuality(ascent.effectiveQuality ?? ascent.quality);
  const hasNote = logbookNoteIsVisible(ascent.comment);
  const hasBetaVideo = ascent.hasBetaVideo === true;
  // Canonical identity stays visible even under a named-wall heading, so a
  // mixed logbook always names the board each climb belongs to. A custom wall
  // name remains extra personal context and stays in the accessibility label.
  const layoutLabel = getLayoutDisplayName(ascent.boardType, ascent.layoutId);
  const boardAngleLabel = `${layoutLabel} · ${ascent.angle}°`;
  const namedWall = ascent.boardDisplayName?.trim();
  const wallContext = showBoardInMeta && namedWall && namedWall !== layoutLabel ? namedWall : null;
  // A grouped flash day (flash + later repeats) still owns its summed tries —
  // "Flash · 5 tries" — while a plain flash stays a bare "Flash". Scoped to
  // grouped rows (groupTries != null): a lone imported flash tick carrying a
  // contradictory attemptCount > 1 must not grow a tries suffix in flat views.
  const flashShowsTries = groupTries != null && triesShown > 1;
  const resolveAttemptsLabel = () => {
    if (attemptsKind === 'flash') {
      if (flashShowsTries) {
        return `${t('mobile.logbook.status.flash')} · ${t('mobile.logbook.tries', {
          count: triesShown,
        })}`;
      }
      return t('mobile.logbook.status.flash');
    }
    if (attemptsKind === 'send') {
      return t('mobile.logbook.tries', {
        count: triesShown,
      });
    }
    return `${t('mobile.logbook.row.project')} · ${t('mobile.logbook.tries', {
      count: triesShown,
    })}`;
  };
  const attemptsLabel = resolveAttemptsLabel();
  const starsLabel = quality != null ? t('mobile.logbook.row.stars', { count: quality }) : null;
  const timeLabel = useMemo(
    () =>
      parseTickTime(ascent.climbedAt)
        .toDate()
        .toLocaleTimeString(i18n.language, { hour: 'numeric', minute: '2-digit' }),
    [ascent.climbedAt, i18n.language],
  );

  const showTimeInline = fontScale < FONT_SCALE_DROP_TIME;
  const resultMetaText = [attemptsLabel, showTimeInline ? timeLabel : null].filter(Boolean).join(' · ');
  const notePreview = hasNote ? ascent.comment?.trim().replace(/\s+/g, ' ') : null;

  // Rows whose board config can't resolve (frameless MoonBoard ticks) dead-end
  // in the play drawer today; keep the tap (analytics + a future detail view)
  // but don't fire a success haptic for a no-op.
  const actionable =
    !!ascent.frames && !!renderBoardToPlaylistConfig(ascent.boardType, ascent.layoutId, ascent.renderBoard);

  const swipeableRef = useRef<SwipeableMethods>(null);

  // Lazy swipe panels: the heavy animated inner only mounts once a drag actually
  // starts on this row (either side — the non-dragged side stays occluded by the
  // opaque row). The hook resets the machine on recycle (ascent.uuid).
  const { armedRef: dragArmedRef, arm, disarm } = useSwipeArm(ascent.uuid);

  // FlashList recycles rows (same instance, new ascent). Snap any open swipe shut
  // so a recycled row never shows the previous ascent's open panel.
  useEffect(() => {
    swipeableRef.current?.reset();
  }, [ascent.uuid]);

  // Stable refs so gesture/worklet callbacks never close over stale props.
  const onActivateRef = useRef(onActivate);
  onActivateRef.current = onActivate;
  const onEditRef = useRef(onEdit);
  onEditRef.current = onEdit;
  const onDeleteRequestRef = useRef(onDeleteRequest);
  onDeleteRequestRef.current = onDeleteRequest;
  const ascentRef = useRef(ascent);
  ascentRef.current = ascent;
  const actionableRef = useRef(actionable);
  actionableRef.current = actionable;

  const handleRowPress = useCallback(() => {
    if (actionableRef.current) {
      hapticSelection();
    }
    onActivateRef.current(ascentRef.current);
  }, []);

  const handleEdit = useCallback(() => {
    const edit = onEditRef.current;
    if (!edit) {
      return;
    }
    hapticSuccess();
    edit(ascentRef.current, 'swipe');
  }, []);

  // Capture the ascent NOW — the host's confirm dialog awaits, and FlashList can
  // recycle this row onto a different ascent while it's up. Deleting whatever
  // the ref points at after the await could delete the wrong tick.
  const handleDeleteRequest = useCallback(() => {
    const requestDelete = onDeleteRequestRef.current;
    if (!requestDelete) {
      return;
    }
    hapticMedium();
    requestDelete(ascentRef.current, 'swipe');
  }, []);

  const closeSwipe = useCallback(() => swipeableRef.current?.close(), []);
  const commitSwipe = useCallback(
    (direction: 'left' | 'right') => {
      if (direction === 'right') {
        handleEdit();
      } else {
        handleDeleteRequest();
      }
    },
    [handleEdit, handleDeleteRequest],
  );
  const fullSwipe = useFullSwipe({
    scope: ascent.uuid,
    enabled: !!onEdit || !!onDeleteRequest,
    onCommit: commitSwipe,
    close: closeSwipe,
  });
  const swipeDirectionLock = useSwipeDirectionLock();
  const handleSwipeableClosed = useCallback(() => {
    fullSwipe.onClosed();
    disarm();
  }, [fullSwipe.onClosed, disarm]);
  const handleSwipeStartDrag = useCallback(() => {
    arm();
  }, [arm]);
  const pressLeadingAction = useCallback(() => {
    handleEdit();
    closeSwipe();
  }, [handleEdit, closeSwipe]);
  const pressTrailingAction = useCallback(() => {
    handleDeleteRequest();
    closeSwipe();
  }, [handleDeleteRequest, closeSwipe]);

  const singleTapGesture = useTapGesture({
    maxDuration: 300,
    maxDistance: 15,
    onActivate: () => {
      'worklet';
      runOnJS(handleRowPress)();
    },
  });
  // Mount the lock on the row and make the full-swipe tracker wait for it too.
  const guardedFullSwipe = useExclusiveGestures(swipeDirectionLock, fullSwipe.gesture);
  const rowGestures = useSimultaneousGestures(singleTapGesture, guardedFullSwipe);

  // Read dragArmedRef.current rather than the armed state directly so these stay
  // dep-free: a changed render-callback reference makes ReanimatedSwipeable
  // re-create the action-panel subtree (remounting the heavy inner). The armed
  // state change re-renders the row, while the stable identity keeps the
  // shell→inner swap in place.
  const renderLeftActions = useCallback(
    (_progress: SharedValue<number>, translation: SharedValue<number>) => (
      <SwipeAction
        translation={translation}
        active={dragArmedRef.current}
        icon="edit"
        side="left"
        onPress={pressLeadingAction}
        label={editActionLabel}
      />
    ),
    [dragArmedRef, pressLeadingAction, editActionLabel],
  );
  const renderRightActions = useCallback(
    (_progress: SharedValue<number>, translation: SharedValue<number>) => (
      <SwipeAction
        translation={translation}
        active={dragArmedRef.current}
        icon="delete"
        side="right"
        onPress={pressTrailingAction}
        label={deleteActionLabel}
      />
    ),
    [dragArmedRef, pressTrailingAction, deleteActionLabel],
  );

  // --- Non-visual parity: the label reads as a log entry ("Sent X, V7, you
  // graded V7 community says V6, 3 tries, rated 3 of 5 stars, has note, ...")
  // and the swipe-only affordances are exposed as accessibility actions —
  // otherwise edit/delete are invisible to VoiceOver/TalkBack.
  const resolveStatusA11y = () => {
    if (ascent.status === 'flash') {
      return t('mobile.logbook.row.a11yFlashed');
    }
    if (ascent.status === 'send') {
      return t('mobile.logbook.row.a11ySent');
    }
    return t('mobile.logbook.row.project');
  };
  const statusA11y = resolveStatusA11y();
  const resolveAccessibilityLabel = () => {
    if (gradeLabel) {
      if (gradeIsConsensus) {
        return t('mobile.logbook.row.a11yCommunityGrade', {
          grade: gradeLabel,
        });
      }
      return gradeLabel;
    }
    return null;
  };
  const accessibilityLabel = [
    `${statusA11y} ${ascent.climbName}`,
    resolveAccessibilityLabel(),
    consensusGradeLabel
      ? t('mobile.logbook.row.a11yGradeDelta', { logged: gradeLabel, consensus: consensusGradeLabel })
      : null,
    attemptsKind === 'flash' && !flashShowsTries ? null : t('mobile.logbook.tries', { count: triesShown }),
    quality != null ? t('mobile.logbook.row.a11yStars', { count: quality }) : null,
    notePreview ? `${t('mobile.logbook.row.a11yHasNote')}: ${notePreview}` : null,
    hasBetaVideo ? t('mobile.logbook.row.a11yHasBetaVideo') : null,
    ascent.isMirror ? t('mobile.logbook.row.a11yMirrored') : null,
    boardAngleLabel,
    namedWall && namedWall !== layoutLabel ? namedWall : null,
    timeLabel,
  ]
    .filter(Boolean)
    .join(', ');

  const accessibilityActions = useMemo(() => {
    const actions: { name: string; label?: string }[] = [...(ACTIVATE_ACCESSIBILITY_ACTIONS ?? [])];
    if (onEdit) {
      actions.push({ name: 'editEntry', label: editActionLabel });
    }
    if (onDeleteRequest) {
      actions.push({ name: 'deleteEntry', label: deleteActionLabel });
    }
    return [...actions, ...menu.accessibilityActions.filter((action) => !onEdit || action.name !== 'editEntry')];
  }, [onEdit, onDeleteRequest, editActionLabel, deleteActionLabel, menu.accessibilityActions]);

  const handleAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      const actionName = event.nativeEvent.actionName;
      if (actionName === 'activate') {
        handleRowPress();
      } else if (actionName === 'editEntry') {
        onEditRef.current?.(ascentRef.current, 'a11y');
      } else if (actionName === 'deleteEntry') {
        onDeleteRequestRef.current?.(ascentRef.current, 'a11y');
      } else {
        menu.onAccessibilityAction(event);
      }
    },
    [handleRowPress, menu.onAccessibilityAction],
  );

  return (
    <View style={styles.outerContainer}>
      <ReanimatedSwipeable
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
        renderLeftActions={onEdit ? renderLeftActions : undefined}
        renderRightActions={onDeleteRequest ? renderRightActions : undefined}
        onSwipeableOpenStartDrag={handleSwipeStartDrag}
        onSwipeableOpen={fullSwipe.onOpened}
        onSwipeableClose={handleSwipeableClosed}
      >
        {/* touchAction="pan-y" (web only): without it RNGH defaults the row's DOM
            node to `touch-action: none`, which blocks native touch-scrolling for
            any drag starting on the row — independent of ReanimatedSwipeable's own
            gesture, which already sets pan-y. Vertical drags fall through to the
            browser/list scroll; only horizontal ones reach this tap/long-press. */}
        <ClimbMenu rows={menu.rows} menuKey={menu.menuKey}>
          <GestureDetector gesture={rowGestures} touchAction="pan-y">
            <View
              testID={`logbook-entry-${ascent.uuid}`}
              accessible
              accessibilityRole="button"
              accessibilityLabel={accessibilityLabel}
              onAccessibilityTap={handleRowPress}
              accessibilityActions={accessibilityActions}
              onAccessibilityAction={handleAccessibilityAction}
              style={[styles.row, { backgroundColor: systemColors.secondaryBackground }]}
            >
              {/* Status — the hero of a log entry. Shape carries the meaning. */}
              <View style={styles.statusSlot}>
                <Icon name={STATUS_ICON[ascent.status]} size={STATUS_GLYPH_SIZE} color={statusColor} />
              </View>

              {/* Name + intrinsic attributes, then the review meta line(s). */}
              <View style={styles.centerColumn}>
                <View style={styles.nameRow}>
                  <Text variant="body" numberOfLines={1} style={styles.climbName}>
                    {ascent.climbName}
                  </Text>
                  {/* ClimbAttributeIcons keys the © glyph on Number(value) > 0 and
                      never renders the value itself, so the '1' fallback only
                      forces the glyph on for a benchmark tick whose grade names
                      are missing — isBenchmark is authoritative here (the old
                      null fallback silently hid the glyph on those rows). */}
                  <ClimbAttributeIcons
                    benchmarkDifficulty={
                      ascent.isBenchmark ? (ascent.consensusDifficultyName ?? ascent.difficultyName ?? '1') : null
                    }
                    boardName={ascent.boardType}
                    characteristics={ascent.characteristics}
                    isNoMatch={ascent.isNoMatch}
                  />
                  {ascent.isMirror ? (
                    <View style={styles.mirrorIcon}>
                      <Icon name="mirror.fill" size={12} color={systemColors.secondaryLabel} />
                    </View>
                  ) : null}
                </View>
                <Text
                  testID={`logbook-board-${ascent.boardType}`}
                  variant="footnote"
                  color={systemColors.secondaryLabel}
                  style={styles.boardIdentity}
                >
                  {boardAngleLabel}
                </Text>
                {wallContext ? (
                  <Text variant="caption1" color={systemColors.secondaryLabel} numberOfLines={1}>
                    {wallContext}
                  </Text>
                ) : null}
                {notePreview ? (
                  <View style={styles.metaRow}>
                    <Icon name="edit" size={11} color={systemColors.secondaryLabel} />
                    <Text
                      variant="caption1"
                      color={systemColors.secondaryLabel}
                      numberOfLines={1}
                      style={styles.metaText}
                    >
                      {notePreview}
                    </Text>
                  </View>
                ) : null}
              </View>

              {/* Grade column — your grade big; the crowd's as a small secondary
                  with the disagreement direction. flexShrink:0 so the title never
                  squeezes the grade. */}
              <View style={styles.trailing}>
                {gradeLabel || starsLabel || hasBetaVideo ? (
                  <View style={styles.iconGradeRow}>
                    {/* Your rating + beta marker sit LEFT of the grade (review
                        feedback: the meta line was too crowded to scan them).
                        Camera keeps its filled brand-violet emphasis. */}
                    {starsLabel ? (
                      <Text variant="caption1" color={systemColors.secondaryLabel}>
                        {starsLabel}
                      </Text>
                    ) : null}
                    {hasBetaVideo ? <Icon name="video.fill" size={13} color={brand.primary} /> : null}
                    {gradeIsConsensus ? <Icon name="people" size={13} color={systemColors.secondaryLabel} /> : null}
                    {gradeLabel ? (
                      <Text variant="title3" numberOfLines={1} style={[styles.gradeText, { color: gradeColor }]}>
                        {gradeLabel}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
                {consensusGradeLabel ? (
                  <View style={styles.iconGradeRow}>
                    <Icon name="people" size={11} color={systemColors.secondaryLabel} />
                    <Text variant="caption2" numberOfLines={1} color={systemColors.secondaryLabel}>
                      {consensusGradeLabel}
                    </Text>
                    {deltaDirection ? (
                      <Icon
                        name={deltaDirection === 'up' ? 'chevron.up' : 'chevron.down'}
                        size={9}
                        color={systemColors.secondaryLabel}
                      />
                    ) : null}
                  </View>
                ) : null}
                <Text variant="caption1" color={systemColors.secondaryLabel} style={styles.resultText}>
                  {resultMetaText}
                </Text>
              </View>
            </View>
          </GestureDetector>
        </ClimbMenu>
      </ReanimatedSwipeable>
      <View style={[styles.separator, { backgroundColor: systemColors.separator }]} />
    </View>
  );
});

const styles = StyleSheet.create({
  outerContainer: {
    position: 'relative',
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: spacing[3],
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[4],
    // Touch floor even for single-line rows at small type sizes.
    minHeight: 44,
  },
  statusSlot: {
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerColumn: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    gap: 2,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
  climbName: {
    fontWeight: '600',
    // Shrink so the name (not the trailing attribute glyphs) absorbs truncation.
    flexShrink: 1,
  },
  mirrorIcon: {
    marginStart: 4,
    flexShrink: 0,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 4,
    minWidth: 0,
  },
  metaText: {
    flexShrink: 1,
  },
  boardIdentity: { fontWeight: '500' },
  resultText: { textAlign: 'right' },
  trailing: {
    flexShrink: 0,
    alignItems: 'flex-end',
    gap: 1,
    marginStart: spacing[2],
    maxWidth: 120,
  },
  gradeText: {
    fontWeight: '700',
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  iconGradeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    // Inset to the text column: row padding + status slot + column gap.
    marginStart: spacing[4] + 28 + spacing[3],
  },
  swipeLabel: { textAlign: 'center' },
  swipeAction: {
    width: ACTION_REVEAL,
    justifyContent: 'center',
  },
  swipeActionLeft: {
    alignItems: 'center',
    paddingHorizontal: 4,
    backgroundColor: brandColors.primary,
  },
  swipeActionRight: {
    alignItems: 'center',
    paddingHorizontal: 4,
    backgroundColor: brandColors.error,
  },
});
