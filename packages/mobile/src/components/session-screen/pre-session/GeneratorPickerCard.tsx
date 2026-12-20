import { useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { BoardName } from '@boardsesh/shared-schema';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../../lib/analytics';
import { useActiveBoard } from '../../../lib/graphql/use-active-board';
import { canAdjustBoardAngle } from '../../../lib/boards/can-adjust-board-angle';
import { SectionHeader } from '../../SectionHeader';
import { spacing } from '../../../theme/tokens';
import { sizeFilterAvailability } from './WorkoutBlockFilters';
import { clearUnavailableSizeFilters, hasWorkoutBlocks, type GeneratorSelection } from './workout-blocks';
import { WorkoutBlockListView } from './WorkoutBlockList';
import { useWorkoutPresentation, type WorkoutPresentation } from './workout-presentation';

export type { GeneratorSelection } from './workout-blocks';

export type GeneratorPickerCardProps = {
  boardName: BoardName | null;
  layoutId: number | null;
  sizeId: number | null;
  /** Board angle, forwarded to the `Workout Generator Opened` event to match web. */
  angle: number | null;
  /** Whether the climber can change the board's angle, so the blocks can offer Set angle. Read off the active board when absent. */
  isAngleAdjustable?: boolean;
  selection: GeneratorSelection;
  onChange: (selection: GeneratorSelection) => void;
  /** Scrolls a block card that was just added or opened clear of the bottom chrome. */
  onRevealBlock?: (cardView: ViewInstance) => void;
};

/**
 * The Workout section of the Record tab. With no blocks the climber picks every
 * climb; each block they add (a warm-up or a workout type) pre-fills the queue
 * from the shared `@boardsesh/playlist-generator`, in the order the blocks run.
 * Each block carries its own climb filters (min ascents, min rating, climb bias,
 * tall/wide), folded at the bottom of its card.
 */
export function GeneratorPickerCard(props: GeneratorPickerCardProps) {
  const presentation = useWorkoutPresentation();
  const { data: activeBoard } = useActiveBoard();
  const { selection, onChange, boardName, angle, isAngleAdjustable = canAdjustBoardAngle(activeBoard) } = props;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const handleChange = useCallback(
    (next: GeneratorSelection) => {
      if (!hasWorkoutBlocks(selectionRef.current) && hasWorkoutBlocks(next)) {
        track(SHARED_EVENTS.WorkoutGeneratorOpened, { targetType: 'session', boardName, angle });
      }
      onChange(next);
    },
    [onChange, boardName, angle],
  );
  return (
    <GeneratorPickerCardView
      {...props}
      isAngleAdjustable={isAngleAdjustable}
      presentation={presentation}
      onChange={handleChange}
    />
  );
}
export function GeneratorPickerCardView({
  presentation,
  boardName,
  layoutId,
  sizeId,
  angle,
  isAngleAdjustable = false,
  selection,
  onChange,
  onRevealBlock,
}: GeneratorPickerCardProps & { presentation: WorkoutPresentation }) {
  const { t } = useTranslation('session');

  const { tall, wide } = sizeFilterAvailability(boardName, layoutId, sizeId);
  // Primitives as deps, so the memoised cards keep one object until the board changes.
  const sizeFilters = useMemo(() => ({ tall, wide }), [tall, wide]);

  // A board without smaller sizes can't honour tall/wide: switch them off on
  // every block, so a hidden switch never filters the preview.
  useEffect(() => {
    const cleared = clearUnavailableSizeFilters(selection, sizeFilters);
    if (cleared !== selection) {
      onChange(cleared);
    }
  }, [selection, sizeFilters, onChange]);

  return (
    <View>
      <SectionHeader title={t('mobile.session.preGeneratorLabel')} />
      <View style={styles.inset}>
        <WorkoutBlockListView
          presentation={presentation}
          boardName={boardName}
          adjustableAngle={isAngleAdjustable ? angle : null}
          sizeFilters={sizeFilters}
          selection={selection}
          onChange={onChange}
          onRevealBlock={onRevealBlock}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // SectionHeader brings its own 16px inset; matching horizontal padding lines
  // the cards up with the screen's other cards and section headers.
  inset: {
    paddingHorizontal: spacing[4],
  },
});
