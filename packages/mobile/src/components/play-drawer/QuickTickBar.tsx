// The create-tick field stack. Always rendered inside `LogAscentSheet`, which
// owns the sheet chrome (header, scroll body, pinned action bar) and hands this
// component the form object from `useQuickTickForm`.
//
// Purely presentational: no state, no save path, no colours of its own. Every
// row is a `TickFormRow`, so the label seam and the control seam are the same
// two verticals here as in the edit sheet.
import React, { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { Keyboard, StyleSheet, View, type ViewInstance } from 'react-native';
import { useTranslation } from 'react-i18next';
import { StarRating } from '../StarRating';
import { Text } from '../Text';
import { GradeSingleSelectRail } from '../grade';
import { useSheetScrollIntoView } from '../sheet-scroll-into-view';
import { spacing } from '../../theme/tokens';
import { useTheme } from '../../providers/theme-provider';
import { useBoardAngleOptions } from '../../hooks/use-board-angle-options';
import { toBoardName } from '@boardsesh/board-config';
import {
  TickAngleControl,
  TickCountRail,
  TickDateRow,
  TickDetailsRow,
  TickFormRow,
  TickNoteField,
  shouldShowAngleRow,
  TICK_ANGLE_ROW_HEIGHT,
  TICK_RAIL_ROW_HEIGHT,
  TICK_RAIL_TRAIL_INSET,
} from '../tick';
import { useAnnounceBodyFocus } from './use-announce-body-focus';
import type { QuickTickForm } from './use-quick-tick-form';

const STAR_GLYPH_SIZE = 24;

/** Folds Angle and Date behind one summary row. One way: `open` only goes back
 *  to false when the host resets for a fresh present. */
export type TickDetailsDisclosure = {
  open: boolean;
  onOpen: () => void;
};

export type QuickTickBarProps = {
  form: QuickTickForm;
  /** LogAscentSheet keeps this field in its pinned action bar. */
  showNote?: boolean;
  /** Compact logging keeps date/time in the expanded form. */
  showDate?: boolean;
  /** Compact logging keeps the angle in the expanded form too: most ticks are
   *  at the board's angle, and the medium detent has room for the common rows only. */
  showAngle?: boolean;
  /** Android's fold (#7343): while closed, one row stands where Angle and Date
   *  are. Left out, the two rows follow `showAngle` and `showDate` alone. */
  detailsDisclosure?: TickDetailsDisclosure;
};

/**
 * The Angle and Date rows once the climber has unfolded them. Near the sheet's
 * height ceiling they land below the visible body, so bring them in.
 *
 * A frame late because the scroll body reports its new content height in the
 * same layout pass as these rows, and the scroll is clamped to that height.
 * `follow` keeps tracking them through the sheet's own resize. It never changes
 * a detent. The keyboard ends the tracking: the note lives in the pinned footer,
 * outside this scroll body, so no field would take over, and each keyboard or
 * note-growth resize would drag the body back to these rows.
 */
function RevealedDetails({ children }: { children: ReactNode }) {
  const scrollIntoView = useSheetScrollIntoView();
  const rowsRef = useRef<ViewInstance>(null);
  const pendingFrameRef = useRef<number | null>(null);
  const keyboardCameUpRef = useRef(false);

  const handleLayout = useCallback(() => {
    if (keyboardCameUpRef.current) {
      return;
    }
    if (pendingFrameRef.current != null) {
      cancelAnimationFrame(pendingFrameRef.current);
    }
    pendingFrameRef.current = requestAnimationFrame(() => {
      pendingFrameRef.current = null;
      if (rowsRef.current) {
        scrollIntoView?.follow(rowsRef.current);
      }
    });
  }, [scrollIntoView]);

  useEffect(() => {
    const rows = rowsRef.current;
    const stopTracking = () => {
      if (pendingFrameRef.current != null) {
        cancelAnimationFrame(pendingFrameRef.current);
      }
      if (rows) {
        scrollIntoView?.release(rows);
      }
    };
    const keyboardSubscription = Keyboard.addListener('keyboardDidShow', () => {
      keyboardCameUpRef.current = true;
      stopTracking();
    });
    return () => {
      keyboardSubscription.remove();
      stopTracking();
    };
  }, [scrollIntoView]);

  return (
    <View ref={rowsRef} onLayout={handleLayout} testID="tick-details-revealed">
      {children}
    </View>
  );
}

export const QuickTickBar = React.memo(function QuickTickBar(props: QuickTickBarProps) {
  const angles = useBoardAngleOptions(toBoardName(props.form.boardName) ?? undefined);
  return <QuickTickBarView {...props} angles={angles} />;
});

export const QuickTickBarView = React.memo(function QuickTickBarView({
  form,
  showNote = true,
  showDate = true,
  showAngle = true,
  detailsDisclosure,
  angles,
}: QuickTickBarProps & { angles: number[] }) {
  const { t } = useTranslation('session');
  const { t: tClimbs } = useTranslation('climbs');
  // Resolved through the provider, never the static palette: these sheets sit
  // on an opaque ground and a module-scope colour always picks the light set.
  const { systemColors } = useTheme();

  const {
    climbUuid,
    boardName,
    angle,
    openingAngle,
    tickState,
    comment,
    climbedAt,
    climbedAtEdited,
    maximumClimbedAtDate,
    grades,
    consensusDifficultyId,
    firstAscent,
    onQualitySelect,
    onAngleSelect,
    onGradeSelect,
    onTriesSelect,
    onCommentChange,
    onClimbedAtChange,
    onFutureAdjusted,
  } = form;
  const boardHasAngleRow = shouldShowAngleRow(boardName, angles);

  // Unfolding unmounts the row TalkBack was on, so hand focus to the first row
  // that replaced it. Only ever true after a tap: the fold is closed on present.
  const detailsOpened = detailsDisclosure?.open === true;
  const firstRevealedRowRef = useRef<ViewInstance>(null);
  useAnnounceBodyFocus(firstRevealedRowRef, detailsOpened);

  // StarRating speaks `number | undefined` and clears to 0; the tick state
  // stores `null` for "no rating", which is also the only value the save path
  // treats as unrated. Both cleared forms collapse to that null.
  const handleStarChange = useCallback(
    (rating: number | undefined) => onQualitySelect(rating ? rating : null),
    [onQualitySelect],
  );
  const starAccessibilityLabel = useCallback(
    (rating: number) => t('playView.tickBar.starRating', { count: rating }),
    [t],
  );

  const angleRowVisible = showAngle && boardHasAngleRow;
  const angleAndDateRows = (
    <>
      {/* Below the grade rail, so expanding the sheet adds the row under the
          climber's thumb rather than pushing the rails they were using. */}
      {angleRowVisible ? (
        <TickFormRow
          label={tClimbs('mobile.tick.angleLabel')}
          height={TICK_ANGLE_ROW_HEIGHT}
          showSeparator={false}
          labelFocusRef={detailsOpened ? firstRevealedRowRef : undefined}
          testID="tick-row-angle"
        >
          <TickAngleControl
            angles={angles}
            value={angle}
            openingValue={openingAngle}
            onChange={onAngleSelect}
            accessibilityLabel={tClimbs('mobile.tick.angleLabel')}
          />
        </TickFormRow>
      ) : null}

      {/* Date and time on one row — two short, related values that don't each
          need a row of their own, separated by an `@`. Both fields commit
          through the same `onClimbedAtChange`, so touching either one pins
          the timestamp instead of logging a fresh save-time now. */}
      {showDate ? (
        <TickFormRow
          label={tClimbs('mobile.tick.dateLabel')}
          showSeparator={false}
          labelFocusRef={detailsOpened && !angleRowVisible ? firstRevealedRowRef : undefined}
          testID="tick-row-date"
        >
          <TickDateRow
            value={climbedAt}
            maximumDate={maximumClimbedAtDate}
            onChange={onClimbedAtChange}
            onFutureAdjusted={onFutureAdjusted}
            dateAccessibilityLabel={tClimbs('mobile.tick.dateLabel')}
            timeAccessibilityLabel={tClimbs('mobile.tick.timeLabel')}
          />
        </TickFormRow>
      ) : null}
    </>
  );

  const resolveQuickTickBarView = () => {
    if (detailsDisclosure && !detailsDisclosure.open) {
      return (
        <TickDetailsRow
          angle={boardHasAngleRow ? angle : null}
          openingAngle={openingAngle}
          climbedAt={climbedAt}
          now={maximumClimbedAtDate}
          dateEdited={climbedAtEdited}
          onPress={detailsDisclosure.onOpen}
        />
      );
    }
    if (detailsOpened) {
      return <RevealedDetails>{angleAndDateRows}</RevealedDetails>;
    }
    return angleAndDateRows;
  };
  return (
    <>
      {/* Put the common controls first so the opening sheet never scrolls past
          date/grade before attempts and quality (#6503). */}
      <View testID="tick-primary-fields">
        <TickFormRow
          label={tClimbs('mobile.tick.triesLabel')}
          bleed
          height={TICK_RAIL_ROW_HEIGHT}
          showSeparator={false}
          testID="tick-row-tries"
        >
          <TickCountRail
            value={tickState.attemptCount}
            onSelect={onTriesSelect}
            resetKey={climbUuid}
            accessibilityLabel={tClimbs('mobile.tick.triesLabel')}
          />
        </TickFormRow>

        <TickFormRow label={tClimbs('mobile.tick.starsLabel')} testID="tick-row-stars">
          <StarRating
            value={tickState.quality ?? undefined}
            onChange={handleStarChange}
            size={STAR_GLYPH_SIZE}
            getAccessibilityLabel={starAccessibilityLabel}
          />
        </TickFormRow>
      </View>
      <TickFormRow
        label={tClimbs('mobile.tick.gradeLabel')}
        bleed
        height={TICK_RAIL_ROW_HEIGHT}
        showSeparator={false}
        testID="tick-row-grade"
      >
        {grades ? (
          <GradeSingleSelectRail
            grades={grades}
            selectedDifficultyId={tickState.difficulty}
            consensusDifficultyId={consensusDifficultyId}
            boardName={boardName}
            onSelect={onGradeSelect}
            colorway="selection"
            contentInsetLeft={0}
            contentInsetRight={TICK_RAIL_TRAIL_INSET}
          />
        ) : null}
      </TickFormRow>

      {/* #4796 was filed because nothing told the climber this field was the
          lever — they graded a climb V10 and watched it keep saying V0. The
          label alone ("My grade") does not say what picking one DOES, so the
          consequence is spelled out once, permanently, right under the rail. */}
      {/* On a first ascent the consequence is bigger: this grade becomes the
          climb's (#5971), and a flash or send cannot be logged without it. */}
      {firstAscent ? (
        <Text
          variant="caption1"
          color={systemColors.secondaryLabel}
          style={styles.gradeHelp}
          testID="tick-first-ascent"
        >
          {tClimbs('mobile.tick.firstAscent')}
        </Text>
      ) : (
        <Text variant="caption1" color={systemColors.secondaryLabel} style={styles.gradeHelp}>
          {tClimbs('mobile.tick.gradeHelp')}
        </Text>
      )}

      {resolveQuickTickBarView()}

      {/* `alignTop`: the note is the one control that grows well past the 56pt
          row beat, and a centred label floats ~31pt below the first line of
          the climber's own text (#4642). */}
      {showNote ? (
        <TickFormRow label={tClimbs('mobile.tick.noteLabel')} alignTop showSeparator={false} testID="tick-row-note">
          <TickNoteField
            value={comment}
            onChangeText={onCommentChange}
            placeholder={tClimbs('mobile.tick.notePlaceholder')}
            accessibilityLabel={tClimbs('mobile.tick.noteAria')}
          />
        </TickFormRow>
      ) : null}
    </>
  );
});

const styles = StyleSheet.create({
  gradeHelp: {
    // Sits under the grade rail's bleed row, so it needs the form's own
    // horizontal inset back rather than inheriting the rail's edge-to-edge one.
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[2],
  },
});
