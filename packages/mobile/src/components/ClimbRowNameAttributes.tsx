import { memo } from 'react';
import { StyleSheet } from 'react-native';
import type { ClimbListItemClimb } from './ClimbListItemContent';
import { ClimbAttributeIcons } from './ClimbAttributeIcons';
import { ClimbFramesBadge, isMultiFrameClimb } from './ClimbFramesBadge';
import { HiddenChip, LostHoldsChip } from './ClimbRowNameChips';
import { DraftChip } from './DraftChip';

type ClimbRowNameAttributesProps = {
  climb: ClimbListItemClimb;
  boardName: string;
  /** Holds that are off the wall now, or undefined for none. */
  missingHoldCount: number | undefined;
  /** The frames pip sits here on a row with no thumbnail to carry it. */
  showFramesBadge: boolean;
};

/** Whether a climb has anything for {@link ClimbRowNameAttributes} to draw, so a row opens no empty line for it. */
export function hasClimbRowNameAttributes({
  climb,
  missingHoldCount,
  showFramesBadge,
}: Omit<ClimbRowNameAttributesProps, 'boardName'>): boolean {
  return (
    missingHoldCount !== undefined ||
    climb.is_draft === true ||
    !!climb.is_hidden ||
    !!climb.is_no_match ||
    !!climb.benchmark_difficulty ||
    (climb.characteristics?.length ?? 0) > 0 ||
    (showFramesBadge && isMultiFrameClimb(climb.framesCount))
  );
}

/** What follows a climb's name in a row: the attribute glyphs, then the state chips. */
export const ClimbRowNameAttributes = memo(function ClimbRowNameAttributes({
  climb,
  boardName,
  missingHoldCount,
  showFramesBadge,
}: ClimbRowNameAttributesProps) {
  return (
    <>
      {showFramesBadge && isMultiFrameClimb(climb.framesCount) ? (
        <ClimbFramesBadge framesCount={climb.framesCount} placement="inline" />
      ) : null}
      <ClimbAttributeIcons
        benchmarkDifficulty={climb.benchmark_difficulty}
        boardName={boardName}
        characteristics={climb.characteristics}
        isNoMatch={climb.is_no_match}
      />
      {climb.is_draft === true ? <DraftChip style={styles.chip} testID="climb-row-draft-chip" /> : null}
      {climb.is_hidden ? <HiddenChip style={styles.chip} /> : null}
      {missingHoldCount !== undefined ? <LostHoldsChip count={missingHoldCount} style={styles.chip} /> : null}
    </>
  );
});

const styles = StyleSheet.create({
  // The chip shape itself is `climbChipStyles.chip`, shared with DraftChip; this
  // is only where a chip sits after the name.
  chip: {
    marginStart: 6,
  },
});
